#!/usr/bin/env python3
"""Emit a private temporary, self-contained synthetic speed probe."""
import base64
from pathlib import Path

here = Path(__file__).resolve().parent
sources = {'probe_speed_comparison.py': here / 'probe_speed_comparison.py',
           'probe_model_stream.py': here / 'probe_model_stream.py',
           'probe_from_vps.py': here.parents[1] / 'cloudflare/model-relay/probe_from_vps.py'}
payload = {name: base64.b64encode(path.read_bytes()).decode('ascii') for name, path in sources.items()}
print('import base64, os, pathlib, subprocess, sys, tempfile')
print('payload = ' + repr(payload))
print('''
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-speed-', dir='/dev/shm') as name:
    root = pathlib.Path(name)
    for filename, content in payload.items():
        (root / filename).write_bytes(base64.b64decode(content))
    result = subprocess.run([sys.executable, str(root / 'probe_speed_comparison.py')], timeout=190)
    raise SystemExit(result.returncode)
''')
