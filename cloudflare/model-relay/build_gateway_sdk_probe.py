#!/usr/bin/env python3
"""Build a probe using the running gateway's executable and Python environment."""
import base64
from pathlib import Path

payload = base64.b64encode((Path(__file__).parent / 'probe_sdk.py').read_bytes()).decode('ascii')
print('import base64, os, pathlib, subprocess, sys, tempfile')
print('payload = ' + repr(payload))
print('''
os.umask(0o077)
uid = os.getuid()
runtime = '/run/user/' + str(uid)
service_env = dict(os.environ, XDG_RUNTIME_DIR=runtime, DBUS_SESSION_BUS_ADDRESS='unix:path=' + runtime + '/bus')
try:
    p = subprocess.run(['systemctl', '--user', 'show', 'hermes-gateway.service', '-p', 'MainPID', '--value'], env=service_env, capture_output=True, timeout=10, check=True)
    pid = p.stdout.decode('ascii').strip()
    if not pid.isdigit() or pid == '0':
        raise ValueError('gateway absent')
    proc = pathlib.Path('/proc') / pid
    if proc.stat().st_uid != uid:
        raise ValueError('gateway owner')
    argv = proc.joinpath('cmdline').read_bytes().split(b'\\0')
    executable = pathlib.Path(os.fsdecode(argv[0]))
    if not executable.is_absolute() or not executable.name.startswith('python'):
        raise ValueError('unexpected gateway executable')
    a, b = executable.stat(), proc.joinpath('exe').stat()
    if (a.st_dev, a.st_ino) != (b.st_dev, b.st_ino):
        raise ValueError('gateway executable differs')
    allowed = {b'HOME', b'PATH', b'PYTHONPATH', b'PYTHONHOME', b'VIRTUAL_ENV', b'LANG', b'LC_ALL',
               b'HTTPS_PROXY', b'HTTP_PROXY', b'ALL_PROXY', b'NO_PROXY', b'https_proxy', b'http_proxy',
               b'all_proxy', b'no_proxy', b'SSL_CERT_FILE', b'SSL_CERT_DIR'}
    env = {}
    for entry in proc.joinpath('environ').read_bytes().split(b'\\0'):
        if b'=' in entry:
            key, value = entry.split(b'=', 1)
            if key in allowed:
                env[os.fsdecode(key)] = os.fsdecode(value)
    env.setdefault('HOME', str(pathlib.Path.home()))
    cwd = os.readlink(proc / 'cwd')
    check = subprocess.run([str(executable), '-c', 'import openai'], cwd=cwd, env=env, capture_output=True, timeout=15)
    if check.returncode:
        print('sdk_runtime=import_failed', flush=True)
        raise SystemExit(1)
    print('sdk_runtime=gateway', flush=True)
    with tempfile.TemporaryDirectory(prefix='hermes-gateway-sdk-', dir='/dev/shm') as name:
        path = pathlib.Path(name) / 'probe.py'
        path.write_bytes(base64.b64decode(payload))
        result = subprocess.run([str(executable), str(path)], cwd=cwd, env=env, timeout=165)
        raise SystemExit(result.returncode)
except (OSError, ValueError, IndexError, UnicodeError, subprocess.SubprocessError):
    print('sdk_runtime=failed', flush=True)
    raise SystemExit(1)
''')
