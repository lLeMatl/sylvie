#!/usr/bin/env python3
import base64
from pathlib import Path
root = Path(__file__).resolve().parent
names = ('verify_installed_runtime.py','probe_installed_runtime.py','configure_fast_route.py','render_fast_route.py','transaction_files.py','probe_model_stream.py')
payload = {name:base64.b64encode((root/name).read_bytes()).decode('ascii') for name in names}
print('import base64, os, pathlib, subprocess, tempfile')
print('payload = ' + repr(payload))
print('''
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-runtime-check-', dir='/dev/shm') as name:
    root=pathlib.Path(name)
    for filename, data in payload.items():
        (root/filename).write_bytes(base64.b64decode(data))
    result=subprocess.run(['/usr/bin/python3', str(root/'verify_installed_runtime.py')], timeout=90)
    raise SystemExit(result.returncode)
''')
