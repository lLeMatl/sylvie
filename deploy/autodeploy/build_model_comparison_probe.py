#!/usr/bin/env python3
"""Emit a temporary, self-contained model-comparison probe."""
import base64
from pathlib import Path

root = Path(__file__).resolve().parent
payload = {name: base64.b64encode((root / name).read_bytes()).decode('ascii')
           for name in ('probe_model_comparison.py', 'probe_model_stream.py')}
print('import base64, os, pathlib, subprocess, sys, tempfile')
print('payload = ' + repr(payload))
print('''
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-model-compare-', dir='/dev/shm') as name:
    root = pathlib.Path(name)
    for filename, content in payload.items():
        (root / filename).write_bytes(base64.b64decode(content))
    result = subprocess.run([sys.executable, str(root / 'probe_model_comparison.py')])
    raise SystemExit(result.returncode)
''')
