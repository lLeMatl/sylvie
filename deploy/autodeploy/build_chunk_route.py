#!/usr/bin/env python3
"""Emit an in-memory bootstrap for the narrow chunk-bridge route update."""
import base64
from pathlib import Path

root = Path(__file__).resolve().parent
names = ('configure_chunk_route.py', 'render_chunk_route.py', 'render_fast_route.py', 'transaction_files.py')
payload = {name: base64.b64encode((root/name).read_bytes()).decode('ascii') for name in names}
print('import base64, os, pathlib, re, subprocess, sys, tempfile')
print('payload = ' + repr(payload))
print('''
if len(sys.argv) != 2 or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[1]): raise SystemExit(1)
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-chunk-route-', dir='/dev/shm') as name:
    root = pathlib.Path(name)
    for filename, content in payload.items():
        (root/filename).write_bytes(base64.b64decode(content))
    result = subprocess.run(['/usr/bin/python3', str(root/'configure_chunk_route.py'), sys.argv[1]], timeout=90)
    raise SystemExit(result.returncode)
''')
