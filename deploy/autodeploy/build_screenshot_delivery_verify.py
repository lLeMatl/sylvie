#!/usr/bin/env python3
"""Build an isolated verification of installed gateway code, approvals, and capture."""
import ast
import base64
from pathlib import Path

root=Path(__file__).resolve().parent
names=('probe_screenshot_delivery.py','probe_capability_config.py','configure_fast_route.py','render_fast_route.py',
       'transaction_files.py','probe_model_stream.py','live_relay_cutover.py','configure_chunk_route.py','render_chunk_route.py')
payload={name:base64.b64encode((root/name).read_bytes()).decode('ascii') for name in names}
tree=ast.parse((root/'install_screenshot_delivery.py').read_text())
targets=ast.literal_eval(next(n.value for n in tree.body if isinstance(n,ast.Assign)
                              and any(isinstance(t,ast.Name) and t.id=='TARGETS' for t in n.targets)))
expected={name:new for name,_,new in targets}
print('import base64, hashlib, json, os, pathlib, re, subprocess, sys, tempfile')
print('payload='+repr(payload))
print('expected='+repr(expected))
print('''
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-delivery-verify-',dir='/dev/shm') as name:
    root=pathlib.Path(name)
    for filename,data in payload.items(): (root/filename).write_bytes(base64.b64decode(data))
    sys.path.insert(0,name)
    import configure_fast_route as helper
    import configure_chunk_route as bridges
    import live_relay_cutover as gateway
    stage='service'
    try:
        home=pathlib.Path.home().resolve()
        runtime='/run/user/'+str(os.getuid())
        os.environ.update(XDG_RUNTIME_DIR=runtime,DBUS_SESSION_BUS_ADDRESS='unix:path='+runtime+'/bus')
        bridges.check_services()
        active,pid=gateway.unit_props()
        if active!='active' or not pid.isdigit() or pid=='0': raise ValueError('Gateway inactive')
        marker=home/'.local/share/hermes-screenshot-delivery/51777155282/committed'
        if marker.is_symlink() or marker.read_bytes()!=b'yes\\n': raise ValueError('No committed marker')
        stage='files'
        project=home/'sylvie/hermes-agent'
        for filename,sha in expected.items():
            target=project/filename
            if target.is_symlink() or hashlib.sha256(target.read_bytes()).hexdigest()!=sha: raise ValueError('Unexpected installed source')
        exe,env=helper.mapped_venv(home)
        env.update(HOME=str(home),HERMES_HOME=str(home/'.hermes'),HERMES_DISABLE_LAZY_INSTALLS='1',
                   PYTHONDONTWRITEBYTECODE='1',HERMES_SESSION_PLATFORM='telegram')
        stage='capability'
        policy=subprocess.run([str(exe),str(root/'probe_capability_config.py')],cwd=str(project),env=env,capture_output=True,timeout=75)
        if policy.returncode or policy.stdout!=b'capability_probe=pass\\n': raise ValueError('Policy')
        stage='browser'
        probe=root/'probe_screenshot_delivery.py'
        resolved=subprocess.run([str(exe),str(probe),'chromium'],env=env,capture_output=True,timeout=30)
        binary=resolved.stdout.decode('utf-8').strip()
        if resolved.returncode or not pathlib.Path(binary).is_absolute() or not pathlib.Path(binary).is_file() or not os.access(binary,os.X_OK): raise ValueError('Browser')
        isolated=root/'home'
        isolated.mkdir(mode=0o700)
        (isolated/'config.yaml').write_text(json.dumps({'browser':{'executable_path':binary}}))
        (isolated/'config.yaml').chmod(0o600)
        env.update(HOME=str(isolated),HERMES_HOME=str(isolated),XDG_CONFIG_HOME=str(isolated),
                   XDG_CACHE_HOME=str(isolated),TMPDIR=str(isolated))
        for key in ('BU_CDP_URL','BU_CDP_WS','BROWSER_CDP_URL','BU_AUTOSPAWN','HERMES_SESSION_PLATFORM'): env.pop(key,None)
        stage='capture'
        check=subprocess.run([str(exe),str(probe),'test'],cwd=str(isolated),env=env,capture_output=True,timeout=110)
        if check.returncode or check.stdout!=b'delivery_preflight=pass\\n':
            text=check.stdout.decode('ascii','replace').strip()
            match=re.fullmatch(r'delivery_preflight=(startup|import|schema|capture|image|collector|runner|privacy)',text)
            stage='capture_'+(match.group(1) if match else 'unexpected')
            raise ValueError('Capture')
        stage='final'
        bridges.check_services()
        if gateway.unit_props()!=('active',pid): raise ValueError('Gateway changed')
        print('delivery_verify=pass',flush=True)
        print('capability_verify=pass',flush=True)
    except Exception:
        print('delivery_verify='+stage,flush=True)
        raise SystemExit(1) from None
''')
