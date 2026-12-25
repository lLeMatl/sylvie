#!/usr/bin/env python3
"""Build an isolated gateway-runtime preflight, without changing the live checkout."""
import base64
from pathlib import Path

root=Path(__file__).resolve().parent
project=root.parents[1]/'hermes-agent'
helpers=('probe_screenshot_delivery.py','configure_fast_route.py','render_fast_route.py','transaction_files.py','probe_model_stream.py')
files={name:base64.b64encode((root/name).read_bytes()).decode('ascii') for name in helpers}
paths=('gateway/run_media_append.py','gateway/run_turn_runner.py','tools/browser_use_cli.py')
candidates={name:base64.b64encode((project/name).read_bytes()).decode('ascii') for name in paths}
print('import base64, json, os, pathlib, subprocess, sys, tempfile')
print('files='+repr(files))
print('candidates='+repr(candidates))
print('''
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-delivery-preflight-',dir='/dev/shm') as tmp:
    root=pathlib.Path(tmp)
    for name,data in files.items(): (root/name).write_bytes(base64.b64decode(data))
    sys.path.insert(0,str(root))
    import configure_fast_route as helper
    home=pathlib.Path.home().resolve()
    exe,env=helper.mapped_venv(home)
    probe=root/'probe_screenshot_delivery.py'
    env.update(HOME=str(home), HERMES_DISABLE_LAZY_INSTALLS='1')
    browser=subprocess.run([str(exe),str(probe),'chromium'],env=env,capture_output=True,timeout=30)
    try:
        binary=browser.stdout.decode('utf-8').strip()
        if browser.returncode or not pathlib.Path(binary).is_absolute() or not pathlib.Path(binary).is_file() or not os.access(binary,os.X_OK):
            raise ValueError('No browser')
    except (OSError,ValueError,UnicodeError):
        print('delivery_preflight=browser',flush=True)
        raise SystemExit(1) from None
    source=home/'sylvie/hermes-agent'
    overlay=root/'overlay'
    overlay.mkdir()
    for child in source.iterdir():
        if child.name in ('gateway','tools','__pycache__'): continue
        (overlay/child.name).symlink_to(child, target_is_directory=child.is_dir())
    for package in ('gateway','tools'):
        dst=overlay/package
        dst.mkdir()
        for child in (source/package).iterdir():
            name=package+'/'+child.name
            if child.name=='__pycache__' or name in candidates: continue
            (dst/child.name).symlink_to(child,target_is_directory=child.is_dir())
    for name,data in candidates.items(): (overlay/name).write_bytes(base64.b64decode(data))
    isolated=root/'home'
    isolated.mkdir(mode=0o700)
    (isolated/'config.yaml').write_text(json.dumps({'browser':{'executable_path':binary}}))
    (isolated/'config.yaml').chmod(0o600)
    env.update(PYTHONPATH=str(overlay),HOME=str(isolated),HERMES_HOME=str(isolated),
               XDG_CONFIG_HOME=str(isolated),XDG_CACHE_HOME=str(isolated),TMPDIR=str(isolated),
               PYTHONDONTWRITEBYTECODE='1',HERMES_DISABLE_LAZY_INSTALLS='1')
    for key in ('BU_CDP_URL','BU_CDP_WS','BROWSER_CDP_URL','BU_AUTOSPAWN'):
        env.pop(key,None)
    result=subprocess.run([str(exe),str(probe),'test'],cwd=str(isolated),env=env,capture_output=True,timeout=110)
    try:
        output=result.stdout.decode('ascii').strip()
        allowed={'delivery_preflight='+v for v in ('pass','startup','import','schema','capture','image','collector','runner','privacy')}
        if output not in allowed: output='delivery_preflight=unexpected'
    except UnicodeError:
        output='delivery_preflight=unexpected'
    print(output,flush=True)
    raise SystemExit(0 if result.returncode==0 and output=='delivery_preflight=pass' else 1)
''')
