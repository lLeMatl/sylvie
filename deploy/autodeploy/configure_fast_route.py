#!/usr/bin/env python3
"""Install a tested model route without restarting gateway or touching history.

Only an exact expected config is accepted. Private transaction images provide a
manual rollback; a successful config write is not an end-to-end Telegram test.
"""
import fcntl
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import tempfile

import probe_model_stream
import render_fast_route as renderer
import transaction_files as files


def user_env():
    runtime = '/run/user/' + str(os.getuid())
    return dict(os.environ, XDG_RUNTIME_DIR=runtime, DBUS_SESSION_BUS_ADDRESS='unix:path=' + runtime + '/bus')


def service_active(name):
    return subprocess.run(['systemctl','--user','is-active','--quiet',name], env=user_env(), capture_output=True, timeout=15).returncode == 0


def check_services():
    if not service_active('hermes-gateway.service') or not service_active('hermes-model-compression.service'):
        raise ValueError('Service inactive')
    with socket.create_connection(('127.0.0.1', 18517), timeout=3):
        pass


def mapped_venv(home):
    cp = subprocess.run(['systemctl','--user','show','hermes-gateway.service','-p','MainPID','--value'], env=user_env(), capture_output=True, timeout=10, check=True)
    pid = cp.stdout.decode('ascii').strip()
    if not pid.isdigit() or pid == '0':
        raise ValueError('Gateway pid')
    proc = Path('/proc') / pid
    if proc.stat().st_uid != os.getuid():
        raise ValueError('Gateway owner')
    project = home / 'sylvie/hermes-agent'
    revision = subprocess.run(['git','-C',str(project),'rev-parse','HEAD'], capture_output=True, timeout=10, check=True).stdout.decode('ascii').strip()
    if revision != '439ff8b46ae8004254e2ff7e5cb8f88befb6ff7e':
        raise ValueError('Unexpected checkout')
    matches = re.findall(rb'(/[^\s]+?)/lib/python[0-9.]+/site-packages/', proc.joinpath('maps').read_bytes())
    allowed = {b'PATH', b'LANG', b'LC_ALL', b'HTTPS_PROXY', b'HTTP_PROXY', b'ALL_PROXY', b'NO_PROXY',
               b'https_proxy', b'http_proxy', b'all_proxy', b'no_proxy', b'SSL_CERT_FILE', b'SSL_CERT_DIR'}
    env = {}
    for entry in proc.joinpath('environ').read_bytes().split(b'\0'):
        if b'=' in entry:
            key, value = entry.split(b'=', 1)
            if key in allowed:
                env[os.fsdecode(key)] = os.fsdecode(value)
    env.update(PYTHONPATH=str(project), PYTHONDONTWRITEBYTECODE='1', GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null')
    for raw in dict.fromkeys(matches):
        root = Path(os.fsdecode(raw))
        if not root.is_absolute() or not root.is_relative_to(home) or not (root/'pyvenv.cfg').is_file():
            continue
        candidate = root/'bin/python'
        if candidate.is_file() and os.access(candidate, os.X_OK):
            check = subprocess.run([str(candidate),'-c','import openai'], cwd=str(project), env=env, capture_output=True, timeout=15)
            if check.returncode == 0:
                return candidate, env
    raise ValueError('Gateway venv unavailable')


def probe(home, model, secret):
    reference = model['api_key']
    match = re.fullmatch(r'\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))', reference)
    if not match:
        raise ValueError('Expected env reference')
    key_env = match.group(1) or match.group(2)
    old_token = probe_model_stream.resolve_secret(reference, home)
    executable, env = mapped_venv(home)
    with tempfile.TemporaryDirectory(prefix='hermes-route-preflight-', dir='/dev/shm') as isolated:
        env.update(HOME=isolated, HERMES_HOME=isolated, XDG_CONFIG_HOME=isolated, XDG_CACHE_HOME=isolated, TMPDIR=isolated)
        script = Path(__file__).with_name('probe_switch_routes.py')
        data = json.dumps({'key_env':key_env,'old_token':old_token,'relay_token':secret}).encode()
        result = subprocess.run([str(executable), str(script)], input=data, cwd=isolated, env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
        lines = result.stdout.decode('ascii').splitlines()
    expected = ['switch_primary=pass','switch_fallback=pass','switch_preflight=pass']
    if result.returncode or lines != expected:
        for line in lines:
            if re.fullmatch(r'switch_(primary|fallback)=pass|switch_probe=(failed|http(?:400|401|403|404|408|413|422|429|500|502|503|504))', line):
                print(line, flush=True)
        raise ValueError('Preflight failed')
    for line in lines:
        print(line, flush=True)


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r'[1-9][0-9]{0,19}',sys.argv[1]):
        raise ValueError('Run id')
    home = Path.home().resolve()
    relay_dir = home/'.config/hermes-model-relay'
    files._private_dir(relay_dir)
    root = relay_dir/'switches'
    root.mkdir(mode=0o700, exist_ok=True)
    files._private_dir(root)
    fd = os.open(root/'lock', os.O_CREAT|os.O_WRONLY|os.O_NOFOLLOW, 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_nlink != 1:
            raise ValueError('Unsafe lock')
        fcntl.flock(fd, fcntl.LOCK_EX)
        check_services()
        secret_raw, _ = files._read_file(relay_dir/'client-secret', private=True)
        secret = secret_raw.decode('ascii')
        if not re.fullmatch(r'[a-f0-9]{64}',secret):
            raise ValueError('Invalid client secret')
        target = home/'.hermes/config.yaml'
        original, _ = files._read_file(target, private=True)
        parsed = renderer.parse(original)
        updated = renderer.render(original, secret)
        probe(home, parsed['model'], secret)
        check_services()
        if os.environ.get('HERMES_FAST_ROUTE_PREFLIGHT_ONLY') == '1':
            print('switch_config=unchanged', flush=True)
            return
        run = root/sys.argv[1]
        run.mkdir(mode=0o700)
        files.prepare(run/'transaction', [(target, updated)])
        try:
            files.install(run/'transaction')
            files.verify_installed(run/'transaction')
            check_services()
            new, _ = files._read_file(target, private=True)
            result = renderer.parse(new)
            if result.get('model',{}).get('api_key') != secret or result.get('fallback_providers',[{}])[0].get('model') != 'puta':
                raise ValueError('Verification failed')
            files._write_new(run/'committed', b'yes\n', 0o600)
            files._sync_dir(run)
            print('switch_config=installed', flush=True)
            print('switch_gateway=active', flush=True)
            print('switch_bridge=active', flush=True)
        except Exception:
            try:
                files.restore(run/'transaction')
                print('switch_rollback=restored', flush=True)
            except Exception:
                print('switch_rollback=failed', flush=True)
            raise
    finally:
        os.close(fd)

if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('switch_change=failed', flush=True)
        raise SystemExit(1) from None
