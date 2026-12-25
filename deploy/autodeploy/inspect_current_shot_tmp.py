#!/usr/bin/env python3
"""Read-only categories for the user's named screenshot; never print content or IDs."""
import hashlib
import ast
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import subprocess
import time

try:
    home=Path.home().resolve()
    target=home/'.config/browser-harness/tmp/p-7944f2aec449/shot.png'
    dbpath=home/'.hermes/state.db'
    db=sqlite3.connect(dbpath.resolve().as_uri()+'?mode=ro',uri=True,timeout=3)
    db.execute('PRAGMA query_only=ON')
    rows=db.execute("SELECT m.session_id,m.timestamp,m.content FROM messages m JOIN sessions s ON s.id=m.session_id WHERE m.role='tool' AND m.tool_name='browser_exec' AND lower(s.source) LIKE '%telegram%' ORDER BY m.timestamp DESC,m.id DESC LIMIT 150").fetchall()
    matches=[(sid,ts) for sid,ts,content in rows if str(target) in str(content or '')]
    found=bool(matches)
    stamp=matches[0][1] if found else 0
    print('shot_history_match='+('yes' if found else 'no'))
    exact=False
    if found:
        for row in rows:
            if str(target) not in str(row[2] or ''): continue
            try:
                payload=json.loads(row[2])
                exact=isinstance(payload,dict) and payload.get('success') is True and payload.get('screenshot_path')==str(target)
            except (TypeError,ValueError):
                try:
                    payload=ast.literal_eval(str(row[2])[:500000])
                    exact=isinstance(payload,dict) and payload.get('success') is True and payload.get('screenshot_path')==str(target)
                except (TypeError,ValueError,SyntaxError,RecursionError,MemoryError): pass
            break
    print('shot_result_exact='+('yes' if exact else 'no'))
    raw=str(next((r[2] or '' for r in rows if str(target) in str(r[2] or '')), ''))
    print('shot_json_success='+('yes' if re.search(r"[\"']success[\"']\s*:\s*(?:true|True)",raw) else 'no'))
    print('shot_json_pathkey='+('yes' if re.search(r"[\"']screenshot_path[\"']\s*:",raw) else 'no'))
    print('shot_pathkey_exact='+('yes' if re.search(r"[\"']screenshot_path[\"']\s*:\s*[\"']"+re.escape(str(target))+r"[\"']",raw) else 'no'))
    print('shot_json_list='+('yes' if raw.lstrip().startswith('[') else 'no'))
    print('shot_json_dict='+('yes' if raw.lstrip().startswith('{') else 'no'))
    print('shot_latest_browser_match='+('yes' if found and rows and str(target) in str(rows[0][2] or '') else 'no'))
    if found:
        sid=matches[0][0]
        later=db.execute("SELECT count(*) FROM messages WHERE session_id=? AND role='user' AND timestamp>?",(sid,stamp)).fetchone()[0]
        print('shot_later_user='+('yes' if later else 'no'))
    else:
        print('shot_later_user=unknown')
    route='unknown'
    if found:
        try:
            entries=json.loads((home/'.hermes/sessions/sessions.json').read_text())
            candidates=[v for v in entries.values() if isinstance(v,dict) and v.get('session_id') == sid]
            envtext=(home/'.hermes/.env').read_text()
            def value(key):
                rows=re.findall(r'^\s*(?:export\s+)?'+key+r'\s*=\s*(.*?)\s*$',envtext,re.M)
                return [r.strip().strip('\"\'') for r in rows]
            allowed=value('TELEGRAM_ALLOWED_USERS'); channel=value('TELEGRAM_HOME_CHANNEL')
            ids=[p.strip() for p in allowed[0].split(',') if p.strip()] if len(allowed)==1 else []
            selected=channel[0] if len(channel)==1 and channel[0] in ids else ids[0] if not channel and len(set(ids))==1 else ''
            origins=[v.get('origin') for v in candidates if isinstance(v.get('origin'),dict)]
            if len(origins)==1 and re.fullmatch(r'[1-9][0-9]{0,19}',selected):
                o=origins[0]
                route='yes' if str(o.get('chat_id') or '')==selected and str(o.get('chat_type') or '')=='dm' and not o.get('thread_id') else 'no'
        except (OSError,ValueError,TypeError): pass
    print('shot_private_route_match='+route)
    db.close()
    exists=target.is_file() and not target.is_symlink()
    print('shot_exists='+('yes' if exists else 'no'))
    if exists:
        st=target.stat()
        good=stat.S_ISREG(st.st_mode) and st.st_uid==os.getuid() and 0<st.st_size<=10_000_000
        with target.open('rb') as image: header=image.read(12)
        print('shot_header='+('png' if header.startswith(b'\x89PNG\r\n\x1a\n') else 'other'))
        print('shot_file_safe='+('yes' if good else 'no'))
        print('shot_mtime_matches_turn='+('yes' if found and -120<=stamp-st.st_mtime<=120 else 'no'))
        print('shot_recent='+('yes' if time.time()-st.st_mtime<3600 else 'no'))
        with target.open('rb') as stream: digest=hashlib.sha256(stream.read(10_000_001)).hexdigest()
        marker=home/'.config/hermes-telegram-relay'/('manual-screenshot-'+digest)
        print('shot_send_fence='+('present' if marker.is_file() and not marker.is_symlink() else 'absent'))
        private=True
        for path in (home/'.hermes/.env',home/'.hermes/sessions/sessions.json',home/'.config/hermes-telegram-relay/relay-secret'):
            info=path.lstat()
            private &= stat.S_ISREG(info.st_mode) and info.st_uid==os.getuid() and not info.st_mode&0o077 and info.st_nlink==1
        print('shot_private_files='+('yes' if private else 'no'))
    else:
        for name in ('shot_file_safe','shot_mtime_matches_turn','shot_recent'): print(name+'=no')
        print('shot_header=none')
        print('shot_send_fence=unknown')
        print('shot_private_files=unknown')
    project=home/'sylvie/hermes-agent'
    paths=('gateway/run_media_append.py','gateway/run_turn_runner.py','tools/browser_use_cli.py')
    clean=True
    for path in paths:
        cp=subprocess.run(['git','-C',str(project),'show','439ff8b46ae8004254e2ff7e:hermes-agent/'+path],capture_output=True,check=True,timeout=15)
        clean &= (project/path).read_bytes()==cp.stdout
    print('shot_deploy_preimage='+('base' if clean else 'changed'))
    print('shot_inspection=complete')
except Exception:
    print('shot_inspection=failed')
    raise SystemExit(1) from None
