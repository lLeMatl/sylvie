#!/usr/bin/env python3
"""Emit read-only runtime-capabilities probe using the mapped gateway venv."""
import base64
from pathlib import Path

root=Path(__file__).resolve().parent
names=('inspect_runtime_caps.py','configure_fast_route.py','render_fast_route.py','transaction_files.py','probe_model_stream.py')
payload={name:base64.b64encode((root/name).read_bytes()).decode('ascii') for name in names}
print('import base64, os, pathlib, subprocess, sys, tempfile')
print('payload = '+repr(payload))
print('''
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-caps-',dir='/dev/shm') as name:
    root=pathlib.Path(name)
    for filename, data in payload.items(): (root/filename).write_bytes(base64.b64decode(data))
    sys.path.insert(0,name)
    import configure_fast_route as helper
    home=pathlib.Path.home().resolve()
    import yaml
    config=yaml.safe_load((home/'.hermes/config.yaml').read_bytes()) or {}
    def kind(value): return 'absent' if value is None else 'mapping' if isinstance(value,dict) else 'other'
    providers=config.get('providers')
    custom=providers.get('custom') if isinstance(providers,dict) else None
    models=custom.get('models') if isinstance(custom,dict) else None
    model=models.get('kitani/qwen-27b') if isinstance(models,dict) else None
    for key,value in (('providers',providers),('custom',custom),('models',models),('model',model)):
        print('caps_config_'+key+'='+kind(value),flush=True)
    print('caps_config_stale='+('yes' if isinstance(model,dict) and 'stale_timeout_seconds' in model else 'no'),flush=True)
    executable, env=helper.mapped_venv(home)
    system_env=helper.user_env()
    cp=subprocess.run(['systemctl','--user','show','hermes-gateway.service','-p','MainPID','--value'],env=system_env,capture_output=True,check=True,timeout=10)
    pid=cp.stdout.decode('ascii').strip()
    if not pid.isdigit() or pid=='0': raise SystemExit(1)
    for entry in (pathlib.Path('/proc')/pid/'environ').read_bytes().split(b'\\0'):
        if b'=' not in entry: continue
        key,value=entry.split(b'=',1)
        if key in (b'HERMES_HOME',b'HERMES_STREAM_STALE_TIMEOUT',b'HERMES_LOCAL_STREAM_STALE_TIMEOUT'):
            env[os.fsdecode(key)] = os.fsdecode(value)
    env['HOME']=str(home)
    env['HERMES_DISABLE_LAZY_INSTALLS']='1'
    result=subprocess.run([str(executable),str(root/'inspect_runtime_caps.py')],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=60)
    sys.stdout.buffer.write(result.stdout)
    raise SystemExit(result.returncode)
''')
