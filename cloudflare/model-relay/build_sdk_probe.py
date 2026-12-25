#!/usr/bin/env python3
"""Create a temporary credential-free bootstrap for the VPS SDK probe."""
import base64
from pathlib import Path

payload = base64.b64encode((Path(__file__).parent / 'probe_sdk.py').read_bytes()).decode('ascii')
print('import base64, os, pathlib, subprocess, sys, tempfile')
print('payload = ' + repr(payload))
print('''
os.umask(0o077)
home = pathlib.Path.home()
candidates = [home / 'sylvie/hermes-agent/.venv/bin/python', home / 'sylvie/.venv/bin/python', home / '.hermes/venv/bin/python', home / '.local/share/hermes/venv/bin/python']
runtime = '/run/user/' + str(os.getuid())
env = dict(os.environ, XDG_RUNTIME_DIR=runtime, DBUS_SESSION_BUS_ADDRESS='unix:path=' + runtime + '/bus')
try:
    result = subprocess.run(['systemctl', '--user', 'show', 'hermes-gateway.service', '-p', 'MainPID', '--value'], env=env, capture_output=True, timeout=10, check=True)
    pid = result.stdout.decode().strip()
    if pid.isdigit() and pid != '0':
        cwd = pathlib.Path(os.readlink('/proc/' + pid + '/cwd'))
        if cwd.is_absolute():
            for root in (cwd, cwd.parent):
                candidates.extend((root / '.venv/bin/python', root / 'venv/bin/python'))
        argv = pathlib.Path('/proc', pid, 'cmdline').read_bytes().split(b'\\0')
        for raw in argv[:3]:
            path = pathlib.Path(os.fsdecode(raw))
            if path.is_absolute() and path.name.startswith('python'):
                candidates.insert(0, path)
            elif path.is_absolute() and path.is_file():
                candidates.extend((path.parent / 'python', path.parent.parent / '.venv/bin/python', path.parent.parent / 'venv/bin/python'))
                try:
                    with path.open('rb') as source:
                        first = source.readline(512)
                    if first.startswith(b'#!'):
                        executable = pathlib.Path(os.fsdecode(first[2:].strip().split(b' ', 1)[0]))
                        if executable.is_absolute() and executable.name.startswith('python'):
                            candidates.insert(0, executable)
                except OSError:
                    pass
        try:
            for item in pathlib.Path('/proc', pid, 'environ').read_bytes().split(b'\\0'):
                if item.startswith(b'VIRTUAL_ENV='):
                    directory = pathlib.Path(os.fsdecode(item.split(b'=', 1)[1]))
                    if directory.is_absolute() and directory.is_relative_to(home):
                        candidates.insert(0, directory / 'bin/python')
                elif item.startswith(b'PATH='):
                    for part in item.split(b'=', 1)[1].split(b':'):
                        directory = pathlib.Path(os.fsdecode(part))
                        if directory.is_absolute() and directory.is_relative_to(home):
                            candidates.append(directory / 'python')
        except OSError:
            pass
except (OSError, subprocess.SubprocessError, UnicodeError):
    pass
for root in (home, home / 'sylvie', home / '.local/share', home / '.local/share/uv/tools'):
    if root.is_dir():
        try:
            for child in root.iterdir():
                if child.is_dir() and child.name not in ('.git', 'node_modules', '.cache'):
                    candidates.extend((child / 'bin/python', child / '.venv/bin/python', child / 'venv/bin/python'))
        except OSError:
            pass
# A packaged gateway may keep its venv in a nested managed-install directory.
# Bound the read-only search and exclude bulky cache/repository trees.
for visited, (root, dirs, files) in enumerate(os.walk(home, topdown=True, followlinks=False)):
    if visited >= 4000:
        break
    current = pathlib.Path(root)
    depth = len(current.relative_to(home).parts)
    dirs[:] = [d for d in dirs if d not in ('.git', 'node_modules', '.cache', 'site-packages', 'backups', '.npm', '.rustup', '.cargo')]
    if 'pyvenv.cfg' in files:
        candidates.append(current / 'bin/python')
        dirs[:] = []
    elif depth >= 5:
        dirs[:] = []
    if len(candidates) > 500:
        break
candidates += [path.with_name('python3') for path in candidates if path.name == 'python']
candidates.append(pathlib.Path(sys.executable))
selected = None
for path in candidates:
    if not path.is_file() or not os.access(path, os.X_OK):
        continue
    try:
        result = subprocess.run([str(path), '-c', 'import openai'], capture_output=True, timeout=12)
        if result.returncode == 0:
            selected = path
            break
    except (OSError, subprocess.SubprocessError):
        pass
if selected is None:
    print('sdk_interpreter=missing', flush=True)
    raise SystemExit(1)
print('sdk_interpreter=' + ('system' if selected == pathlib.Path(sys.executable) else 'venv'), flush=True)
with tempfile.TemporaryDirectory(prefix='hermes-sdk-probe-', dir='/dev/shm') as name:
    path = pathlib.Path(name) / 'probe.py'
    path.write_bytes(base64.b64decode(payload))
    result = subprocess.run([str(selected), str(path)], timeout=165)
    raise SystemExit(result.returncode)
''')
