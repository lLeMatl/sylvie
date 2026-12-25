#!/usr/bin/env python3
"""Generate a credential-free bootstrap for one gateway streaming change."""
import base64
from pathlib import Path

root = Path(__file__).resolve().parent
names = ('enable_gateway_streaming.py', 'live_relay_cutover.py', 'transaction_files.py')
payload = {name: base64.b64encode((root / name).read_bytes()).decode('ascii') for name in names}
print('import base64, os, pathlib, re, stat, subprocess, sys')
print('payload = ' + repr(payload))
print('''
if len(sys.argv) != 2 or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[1]):
    raise SystemExit(1)
os.umask(0o077)
home = pathlib.Path.home().resolve()
base = home / '.local/share/hermes-streaming-changes'
base.mkdir(mode=0o700, exist_ok=True)
info = base.lstat()
if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or base.resolve() != base:
    raise SystemExit(1)
root = base / sys.argv[1]
root.mkdir(mode=0o700)
for name, value in payload.items():
    fd = os.open(root / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'wb') as f:
        f.write(base64.b64decode(value))
        f.flush()
        os.fsync(f.fileno())
for directory in (root, base):
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)
result = subprocess.run([sys.executable, str(root / 'enable_gateway_streaming.py'), 'apply', sys.argv[1]])
raise SystemExit(result.returncode)
''')
