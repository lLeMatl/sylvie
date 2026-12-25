#!/usr/bin/env python3
"""Emit in-memory bootstrap for a bounded gateway-mapped inventory."""
import base64
from pathlib import Path
root=Path(__file__).resolve().parent
names=('probe_capability_config.py','configure_fast_route.py','render_fast_route.py','transaction_files.py','probe_model_stream.py')
payload={n:base64.b64encode((root/n).read_bytes()).decode('ascii') for n in names}
print('import base64, os, pathlib, subprocess, sys, tempfile')
print('payload='+repr(payload))
print('''
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-capabilities-',dir='/dev/shm') as name:
    root=pathlib.Path(name)
    for filename,data in payload.items(): (root/filename).write_bytes(base64.b64decode(data))
    sys.path.insert(0,name)
    import configure_fast_route as helper
    home=pathlib.Path.home().resolve()
    exe,env=helper.mapped_venv(home)
    env.update(HOME=str(home),HERMES_HOME=str(home/'.hermes'),HERMES_SESSION_PLATFORM='telegram',HERMES_DISABLE_LAZY_INSTALLS='1')
    result=subprocess.run([str(exe),str(root/'probe_capability_config.py')],cwd=name,env=env,capture_output=True,timeout=60)
    sys.stdout.buffer.write(result.stdout)
    raise SystemExit(result.returncode)
''')
