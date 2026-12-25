#!/usr/bin/env python3
"""Read-only categorization of the previously observed 470-second browser turn.

Never print messages, identifiers, paths, URLs, request bodies, or journal text.
Journal counts are shared across sessions and are not evidence of attribution.
"""
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess

try:
    db=sqlite3.connect((Path.home()/'.hermes/state.db').resolve().as_uri()+'?mode=ro',uri=True,timeout=3)
    db.execute('PRAGMA query_only=ON')
    users=db.execute("SELECT m.session_id,m.timestamp,m.id FROM messages m JOIN sessions s ON s.id=m.session_id WHERE lower(s.source) LIKE '%telegram%' AND m.role='user' ORDER BY m.timestamp DESC,m.id DESC LIMIT 80").fetchall()
    selected=None
    for sid,stamp,mid in users:
        next_user=db.execute("SELECT timestamp FROM messages WHERE session_id=? AND role='user' AND (timestamp>? OR (timestamp=? AND id>?)) ORDER BY timestamp,id LIMIT 1",(sid,stamp,stamp,mid)).fetchone()
        end=next_user[0] if next_user else stamp+3600
        rows=db.execute("SELECT role,tool_name,tool_calls,content,timestamp FROM messages WHERE session_id=? AND timestamp>=? AND timestamp<? AND id<>? ORDER BY timestamp,id LIMIT 100",(sid,stamp,end,mid)).fetchall()
        browser=[r for r in rows if r[0]=='tool' and r[1]=='browser_exec']
        final=[r for r in rows if r[0]=='assistant' and not r[2]]
        if len(browser)==2 and final and 460<=max(r[4] for r in final)-stamp<=480 and any('screenshot_path' in str(r[3] or '') for r in browser):
            selected=(sid,stamp,rows,max(r[4] for r in final))
            break
    if not selected: raise ValueError('target turn not found')
    sid,stamp,rows,end=selected
    print('timing_turn_found=yes')
    print('timing_duration_seconds='+str(round(end-stamp)))
    n=0
    for role,name,calls,content,ts in rows:
        if ts>end or n>=30: continue
        if role=='assistant': kind='assistant_calls' if calls else 'assistant_reply'
        elif role=='tool': kind='tool_browser' if name=='browser_exec' else 'tool_other'
        else: continue
        n+=1
        offset=max(0,round(ts-stamp))
        print(f'timing_event_{n}={kind}:{offset}')
    db.close()
    runtime='/run/user/'+str(os.getuid())
    env=dict(os.environ,XDG_RUNTIME_DIR=runtime,DBUS_SESSION_BUS_ADDRESS='unix:path='+runtime+'/bus')
    cp=subprocess.run(['journalctl','--user','--unit','hermes-gateway.service','--since=@'+str(int(stamp)), '--until=@'+str(int(end)+1), '--no-pager','--output=json','--quiet'],env=env,capture_output=True,text=True,timeout=25,check=True)
    # Categories can overlap; journal is shared across sessions. Never print a raw line.
    patterns={'stale':r'Stream stale for', 'superseded':r'superseded', 'retry':r'retry|reconnecting',
              'fallback':r'fallback|falling back|using puta', 'rate429':r'\b429\b|rate.limit',
              'timeout':r'timed?\s*out|timeout', 'kitani':r'kitani/qwen-27b', 'ahura':r'\bputa\b'}
    counts={k:[0]*8 for k in patterns}
    tagged=0
    for line in cp.stdout.splitlines():
        try:
            obj=json.loads(line); text=str(obj.get('MESSAGE','')); ts=int(obj['__REALTIME_TIMESTAMP'])/1e6
        except (ValueError,KeyError,TypeError): continue
        idx=min(7,max(0,int((ts-stamp)//60)))
        for name,pat in patterns.items():
            if re.search(pat,text,re.I): counts[name][idx]+=1
        if sid and sid in text: tagged+=1
    for name,items in counts.items(): print('timing_journal_'+name+'='+':'.join(map(str,items)))
    print('timing_journal_session_tagged='+str(tagged))
    print('timing_inspection=complete')
except (OSError,ValueError,sqlite3.Error,subprocess.SubprocessError):
    print('timing_inspection=failed')
    raise SystemExit(1) from None
