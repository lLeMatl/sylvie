#!/usr/bin/env python3
"""Build the pinned, persistent, watchdog-backed screenshot activation bootstrap."""
import ast
import base64
import hashlib
from pathlib import Path

root=Path(__file__).resolve().parent
project=root.parents[1]/'hermes-agent'
tree=ast.parse((root/'install_screenshot_delivery.py').read_text())
target_nodes=[node.value for node in tree.body if isinstance(node,ast.Assign)
              and any(isinstance(target,ast.Name) and target.id=='TARGETS' for target in node.targets)]
if len(target_nodes)!=1:
    raise ValueError('Missing pinned targets')
targets=ast.literal_eval(target_nodes[0])

names=('install_screenshot_delivery.py','live_relay_cutover.py','transaction_files.py',
       'configure_chunk_route.py','render_chunk_route.py','render_fast_route.py')
payload={name:base64.b64encode((root/name).read_bytes()).decode('ascii') for name in names}
for index,(name,_,expected) in enumerate(targets):
    raw=(project/name).read_bytes()
    if hashlib.sha256(raw).hexdigest()!=expected:
        raise ValueError('Candidate hash changed; review and pin it before building')
    payload['candidate-'+str(index)]=base64.b64encode(raw).decode('ascii')
print('import base64, os, pathlib, re, stat, subprocess, sys')
print('payload='+repr(payload))
print('''
if len(sys.argv)!=2 or not re.fullmatch(r'[1-9][0-9]{0,19}',sys.argv[1]): raise SystemExit(1)
os.umask(0o077)
home=pathlib.Path.home().resolve()
base=home/'.local/share/hermes-screenshot-delivery'
base.mkdir(mode=0o700,exist_ok=True)
info=base.lstat()
if not stat.S_ISDIR(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o077 or base.resolve()!=base:
    raise SystemExit(1)
root=base/sys.argv[1]
root.mkdir(mode=0o700)
for name,value in payload.items():
    fd=os.open(root/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as stream:
        stream.write(base64.b64decode(value)); stream.flush(); os.fsync(stream.fileno())
for directory in (root,base):
    fd=os.open(directory,os.O_RDONLY|os.O_DIRECTORY)
    try: os.fsync(fd)
    finally: os.close(fd)
try:
    result=subprocess.run([sys.executable,str(root/'install_screenshot_delivery.py'),'apply',sys.argv[1]],timeout=300)
    raise SystemExit(result.returncode)
except subprocess.TimeoutExpired:
    print('delivery_operation=timeout_watchdog_armed',flush=True)
    raise SystemExit(1) from None
''')
