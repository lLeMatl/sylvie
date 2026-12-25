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
import yaml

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
    other=[(str(name or '').lower(),str(content or '')) for role,name,calls,content,ts in rows if role=='tool' and name!='browser_exec' and ts<=end]
    if len(other)==1:
        name,content=other[0]
        typ='send' if 'send' in name or 'message' in name else 'vision' if 'vision' in name or 'image' in name else 'terminal' if 'terminal' in name or 'shell' in name else 'other'
        print('timing_other_type='+typ)
        print('timing_other_error='+('yes' if re.search(r'\berror\b|exception|failed|timeout',content,re.I) else 'no'))
        vision_patterns={'http429':r'\b429\b|rate.limit', 'http4xx':r'\b4[0-9][0-9]\b', 'http5xx':r'\b5[0-9][0-9]\b',
            'unsupported':r'not support|does not support|not.*vision|vision.*not.*support|multimodal',
            'timeout':r'timed?\s*out|timeout', 'missing_file':r'not found|no such file|does not exist|source.unavailable',
            'auth':r'auth|api.?key|credential|unauthorized', 'config':r'not configured|no.*provider|configuration|no.*client',
            'too_large':r'too large|size limit|payload', 'network':r'connect|network|unreachable',
            'analysis_failure':r'error analyzing image|could not be analyzed', 'success_false':r"success.{0,3}:\s*(?:false|False)",
            'source_failed':r"source_unavailable.{0,3}:\s*(?:true|True)"}
        for key,pat in vision_patterns.items(): print('timing_vision_'+key+'='+('yes' if re.search(pat,content,re.I) else 'no'))
        print('timing_vision_http422_explicit='+('yes' if re.search(r'(?:HTTP|status|code|error code)[^0-9]{0,20}422\b',content,re.I) else 'no'))
        print('timing_vision_provider_request_failed='+('yes' if re.search(r'provider request failed',content,re.I) else 'no'))
        print('timing_vision_kitani_named='+('yes' if 'kitani/qwen-27b' in content.lower() else 'no'))
        print('timing_vision_puta_named='+('yes' if re.search(r'\bputa\b',content,re.I) else 'no'))
        for code in (400,401,402,403,404,408,413,422,429):
            print(f'timing_vision_status_{code}='+('yes' if re.search(r'\b'+str(code)+r'\b',content) else 'no'))
        for key,pat in {'no_provider':r'no.{0,40}provider', 'not_configured':r'not configured',
                        'no_client':r'no.{0,40}client', 'invalid_model':r'model.{0,60}(not found|unknown|invalid)',
                        'model_not_vision':r'not.{0,30}vision|vision.{0,30}not.{0,30}model',
                        'source_denied':r'denied|not allowed|blocked|forbidden',
                        'image_rejected':r'image.{0,40}(invalid|rejected|unsupported)',
                        'provider_not_found':r'provider.{0,80}not found|unknown.{0,30}provider'}.items():
            print('timing_vision_detail_'+key+'='+('yes' if re.search(pat,content,re.I) else 'no'))
        shot_matches=[re.search(r'''[\"']screenshot_path[\"']\s*:\s*[\"']([^\"'\r\n]{1,4096})[\"']''',str(r[3] or '')) for r in browser]
        paths=[m.group(1) for m in shot_matches if m]
        calls_blob=' '.join(str(r[2] or '') for r in rows if r[0]=='assistant' and r[2])
        print('timing_vision_uses_screenshot_path='+('yes' if any(p in calls_blob for p in paths) else 'no'))
    db.close()
    config=yaml.safe_load((Path.home()/'.hermes/config.yaml').read_bytes()) or {}
    aux=config.get('auxiliary',{}) or {}
    vision=aux.get('vision',{}) if isinstance(aux,dict) else {}
    vision=vision if isinstance(vision,dict) else {}
    provider=str(vision.get('provider') or 'unset').lower()
    if provider not in ('unset','auto','custom','openrouter','nous','deepinfra','anthropic','openai','openai-codex'): provider='other'
    model=str(vision.get('model') or 'unset').lower()
    if model not in ('unset','kitani/qwen-27b','puta'): model='other'
    print('timing_vision_config_provider='+provider)
    print('timing_vision_config_model='+({'kitani/qwen-27b':'kitani'}.get(model,model)))
    runtime='/run/user/'+str(os.getuid())
    env=dict(os.environ,XDG_RUNTIME_DIR=runtime,DBUS_SESSION_BUS_ADDRESS='unix:path='+runtime+'/bus')
    cp=subprocess.run(['journalctl','--user','--unit','hermes-gateway.service','--since=@'+str(int(stamp)), '--until=@'+str(int(end)+1), '--no-pager','--output=json','--quiet'],env=env,capture_output=True,text=True,timeout=25,check=True)
    # Categories can overlap; journal is shared across sessions. Never print a raw line.
    patterns={'stale':r'Stream stale for', 'superseded':r'superseded', 'retry':r'retry|reconnecting',
              'fallback':r'fallback|falling back|using puta', 'rate429':r'\b429\b|rate.limit',
              'timeout':r'timed?\s*out|timeout', 'kitani':r'kitani/qwen-27b', 'ahura':r'\bputa\b'}
    counts={k:[0]*8 for k in patterns}
    tagged=0
    stale_events=[]
    stale_contexts=set()
    stream_retries=[]
    fallback_offsets=[]
    for line in cp.stdout.splitlines():
        try:
            obj=json.loads(line); text=str(obj.get('MESSAGE','')); ts=int(obj['__REALTIME_TIMESTAMP'])/1e6
        except (ValueError,KeyError,TypeError): continue
        idx=min(7,max(0,int((ts-stamp)//60)))
        for name,pat in patterns.items():
            if re.search(pat,text,re.I): counts[name][idx]+=1
        if re.search(patterns['stale'],text,re.I):
            m=re.search(r'Stream stale for ([0-9]+)s \(threshold ([0-9]+)s\).*?model=([^ ]+).*?context=~([0-9,]+)',text,re.I)
            if m:
                model='kitani' if m.group(3)=='kitani/qwen-27b' else 'other'
                stale_contexts.add(m.group(4))
                stale_events.append((round(ts-stamp),int(m.group(2)),model))
        m=re.search(r'Stream .{0,30} on attempt ([0-9]+)/([0-9]+) .{0,12} retrying',text,re.I)
        if m: stream_retries.append((round(ts-stamp),int(m.group(1)),int(m.group(2))))
        if re.search(r'fallback|falling back',text,re.I): fallback_offsets.append(round(ts-stamp))
        if sid and sid in text: tagged+=1
    for name,items in counts.items(): print('timing_journal_'+name+'='+':'.join(map(str,items)))
    for i,(offset,threshold,model) in enumerate(stale_events[:12],1): print(f'timing_stale_{i}={offset}:{threshold}:{model}')
    print('timing_stale_context_variants='+str(len(stale_contexts)))
    for i,(offset,attempt,total) in enumerate(stream_retries[:12],1): print(f'timing_retry_{i}={offset}:{attempt}:{total}')
    for i,offset in enumerate(fallback_offsets[:8],1): print(f'timing_fallback_{i}={offset}')
    print('timing_journal_session_tagged='+str(tagged))
    print('timing_inspection=complete')
except (OSError,ValueError,sqlite3.Error,subprocess.SubprocessError,yaml.YAMLError):
    print('timing_inspection=failed')
    raise SystemExit(1) from None
