#!/usr/bin/env python3
"""Inspect the latest Telegram turn's route and errors without emitting data."""
from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import time

home=Path.home()
def category(value):
    value=str(value or '').lower()
    if value == 'kitani/qwen-27b': return 'kitani27'
    if value == 'puta': return 'ahura'
    return 'other' if value else 'none'
try:
    dbpath=(home/'.hermes/state.db').resolve()
    db=sqlite3.connect(dbpath.as_uri()+'?mode=ro',uri=True,timeout=3)
    try:
        db.execute('PRAGMA query_only=ON')
        row=db.execute("SELECT m.session_id,m.timestamp,s.model FROM messages m JOIN sessions s ON s.id=m.session_id WHERE lower(s.source) LIKE '%telegram%' AND m.role='user' ORDER BY m.timestamp DESC,m.id DESC LIMIT 1").fetchone()
        if not row: raise ValueError('No user turn')
        sid,stamp,stored=row
        print('turn_user_age_seconds='+str(max(0,min(604800,round(time.time()-stamp)))))
        print('turn_session_model='+category(stored))
        usage=db.execute("SELECT model,last_seen,api_call_count FROM session_model_usage WHERE session_id=? AND last_seen>=? ORDER BY last_seen DESC LIMIT 10",(sid,stamp-5)).fetchall()
        flags={category(item[0]) for item in usage}
        for kind in ('kitani27','ahura','other'):
            print('turn_usage_'+kind+'='+('yes' if kind in flags else 'no'))
        rows=db.execute("SELECT entry_json FROM gateway_routing WHERE json_valid(entry_json) AND json_extract(entry_json,'$.session_id')=? LIMIT 10",(sid,)).fetchall()
        overrides=[]
        for (value,) in rows:
            obj=json.loads(value)
            v=obj.get('model_override') if isinstance(obj,dict) else None
            if isinstance(v,dict) and v: overrides.append(category(v.get('model')))
        print('turn_persisted_override='+ ('multiple' if len(overrides)>1 else overrides[0] if overrides else 'none'))
    finally: db.close()
    runtime='/run/user/'+str(os.getuid())
    env=dict(os.environ, XDG_RUNTIME_DIR=runtime, DBUS_SESSION_BUS_ADDRESS='unix:path='+runtime+'/bus')
    log=subprocess.run(['journalctl','--user','--unit','hermes-gateway.service','--since=-20 minutes','--lines=5000','--no-pager','--output=cat','--quiet'],env=env,capture_output=True,text=True,timeout=30)
    if log.returncode: raise ValueError('Journal')
    patterns={'fallback_activated':r'fallback activated:', 'model_429':r'(?:provider|model|completion|api).*(?:\b429\b|rate.limit)',
              'model_503':r'(?:provider|model|completion|api).*(?:\b503\b|service.unavailable)',
              'transport_error':r'(?:provider|model|completion|api).*(?:connection.error|connecterror|timed?\s*out|timeout)',
              'model_error':r'(?:provider|model|completion|api).*(?:error|failed|exception)'}
    for key,pattern in patterns.items():
        print('turn_log_'+key+'='+str(sum(bool(re.search(pattern,line,re.I)) for line in log.stdout.splitlines())))
    try:
        with (home/'.hermes/logs/agent.log').open('rb') as f:
            f.seek(0,2); f.seek(max(0,f.tell()-2_000_000)); lines=f.read().decode('utf-8','replace').splitlines()
        counts={'kitani27':0,'ahura':0,'other':0}
        for line in lines:
            try: moment=datetime.strptime(line[:19],'%Y-%m-%d %H:%M:%S').timestamp()
            except ValueError: continue
            if moment < stamp-5 or moment > time.time()+300: continue
            match=re.search(r'\bAPI call #\d+:.*?\bmodel=([^\s]+)',line,re.I)
            if match: counts[category(match.group(1))]+=1
        for key,value in counts.items(): print('turn_window_'+key+'='+str(value))
    except OSError: print('turn_window=unavailable')
    print('turn_inspection=complete')
except (OSError,ValueError,TypeError,KeyError,sqlite3.Error,subprocess.SubprocessError,json.JSONDecodeError):
    print('turn_inspection=failed')
    raise SystemExit(1) from None
