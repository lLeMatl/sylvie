#!/usr/bin/env python3
"""Emit a private in-memory bootstrap for the reversible model-route operation."""
import base64
from pathlib import Path

root = Path(__file__).resolve().parent
names = ('configure_fast_route.py', 'render_fast_route.py', 'transaction_files.py', 'probe_model_stream.py', 'probe_switch_routes.py')
payload = {name: base64.b64encode((root/name).read_bytes()).decode('ascii') for name in names}
print('import base64, os, pathlib, re, subprocess, sys, tempfile')
print('payload = ' + repr(payload))
print('''
if len(sys.argv) != 3 or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[1]) or sys.argv[2] not in ('preflight', 'install'):
    raise SystemExit(1)
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-route-change-', dir='/dev/shm') as name:
    root = pathlib.Path(name)
    for filename, content in payload.items():
        (root/filename).write_bytes(base64.b64decode(content))
    env = dict(os.environ)
    env.pop('HERMES_FAST_ROUTE_PREFLIGHT_ONLY', None)
    if sys.argv[2] == 'preflight':
        env['HERMES_FAST_ROUTE_PREFLIGHT_ONLY'] = '1'
    result = subprocess.run(['/usr/bin/python3', str(root/'configure_fast_route.py'), sys.argv[1]], env=env, timeout=180)
    raise SystemExit(result.returncode)
''')
