#!/usr/bin/env python3
"""Emit a private, isolated synthetic browser screenshot probe."""
import base64
from pathlib import Path

root=Path(__file__).resolve().parent
names=('probe_browser_candidate.py','configure_fast_route.py','render_fast_route.py','transaction_files.py','probe_model_stream.py')
payload={name:base64.b64encode((root/name).read_bytes()).decode('ascii') for name in names}
payload['candidate_screenshot.py']=base64.b64encode((root.parents[1]/'hermes-agent/tools/browser_use_shot.py').read_bytes()).decode('ascii')
print('import base64, json, os, pathlib, subprocess, sys, tempfile')
print('payload = '+repr(payload))
print('''
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='hermes-browser-probe-',dir='/dev/shm') as name:
    root=pathlib.Path(name)
    for filename,data in payload.items(): (root/filename).write_bytes(base64.b64decode(data))
    sys.path.insert(0,name)
    import configure_fast_route as helper
    home=pathlib.Path.home().resolve()
    executable,env=helper.mapped_venv(home)
    env.update(HOME=str(home),HERMES_DISABLE_LAZY_INSTALLS='1')
    probe=root/'probe_browser_candidate.py'
    resolved=subprocess.run([str(executable),str(probe),'chromium'],env=env,capture_output=True,timeout=30)
    try:
        browser=resolved.stdout.decode('utf-8').strip()
        path=pathlib.Path(browser)
        if resolved.returncode or not path.is_absolute() or '\\n' in browser or not path.is_file() or not os.access(path,os.X_OK):
            raise ValueError('Missing executable')
    except (OSError,ValueError,UnicodeError):
        print('shot_probe=failed',flush=True)
        raise SystemExit(1) from None
    with tempfile.TemporaryDirectory(prefix='home-',dir=name) as isolated:
        isolated_path=pathlib.Path(isolated)
        config=json.dumps({'browser':{'executable_path':browser}},separators=(',',':')).encode()
        (isolated_path/'config.yaml').write_bytes(config)
        (isolated_path/'config.yaml').chmod(0o600)
        env.update(HOME=isolated,HERMES_HOME=isolated,XDG_CONFIG_HOME=isolated,XDG_CACHE_HOME=isolated,TMPDIR=isolated)
        for key in ('BU_CDP_URL','BU_CDP_WS','BROWSER_CDP_URL','BU_AUTOSPAWN'):
            env.pop(key,None)
        cmd=[str(executable),str(probe),'test']
        if os.environ.get('HERMES_BROWSER_PROBE_INSTALLED') != '1': cmd.append(str(root/'candidate_screenshot.py'))
        result=subprocess.run(cmd,env=env,cwd=isolated,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=110)
        sys.stdout.buffer.write(result.stdout)
        raise SystemExit(result.returncode)
''')
