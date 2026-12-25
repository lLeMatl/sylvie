#!/usr/bin/env python3
"""Emit a bounded one-off cutover bootstrap; contains code, not credentials."""
import base64
from pathlib import Path

repo = Path(__file__).resolve().parents[2]
auto = repo / 'deploy/autodeploy'
names = (
    'hermes-agent/plugins/platforms/telegram/adapter.py',
    'hermes-agent/plugins/platforms/telegram/standalone.py',
    'hermes-agent/plugins/platforms/telegram/telegram_network.py',
    'hermes-agent/terminal_backends/local_env_policy.py',
)
payload = {'live_relay_cutover.py': (auto / 'live_relay_cutover.py').read_bytes(),
           'transaction_files.py': (auto / 'transaction_files.py').read_bytes()}
for index, name in enumerate(names):
    payload['overlay-' + str(index)] = (repo / name).read_bytes()
payload = {name: base64.b64encode(value).decode('ascii') for name, value in payload.items()}
print('import base64, os, pathlib, re, stat, subprocess, sys')
print('payload = ' + repr(payload))
print('''
if len(sys.argv) != 2 or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[1]):
    raise SystemExit(1)
os.umask(0o077)
home = pathlib.Path.home().resolve()
base = home / '.local/share/hermes-relay-cutovers'
base.mkdir(mode=0o700, exist_ok=True)
info = base.lstat()
if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or base.resolve() != base:
    raise SystemExit(1)
root = base / sys.argv[1]
root.mkdir(mode=0o700)
for name, value in payload.items():
    data = base64.b64decode(value)
    fd = os.open(root / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'wb') as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
for directory in (root, base):
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)
result = subprocess.run([sys.executable, str(root / 'live_relay_cutover.py'), 'deploy', sys.argv[1]])
raise SystemExit(result.returncode)
''')
