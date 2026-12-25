#!/usr/bin/env python3
"""Emit an in-memory bootstrap for isolated preflight and transactional install."""
import base64
from pathlib import Path

root = Path(__file__).resolve().parent
names = ('configure_capability_config.py', 'probe_capability_config.py', 'render_capability_config.py',
         'configure_fast_route.py', 'render_fast_route.py', 'configure_chunk_route.py',
         'render_chunk_route.py', 'transaction_files.py', 'probe_model_stream.py')
payload = {name: base64.b64encode((root/name).read_bytes()).decode('ascii') for name in names}
print('import base64, os, pathlib, re, subprocess, sys, tempfile')
print('payload='+repr(payload))
print('''
if len(sys.argv)!=3 or not re.fullmatch(r'[1-9][0-9]{0,19}',sys.argv[1]) or sys.argv[2] not in ('preflight','install'):
    raise SystemExit(1)
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-capability-change-',dir='/dev/shm') as name:
    root=pathlib.Path(name)
    for filename,data in payload.items(): (root/filename).write_bytes(base64.b64decode(data))
    result=subprocess.run(['/usr/bin/python3',str(root/'configure_capability_config.py'),sys.argv[1],sys.argv[2]],timeout=120)
    raise SystemExit(result.returncode)
''')
