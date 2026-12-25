#!/usr/bin/env python3
"""Read-only aggregate inventory. Never prints user data, names, secrets or paths."""
import ast
import os
from pathlib import Path
import subprocess
import yaml


def names(value):
    if isinstance(value,str):
        try:
            v=ast.literal_eval(value) if value.lstrip().startswith('[') else [value]
        except (ValueError,SyntaxError): return []
        value=v
    return [str(x) for x in value] if isinstance(value,(list,tuple,set)) else []

try:
    home=Path.home()
    cfg=yaml.safe_load((home/'.hermes/config.yaml').read_bytes()) or {}
    if not isinstance(cfg,dict): raise ValueError('config')
    agent=cfg.get('agent') or {}; skills=cfg.get('skills') or {}; approvals=cfg.get('approvals') or {}
    if not all(isinstance(v,dict) for v in (agent,skills,approvals)): raise ValueError('sections')
    ptools=cfg.get('platform_toolsets') or {}
    pt=ptools.get('telegram') if isinstance(ptools,dict) else None
    configured=names(pt)
    disabled=names(agent.get('disabled_toolsets'))
    globals_disabled=names(skills.get('disabled'))
    byplatform=skills.get('platform_disabled') or {}
    platform_disabled=names(byplatform.get('telegram')) if isinstance(byplatform,dict) else []
    for section in ('platform_toolsets','approvals','skills'):
        value=cfg.get(section)
        state='absent' if section not in cfg else 'mapping' if isinstance(value,dict) else 'other'
        print('inventory_section_'+section+'='+state)
    print('inventory_telegram_toolset_config='+('explicit' if pt is not None else 'default'))
    print('inventory_telegram_toolset_count='+str(len(configured)))
    print('inventory_disabled_toolsets_count='+str(len(disabled)))
    print('inventory_skill_disabled_global='+str(len(globals_disabled)))
    print('inventory_skill_disabled_telegram='+str(len(platform_disabled)))
    for n in ('web','browser','terminal','file','code_execution','vision','video','image_gen','video_gen','x_search','tts','stt','skills','todo','kanban','memory','session_search','connections','clarify','delegation','cronjob','computer_use'):
        print('inventory_config_'+n+'='+('disabled' if n in disabled else 'selected' if n in configured else 'default'))
    for n in ('mode','cron_mode','single_query_mode','unattended_mode'):
        v=str(approvals.get(n) or 'unset').lower()
        if v not in ('unset','manual','smart','off','deny','approve'): v='other'
        print('inventory_approval_'+n+'='+v)
    rules=approvals.get('tools') or {}
    print('inventory_approval_tool_rules='+str(len(rules) if isinstance(rules,dict) else 0))
    for label,root in [('local',home/'.hermes/skills'),('bundled',home/'sylvie/hermes-agent/skills')]:
        count=sum(1 for path in root.rglob('SKILL.md') if path.is_file() and not any(x in path.parts for x in ('.git','node_modules','.venv','.archive','.hub')))
        print('inventory_skill_files_'+label+'='+str(min(count,99999)))
    runtime='/run/user/'+str(os.getuid())
    env=dict(os.environ,XDG_RUNTIME_DIR=runtime,DBUS_SESSION_BUS_ADDRESS='unix:path='+runtime+'/bus')
    pid=subprocess.run(['systemctl','--user','show','hermes-gateway.service','-p','MainPID','--value'],env=env,capture_output=True,check=True,timeout=10).stdout.decode('ascii').strip()
    if not pid.isdigit() or pid=='0': raise ValueError('pid')
    proc=Path('/proc')/pid
    environ={entry.split(b'=',1)[0]:entry.split(b'=',1)[1] for entry in proc.joinpath('environ').read_bytes().split(b'\0') if b'=' in entry}
    yolo=environ.get(b'HERMES_YOLO_MODE',b'').strip().lower() in (b'1',b'true',b'yes',b'on') or b'--yolo' in proc.joinpath('cmdline').read_bytes().split(b'\0')
    print('inventory_process_yolo='+('yes' if yolo else 'no'))
    print('inventory_gateway=active')
    print('inventory_complete=yes')
except (OSError,ValueError,TypeError,subprocess.SubprocessError,yaml.YAMLError):
    print('inventory_complete=no')
    raise SystemExit(1) from None
