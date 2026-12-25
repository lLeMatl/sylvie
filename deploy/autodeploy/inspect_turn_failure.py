#!/usr/bin/env python3
"""Categorize the latest Telegram turn's journal without printing journal data."""
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import time

try:
    home=Path.home()
    db=sqlite3.connect((home/'.hermes/state.db').resolve().as_uri()+'?mode=ro',uri=True,timeout=3)
    try:
        db.execute('PRAGMA query_only=ON')
        row=db.execute("SELECT m.timestamp FROM messages m JOIN sessions s ON s.id=m.session_id WHERE lower(s.source) LIKE '%telegram%' AND m.role='user' ORDER BY m.timestamp DESC,m.id DESC LIMIT 1").fetchone()
        if not row: raise ValueError('No turn')
        stamp=float(row[0])
    finally: db.close()
    uid=os.getuid(); runtime='/run/user/'+str(uid)
    env=dict(os.environ,XDG_RUNTIME_DIR=runtime,DBUS_SESSION_BUS_ADDRESS='unix:path='+runtime+'/bus')
    command=['journalctl','--user','--unit','hermes-gateway.service','--since=@'+str(max(0,int(stamp)-10)),'--lines=10000','--no-pager','--output=json','--quiet']
    result=subprocess.run(command,env=env,capture_output=True,text=True,timeout=30)
    if result.returncode: raise ValueError('Journal unavailable')
    patterns={
        'limit':r'compressed relay request exceeds network limit',
        'activated':r'fallback activated',
        'fallback':r'fallback.{0,60}(?:activated|switch|provider|model)',
        'status503':r'\b503\b|service.unavailable',
        'status429':r'\b429\b|rate.limit',
        'status400':r'\b400\b|bad.request',
        'connection':r'connection.error|connecterror|connection.refused',
        'timeout':r'timed?\s*out|timeout',
        'kitani':r'kitani/qwen-27b',
        'ahura':r'\bputa\b|ahura\.site',
        'failed':r'error|failed|exception',
    }
    events=[]
    counts={key:0 for key in patterns}
    for raw in result.stdout.splitlines():
        obj=json.loads(raw); msg=obj.get('MESSAGE','')
        if not isinstance(msg,str) or not re.search(r'model|provider|fallback|completion|api|relay',msg,re.I): continue
        matched=[key for key,pattern in patterns.items() if re.search(pattern,msg,re.I)]
        if not matched: continue
        for key in matched: counts[key]+=1
        at=float(obj.get('__REALTIME_TIMESTAMP','0'))/1_000_000
        if at>=stamp-10:
            events.append((min(99999,max(0,round(at-stamp+10))),matched))
    for key,value in counts.items(): print('cause_'+key+'='+str(value))
    for n,(age,labels) in enumerate(events[-20:]):
        print('cause_event_'+str(n)+'='+str(age)+'_'+'_'.join(labels))
    print('cause_inspection=complete')
except (OSError,ValueError,TypeError,KeyError,sqlite3.Error,subprocess.SubprocessError,json.JSONDecodeError):
    print('cause_inspection=failed')
    raise SystemExit(1) from None
