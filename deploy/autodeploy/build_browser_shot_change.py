#!/usr/bin/env python3
"""Emit a pinned exact-preimage bootstrap for the screenshot path fix."""
import base64
import hashlib
from pathlib import Path
import subprocess
import sys

root=Path(__file__).resolve().parent
repo=root.parents[1]
target='hermes-agent/tools/browser_use_shot.py'
new=(repo/target).read_bytes()
needle=b'                img.save(path)\n        return path\n'
replacement=(b'                img.save(path)\n'
             b'        # browser_exec discovers screenshots from harness stdout. The documented\n'
             b'        # bare capture_screenshot() call must expose its path as well as return it.\n'
             b'        print(path, flush=True)\n        return path\n')
if new.count(replacement)!=1:
    raise ValueError('Unexpected candidate patch')
old=new.replace(replacement,needle)
if hashlib.sha256(old).hexdigest()!='5166e4e6981c1160349a2ae5304597741ddd3e2a75a1d265bd3391e5bb1c8ae6':
    raise ValueError('Unexpected expected preimage')
names=('configure_browser_shot.py','configure_chunk_route.py','render_chunk_route.py','render_fast_route.py','transaction_files.py')
payload={name:base64.b64encode((root/name).read_bytes()).decode('ascii') for name in names}
payload['old.py']=base64.b64encode(old).decode('ascii')
payload['new.py']=base64.b64encode(new).decode('ascii')
probe=subprocess.run([sys.executable,str(root/'build_browser_candidate.py')],check=True,capture_output=True).stdout
payload['browser_probe.py']=base64.b64encode(probe).decode('ascii')
print('import base64, os, pathlib, re, subprocess, sys, tempfile')
print('payload = '+repr(payload))
print('''
if len(sys.argv)!=2 or not re.fullmatch(r'[1-9][0-9]{0,19}',sys.argv[1]): raise SystemExit(1)
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-browser-fix-',dir='/dev/shm') as name:
    root=pathlib.Path(name)
    for filename,content in payload.items(): (root/filename).write_bytes(base64.b64decode(content))
    result=subprocess.run(['/usr/bin/python3',str(root/'configure_browser_shot.py'),sys.argv[1],
                           str(root/'old.py'),str(root/'new.py'),str(root/'browser_probe.py')],timeout=200)
    raise SystemExit(result.returncode)
''')
