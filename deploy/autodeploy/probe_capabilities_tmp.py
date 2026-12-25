#!/usr/bin/env python3
"""Read the gateway-mapped runtime's selection, without executing tools or skills."""
from pathlib import Path
import hashlib

try:
    from hermes_cli.config import load_config_readonly
    from tools.toolsets import _get_platform_tools, _select_tool_names
    from tools.skills_tool import find_all_skills
    config=load_config_readonly()
    selected=_get_platform_tools(config,'telegram')
    tools=_select_tool_names(sorted(selected),None,True)
    known=('web_search','web_extract','terminal','process_manage','read_file','write_file','patch',
           'search_files','vision_analyze','image_generate','video_analyze','video_generate',
           'browser_exec','browser_cdp','browser_dialog','skills_list','skill_view','skill_manage',
           'text_to_speech','todo_list','memory','session_search','clarify','execute_code',
           'delegate_task','cronjob_manage','computer_use','manage_connections')
    print('cap_toolsets_count='+str(len(selected)))
    print('cap_selected_tool_count='+str(len(tools)))
    for name in known:
        print('cap_tool_'+name+'='+('selected' if name in tools else 'not_selected'))
    full=find_all_skills(skip_disabled=True)
    active=find_all_skills()
    print('cap_skill_visible_installed='+str(len(full)))
    print('cap_skill_visible_enabled='+str(len(active)))
    print('cap_skill_visible_revoked='+str(sum(bool(item.get('revoked')) for item in full)))
    home=Path.home(); local=home/'.hermes/skills'; bundled=home/'sylvie/hermes-agent/skills'
    bundled_files={p.relative_to(bundled):p for p in bundled.rglob('SKILL.md') if p.is_file()}
    local_files={p.relative_to(local):p for p in local.rglob('SKILL.md') if p.is_file()}
    matched=changed=0
    for rel in bundled_files.keys() & local_files.keys():
        if hashlib.sha256(bundled_files[rel].read_bytes()).digest()==hashlib.sha256(local_files[rel].read_bytes()).digest(): matched+=1
        else: changed+=1
    print('cap_skill_bundled_matching='+str(matched))
    print('cap_skill_bundled_modified='+str(changed))
    print('cap_skill_bundled_missing='+str(len(bundled_files.keys()-local_files.keys())))
    print('cap_skill_local_extra='+str(len(local_files.keys()-bundled_files.keys())))
    print('cap_complete=yes')
except Exception:
    print('cap_complete=no')
    raise SystemExit(1) from None
