#!/usr/bin/env python3
"""Build a read-only production readiness probe for the exact pinned change."""
import base64
from pathlib import Path

root=Path(__file__).resolve().parent
project=root.parents[1]/'hermes-agent'
names=('install_screenshot_delivery.py','live_relay_cutover.py','transaction_files.py',
       'configure_chunk_route.py','render_chunk_route.py','render_fast_route.py')
payload={name:base64.b64encode((root/name).read_bytes()).decode('ascii') for name in names}
for i,name in enumerate(('gateway/run_media_append.py','gateway/run_turn_runner.py','tools/browser_use_cli.py')):
    payload['candidate-'+str(i)]=base64.b64encode((project/name).read_bytes()).decode('ascii')
print('import base64, os, pathlib, re, subprocess, sys, tempfile')
print('payload='+repr(payload))
print('''
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-delivery-ready-',dir='/dev/shm') as name:
    root=pathlib.Path(name)
    for filename,content in payload.items(): (root/filename).write_bytes(base64.b64decode(content))
    sys.path.insert(0,name)
    import install_screenshot_delivery as change
    runtime='/run/user/'+str(os.getuid())
    os.environ.update(XDG_RUNTIME_DIR=runtime,DBUS_SESSION_BUS_ADDRESS='unix:path='+runtime+'/bus',
                      GIT_CONFIG_NOSYSTEM='1',GIT_CONFIG_GLOBAL='/dev/null')
    stage='bridge'
    try:
        home=pathlib.Path.home().resolve()
        change.bridges.check_services()
        stage='idle'
        change.idle(home)
        stage='restart'
        pid=change.restart_eligible()
        stage='preimage'
        change.validate_sources(home,root)
        stage='journal'
        invocation=change.gateway.command('systemctl','--user','show','hermes-gateway.service','-p','InvocationID','--value')
        value=invocation.stdout.strip().decode('ascii')
        if invocation.returncode or not re.fullmatch(r'[a-f0-9]{32}',value): raise ValueError('Invocation ID')
        log=change.gateway.command('journalctl','--user','-u','hermes-gateway.service',
                    '--since','-7 days','--no-pager','-o','cat','-n','20000','_SYSTEMD_INVOCATION_ID='+value,timeout=20)
        if log.returncode or not re.search(rb'connected to telegram \\(polling mode\\)',log.stdout,re.I):
            raise ValueError('No invocation-specific polling log')
        print('delivery_ready=pass',flush=True)
    except Exception:
        print('delivery_ready='+stage,flush=True)
        raise SystemExit(1) from None
''')
