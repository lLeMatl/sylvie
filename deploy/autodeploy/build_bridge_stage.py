#!/usr/bin/env python3
"""Emit a private bootstrap to stage the loopback bridge without changing Hermes."""
import base64
from pathlib import Path

root = Path(__file__).resolve().parents[2]
files = {'bridge': root / 'cloudflare/model-relay/local_proxy.py', 'probe': root / 'deploy/autodeploy/probe_compressed_relay.py'}
payload = {name: base64.b64encode(path.read_bytes()).decode('ascii') for name, path in files.items()}
print('import base64, errno, grp, os, pathlib, pwd, re, socket, stat, subprocess, sys, time')
print('payload = ' + repr(payload))
print('''
if len(sys.argv) != 2 or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[1]):
    raise SystemExit(1)
os.umask(0o077)
home = pathlib.Path.home().resolve()
if not re.fullmatch(r'/(?:home/[a-zA-Z0-9_.-]+|root)', str(home)):
    print('bridge_step=home_rejected', flush=True)
    raise SystemExit(1)
uid = os.getuid()
runtime = '/run/user/' + str(uid)
env = dict(os.environ, XDG_RUNTIME_DIR=runtime, DBUS_SESSION_BUS_ADDRESS='unix:path=' + runtime + '/bus')

def systemctl(*args, check=True):
    return subprocess.run(['systemctl', '--user', *args], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, check=check)

def directory(path, private=False):
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode):
        print('bridge_dir_issue=not_dir', flush=True); raise ValueError('Unsafe directory')
    if info.st_uid != uid:
        print('bridge_dir_issue=owner', flush=True); raise ValueError('Unsafe directory')
    if info.st_mode & (0o077 if private else 0o002):
        print('bridge_dir_issue=mode', flush=True); raise ValueError('Unsafe directory')
    if info.st_mode & 0o020:
        username = pwd.getpwuid(uid).pw_name
        members = set(grp.getgrgid(info.st_gid).gr_mem) | {entry.pw_name for entry in pwd.getpwall() if entry.pw_gid == info.st_gid}
        if not members <= {username}:
            print('bridge_dir_issue=mode', flush=True); raise ValueError('Shared group directory')
    try:
        os.getxattr(path, 'system.posix_acl_access')
    except OSError as exc:
        if exc.errno not in (errno.ENODATA, errno.ENOTSUP, errno.EOPNOTSUPP):
            raise
    else:
        print('bridge_dir_issue=mode', flush=True); raise ValueError('Extended ACL')
    if path.resolve() != path:
        print('bridge_dir_issue=resolve', flush=True); raise ValueError('Unsafe directory')

def create(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'wb') as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())

unit = home / '.config/systemd/user/hermes-model-compression.service'
root = home / '.config/hermes-model-relay/compression'
run = root / sys.argv[1]
created_unit = False
started = False
try:
    print('bridge_step=directories', flush=True)
    for label, path in (('config', home / '.config'), ('systemd', home / '.config/systemd'), ('user', unit.parent), ('relay', home / '.config/hermes-model-relay'), ('root', root)):
        print('bridge_dir=' + label, flush=True)
        directory(path, private=(label in ('relay', 'root')))
    print('bridge_step=preflight', flush=True)
    if unit.exists() or unit.is_symlink() or unit.with_name(unit.name + '.d').exists():
        raise ValueError('Existing service')
    existing = systemctl('show', unit.name, '-p', 'LoadState', '--value', check=False).stdout.decode().strip()
    if existing not in ('', 'not-found'):
        raise ValueError('Existing loaded service')
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(('127.0.0.1', 18517))
    print('bridge_step=install', flush=True)
    run.mkdir(mode=0o700)
    script = run / 'local_proxy.py'
    create(script, base64.b64decode(payload['bridge']))
    service = ('[Unit]\\nDescription=Hermes model compression bridge\\nAfter=network-online.target\\n'
               '[Service]\\nType=simple\\nExecStart=/usr/bin/python3 ' + str(script) + '\\n'
               'Restart=on-failure\\nRestartSec=3\\nNoNewPrivileges=true\\nStandardOutput=null\\nStandardError=null\\n'
               '[Install]\\nWantedBy=default.target\\n').encode()
    create(unit, service)
    created_unit = True
    print('bridge_step=service', flush=True)
    systemctl('daemon-reload')
    systemctl('start', unit.name)
    started = True
    ready = False
    for _ in range(50):
        try:
            with socket.create_connection(('127.0.0.1', 18517), timeout=1):
                ready = True
                break
        except OSError:
            time.sleep(0.1)
    if not ready or systemctl('is-active', '--quiet', unit.name, check=False).returncode:
        raise ValueError('Bridge did not start')
    print('bridge_step=probe', flush=True)
    p_env = dict(os.environ, HERMES_TEST_LOCAL_BRIDGE='1')
    result = subprocess.run(['/usr/bin/python3', '-'], input=base64.b64decode(payload['probe']), env=p_env,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=300)
    lines = result.stdout.decode('ascii').splitlines()
    for line in lines:
        if re.fullmatch(r'compressed_(json|long|tool)=(pass|fail|error|bad_type|wire_too_large|http(?:400|401|403|413|429|500|502|503|504|other))(?:_ms[0-9]+)?', line):
            print('bridge_result_' + line, flush=True)
    if result.returncode or len(lines) != 4 or lines[-1] != 'compressed_probe=complete':
        raise ValueError('Incomplete bridge probe')
    passed = 0
    for task, line in zip(('json', 'long', 'tool'), lines[:3]):
        if not re.fullmatch(r'compressed_' + task + r'=(pass|http429)_ms[0-9]+', line):
            raise ValueError('Bridge probe failed')
        passed += '=pass_' in line
        print('bridge_' + line, flush=True)
    if not passed:
        raise ValueError('No successful bridge request')
    print('bridge_step=enable', flush=True)
    systemctl('enable', unit.name)
    if systemctl('is-active', '--quiet', unit.name, check=False).returncode:
        raise ValueError('Bridge no longer active')
    print('bridge_stage=enabled', flush=True)
except Exception as error:
    name = type(error).__name__
    allowed = ('OSError', 'ValueError', 'UnicodeError', 'TimeoutExpired', 'CalledProcessError', 'TypeError', 'NameError', 'AttributeError', 'KeyError', 'UnboundLocalError')
    print('bridge_exception=' + (name if name in allowed else 'other'), flush=True)
    if started:
        try:
            systemctl('stop', unit.name, check=False)
            systemctl('disable', unit.name, check=False)
        except Exception:
            print('bridge_cleanup=timeout', flush=True)
    if created_unit:
        try:
            unit.unlink()
            systemctl('daemon-reload', check=False)
        except OSError:
            pass
    print('bridge_stage=failed', flush=True)
    raise SystemExit(1) from None
''')
