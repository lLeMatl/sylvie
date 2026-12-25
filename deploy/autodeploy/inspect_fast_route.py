#!/usr/bin/env python3
"""Inspect installed route, services and last turn timing without message text."""
import os
from datetime import datetime
from pathlib import Path
import re
import sqlite3
import subprocess
import time
import yaml

home = Path.home()
try:
    runtime = '/run/user/' + str(os.getuid())
    env = dict(os.environ, XDG_RUNTIME_DIR=runtime, DBUS_SESSION_BUS_ADDRESS='unix:path=' + runtime + '/bus')
    for label, service in (('gateway', 'hermes-gateway.service'), ('bridge', 'hermes-model-compression.service')):
        active = subprocess.run(['systemctl','--user','is-active','--quiet',service], env=env, capture_output=True, timeout=15).returncode == 0
        print('fast_' + label + '=' + ('active' if active else 'inactive'))
    config = yaml.safe_load((home/'.hermes/config.yaml').read_text())
    model = config.get('model') or {}
    token = (home/'.config/hermes-model-relay/client-secret').read_text()
    configured = (model.get('provider') == 'custom' and (model.get('default') or model.get('model') or model.get('name')) == 'kitani/qwen-27b'
                  and (model.get('base_url') or model.get('api_base') or '').rstrip('/') == 'http://127.0.0.1:18517/v1'
                  and re.fullmatch(r'[a-f0-9]{64}',token) and model.get('api_key') == token)
    print('fast_primary=' + ('configured' if configured else 'other'))
    chain = config.get('fallback_providers')
    correct = (isinstance(chain,list) and len(chain) == 1 and isinstance(chain[0],dict) and chain[0].get('provider') == 'custom'
               and chain[0].get('model') == 'puta' and chain[0].get('base_url','').rstrip('/') == 'https://ahura.site/v1'
               and isinstance(chain[0].get('key_env'),str) and re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*',chain[0]['key_env']))
    print('fast_fallback=' + ('configured' if correct else 'other'))
    dbpath = (home/'.hermes/state.db').resolve()
    db = sqlite3.connect(dbpath.as_uri()+'?mode=ro', uri=True, timeout=3)
    try:
        db.execute('PRAGMA query_only=ON')
        row = db.execute("SELECT m.session_id,m.timestamp FROM messages m JOIN sessions s ON s.id=m.session_id WHERE lower(s.source) LIKE '%telegram%' AND m.role='user' ORDER BY m.timestamp DESC,m.id DESC LIMIT 1").fetchone()
        if row:
            sid, stamp = row
            print('fast_last_user_age_seconds=' + str(max(0,min(604800,round(time.time()-stamp)))))
            reply = db.execute("SELECT timestamp FROM messages WHERE session_id=? AND role='assistant' AND timestamp>=? AND length(coalesce(content,''))>0 AND (tool_calls IS NULL OR trim(tool_calls) IN ('','[]','null')) ORDER BY timestamp DESC,id DESC LIMIT 1", (sid,stamp)).fetchone()
            print('fast_last_reply=' + ('yes' if reply else 'no'))
            if reply:
                print('fast_last_reply_seconds=' + str(max(0,min(604800,round(reply[0]-stamp)))))
        else:
            print('fast_last_user=missing')
    finally:
        db.close()
    try:
        path = home/'.hermes/logs/agent.log'
        with path.open('rb') as log:
            log.seek(0, 2)
            log.seek(max(0, log.tell() - 2_000_000))
            lines = log.read().decode('utf-8', 'replace').splitlines()
        calls = [line for line in lines if re.search(r'\bAPI call #\d+:.*?\bmodel=', line, re.I)]
        if calls:
            line = calls[-1]
            match = re.search(r'\bmodel=([^\s]+)', line)
            value = match.group(1).lower() if match else ''
            kind = 'kitani27' if value == 'kitani/qwen-27b' else 'ahura' if value == 'puta' else 'other'
            print('fast_latest_api_model=' + kind)
            try:
                date = datetime.strptime(line[:19], '%Y-%m-%d %H:%M:%S')
                print('fast_latest_api_age_seconds=' + str(max(0, min(604800, round((datetime.now()-date).total_seconds())))))
            except ValueError:
                print('fast_latest_api_age=unknown')
        else:
            print('fast_latest_api_model=missing')
    except OSError:
        print('fast_latest_api_model=unknown')
    journal = subprocess.run(['journalctl','--user','--unit','hermes-gateway.service','--since=-1 hour','--lines=3000','--no-pager','--output=cat','--quiet'], env=env, capture_output=True, text=True, timeout=25)
    if journal.returncode == 0:
        count = sum(bool(re.search(r'agent turn (?:failed|ended partially)', line, re.I)) for line in journal.stdout.splitlines())
        print('fast_recent_turn_errors=' + str(count))
    else:
        print('fast_recent_turn_errors=unknown')
    print('fast_inspection=complete')
except (OSError, ValueError, TypeError, AttributeError, sqlite3.Error, subprocess.SubprocessError, yaml.YAMLError):
    print('fast_inspection=failed')
    raise SystemExit(1) from None
