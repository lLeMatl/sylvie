#!/usr/bin/env python3
"""Build a probe using the running gateway's executable and Python environment."""
import base64
from pathlib import Path
import sys

mode = sys.argv[1] if len(sys.argv) == 2 else 'sdk'
if mode not in ('sdk', 'fallback', 'configured', 'bridge'):
    raise SystemExit(1)
filename = 'probe_hermes_fallback.py' if mode in ('fallback', 'configured') else 'probe_bridge_sdk.py' if mode == 'bridge' else 'probe_sdk.py'
payload = base64.b64encode((Path(__file__).parent / filename).read_bytes()).decode('ascii')
print('import base64, json, os, pathlib, re, stat, subprocess, sys, tempfile')
print('payload = ' + repr(payload))
print('mode = ' + repr(mode))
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
    source = 'gateway'
    if check.returncode:
        # Gateway bootstrappers sometimes add a venv to sys.path after process
        # startup. Native extension mappings identify environments actually
        # loaded by this gateway rather than an arbitrary installed venv.
        source = 'mapped_venv'
        matched = re.findall(rb'(/[^\\s]+?)/lib/python[0-9.]+/site-packages/', proc.joinpath('maps').read_bytes())
        selected = None
        for raw in dict.fromkeys(matched):
            root = pathlib.Path(os.fsdecode(raw))
            if not root.is_absolute() or not root.is_relative_to(pathlib.Path.home()) or not (root / 'pyvenv.cfg').is_file():
                continue
            candidate = root / 'bin/python'
            if not candidate.is_file() or not os.access(candidate, os.X_OK):
                continue
            trial = subprocess.run([str(candidate), '-c', 'import openai'], cwd=cwd, env=env, capture_output=True, timeout=15)
            if trial.returncode == 0:
                selected = candidate
                break
        if selected is None:
            print('sdk_runtime=import_failed', flush=True)
            raise SystemExit(1)
        executable = selected
    print('sdk_runtime=' + source, flush=True)
    with tempfile.TemporaryDirectory(prefix='hermes-gateway-sdk-', dir='/dev/shm') as name:
        path = pathlib.Path(name) / 'probe.py'
        path.write_bytes(base64.b64decode(payload))
        if mode in ('fallback', 'configured'):
            original_home = pathlib.Path.home()
            project = original_home / 'sylvie/hermes-agent'
            revision = subprocess.run(['git', '-C', str(project), 'rev-parse', 'HEAD'], capture_output=True, timeout=10, check=True).stdout.decode('ascii').strip()
            if revision != '439ff8b46ae8004254e2ff7e5cb8f88befb6ff7e' or not project.is_dir():
                raise ValueError('Unexpected live checkout')
            env.update({'HOME': name, 'HERMES_HOME': name, 'XDG_CONFIG_HOME': name, 'XDG_CACHE_HOME': name,
                        'HF_HOME': name, 'TMPDIR': name, 'PYTHONPATH': str(project), 'PYTHONDONTWRITEBYTECODE': '1',
                        'MODEL_RELAY_SECRET_FILE': str(original_home / '.config/hermes-model-relay/client-secret'),
                        'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_TERMINAL_PROMPT': '0'})
            if mode == 'configured':
                import yaml
                config = original_home / '.hermes/config.yaml'
                info = config.lstat()
                if (not stat.S_ISREG(info.st_mode) or info.st_uid != uid or info.st_mode & 0o077 or
                        info.st_nlink != 1 or config.resolve() != config or info.st_size > 2000000):
                    raise ValueError('Unsafe configuration')
                with os.fdopen(os.open(config, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as stream:
                    raw_config = yaml.safe_load(stream.read(2000001))
                if not isinstance(raw_config, dict) or not isinstance(raw_config.get('fallback_providers'), list):
                    raise ValueError('Missing configured fallback')
                # Only the fallback list is copied into private tmpfs; no other
                # production config or user state is passed into the sandbox.
                isolated = pathlib.Path(name) / 'fallback.json'
                fd = os.open(isolated, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
                with os.fdopen(fd, 'w', encoding='utf-8') as stream:
                    json.dump({'fallback_providers': raw_config['fallback_providers']}, stream)
                env.update({'FALLBACK_READ_LIVE_CONFIG': '1', 'MODEL_RELAY_CONFIG_FILE': str(isolated)})
            cwd = name
        result = subprocess.run([str(executable), str(path)], cwd=cwd, env=env, timeout=165)
        raise SystemExit(result.returncode)
except (OSError, ValueError, IndexError, UnicodeError, subprocess.SubprocessError):
    print('sdk_runtime=failed', flush=True)
    raise SystemExit(1)
''')
