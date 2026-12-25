#!/usr/bin/env python3
"""Read-only, content-free categorization of the latest Telegram browser turn."""
from datetime import datetime
import ast
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import time
import yaml

try:
    home = Path.home().resolve()
    db = sqlite3.connect((home/'.hermes/state.db').resolve().as_uri()+'?mode=ro', uri=True, timeout=3)
    try:
        db.execute('PRAGMA query_only=ON')
        row=db.execute("SELECT m.session_id,m.timestamp FROM messages m JOIN sessions s ON s.id=m.session_id WHERE lower(s.source) LIKE '%telegram%' AND m.role='user' ORDER BY m.timestamp DESC,m.id DESC LIMIT 1").fetchone()
        if not row: raise ValueError('No turn')
        sid, stamp = row
        print('browser_turn_age_seconds='+str(max(0,min(604800,round(time.time()-stamp)))))
        switched = datetime.fromisoformat('2026-12-25T08:41:21+00:00').timestamp()
        print('browser_turn_after_switch='+('yes' if stamp >= switched else 'no'))
        patched=datetime.fromisoformat('2026-12-25T09:22:41+00:00').timestamp()
        print('browser_turn_after_fix='+('yes' if stamp >= patched else 'no'))
        rows=db.execute("SELECT role,tool_name,tool_calls,content,timestamp FROM messages WHERE session_id=? AND timestamp>=? ORDER BY timestamp,id LIMIT 500", (sid,stamp)).fetchall()
        names={'browser_exec':0,'browser':0,'terminal':0,'computer':0,'other':0}
        flags={'shot_requested':False,'shot_path':False,'shot_error':False,'tool_error':False,'lightpanda':False,'send_media':False,
               'call_shot':False,'err_harness_missing':False,'err_binary_missing':False,'err_launch':False,
               'err_timeout':False,'err_cdp':False,'err_permission':False,'err_python':False,'err_image':False,
               'browser_call_shot':False,'browser_call_print':False,'browser_call_local':False,
               'browser_call_tab':False,'terminal_call_shot':False,'browser_result_realprofile':False}
        replies=[]
        browser_results=[]
        browser_raw=[]
        for role,name,calls,content,ts in rows:
            if role=='assistant' and not calls: replies.append(ts)
            if role=='tool':
                n=str(name or '').lower()
                key = 'browser_exec' if n=='browser_exec' else 'browser' if n.startswith('browser') else 'terminal' if 'terminal' in n else 'computer' if 'computer' in n else 'other'
                names[key]+=1
                if key=='browser_exec':
                    browser_raw.append(str(content or '')[:500000])
                    try: parsed=json.loads(content or '')
                    except (ValueError,TypeError):
                        try: parsed=ast.literal_eval(str(content or '')[:500000])
                        except (ValueError,TypeError,SyntaxError,RecursionError,MemoryError): parsed=None
                    browser_results.append(parsed if isinstance(parsed,dict) else {})
            if role=='assistant' and calls:
                try: entries=json.loads(calls)
                except (ValueError,TypeError): entries=[]
                for entry in entries if isinstance(entries,list) else []:
                    function=entry.get('function',{}) if isinstance(entry,dict) else {}
                    fn=str(function.get('name','')).lower() if isinstance(function,dict) else ''
                    args=function.get('arguments','') if isinstance(function,dict) else ''
                    try: args=json.loads(args) if isinstance(args,str) else args
                    except (ValueError,TypeError): args={}
                    args=args if isinstance(args,dict) else {}
                    body=str(args.get('code') or args.get('command') or '')[:100000]
                    if fn=='browser_exec':
                        flags['browser_call_shot'] |= bool(re.search(r'capture_screenshot|captureScreenshot',body,re.I))
                        flags['browser_call_print'] |= bool(re.search(r'\bprint\s*\(',body))
                        flags['browser_call_local'] |= args.get('local') is True
                        flags['browser_call_tab'] |= bool(re.search(r'new_tab|goto_url',body,re.I))
                    if 'terminal' in fn:
                        flags['terminal_call_shot'] |= bool(re.search(r'screenshot|captureScreenshot',body,re.I))
            if role in ('tool','assistant'):
                calltext=str(calls or '')[:500000]
                flags['call_shot'] |= bool(re.search(r'capture_screenshot|Page\.captureScreenshot|screenshot',calltext,re.I))
                if role == 'tool':
                    output = str(content or '')[:500000]
                    for key, pattern in {
                        'err_harness_missing':r'browser-harness is missing|browser.use CLI is not installed|No module named .?browser_harness',
                        'err_binary_missing':r'executable doesn.t exist|(?:chromium|chrome|browser).{0,80}(?:not installed|not found|no such file)',
                        'err_launch':r'failed to launch|launch.*(?:failed|error)|browser.*failed to start',
                        'err_timeout':r'timed?\s*out|timeout',
                        'err_cdp':r'CDP.{0,80}(?:error|failed|refused)|connection refused|unable to connect',
                        'err_permission':r'permission denied|not permitted',
                        'err_python':r'NameError|ImportError|ModuleNotFoundError|Traceback|SyntaxError',
                        'err_image':r'screenshot.{0,80}(?:failed|error|not supported)|captureScreenshot.{0,80}(?:failed|error|not supported)',
                    }.items(): flags[key] |= bool(re.search(pattern, output, re.I|re.S))
                text=' '.join(str(x or '')[:500000] for x in (calls, content))
                flags['shot_requested'] |= bool(re.search(r'capture_screenshot|Page\.captureScreenshot|screenshot',text,re.I))
                flags['shot_path'] |= bool(re.search(r'screenshot_path|MEDIA:[^\s]+\.(?:png|jpe?g|webp)',text,re.I))
                flags['shot_error'] |= bool(re.search(r'(?:screenshot|capture).{0,100}(?:error|failed|unsupported|not available|cannot|timed?\s*out)',text,re.I|re.S))
                flags['tool_error'] |= role=='tool' and bool(re.search(r'\b(?:error|exception|failed|timeout|unavailable)\b',text,re.I))
                flags['lightpanda'] |= bool(re.search(r'lightpanda',text,re.I))
                flags['send_media'] |= bool(re.search(r'MEDIA:[^\s]+',text))
        text = ' '.join(browser_raw)
        flags['browser_result_realprofile'] = bool(re.search(r'local=true.{0,80}browser\.use_real_profile',text,re.I|re.S))
        print('browser_result_empty='+('yes' if not text.strip() else 'no'))
        for key, pattern in {'not_found':r'not found|no such file|does not exist', 'capture':r'capture|screenshot',
                             'sandbox':r'sandbox', 'display':r'display|x11|wayland', 'browser':r'chrom(?:e|ium)|browser',
                             'dependency':r'dependency|dependencies|shared librar|package', 'http':r'HTTPError|HTTP [45][0-9][0-9]',
                             'python':r'Error|Exception|Traceback', 'unknown_command':r'unknown command|not recognized|invalid command',
                             'tool':r'\btool\b', 'disabled':r'disabl|not enabled|not available|unavailable|not registered',
                             'unsupported':r'not support|unsupported|not implemented', 'install':r'install',
                             'auth':r'auth|api.?key|credential', 'blocked':r'blocked|forbidden|denied|refus',
                             'config':r'config|setup', 'remote':r'cloud|remote|provider', 'busy':r'busy|lock|in use',
                             'image':r'image|png|jpg|jpeg|webp', 'rate':r'quota|rate.?limit|credits',
                             'help':r'help|usage|example', 'path':r'path|file|directory', 'url':r'URL|https?',
                             'succeed':r'success|completed|opened', 'run':r'run|execut|call'}.items():
            print('browser_result_word_'+key+'='+('yes' if re.search(pattern,text,re.I) else 'no'))
        for key in ('success','error','stderr','output','exit_code','screenshot_path'):
            print('browser_result_has_'+key+'='+('yes' if any(key in obj for obj in browser_results) else 'no'))
        print('browser_result_success='+('yes' if any(obj.get('success') is True for obj in browser_results) else 'no' if any(obj.get('success') is False for obj in browser_results) else 'unknown'))
        for key,value in names.items(): print('browser_tool_'+key+'='+str(value))
        for key,value in flags.items(): print('browser_flag_'+key+'='+('yes' if value else 'no'))
        print('browser_reply_seconds='+str(max(0,min(99999,round(max(replies)-stamp)))) if replies else 'browser_reply_seconds=none')
        usage=db.execute("SELECT model FROM session_model_usage WHERE session_id=? AND last_seen>=?",(sid,stamp-5)).fetchall()
        models={str(item[0] or '').lower() for item in usage}
        print('browser_usage_kitani='+('yes' if 'kitani/qwen-27b' in models else 'no'))
        print('browser_usage_ahura='+('yes' if 'puta' in models else 'no'))
    finally: db.close()
    runtime='/run/user/'+str(os.getuid())
    service_env=dict(os.environ,XDG_RUNTIME_DIR=runtime,DBUS_SESSION_BUS_ADDRESS='unix:path='+runtime+'/bus')
    cp=subprocess.run(['systemctl','--user','show','hermes-gateway.service','-p','MainPID','--value'],env=service_env,capture_output=True,check=True,timeout=10)
    pid=cp.stdout.decode('ascii').strip()
    if not pid.isdigit() or pid=='0': raise ValueError('No gateway')
    entries=(Path('/proc')/pid/'environ').read_bytes().split(b'\0')
    keys={entry.split(b'=',1)[0] for entry in entries if b'=' in entry}
    print('browser_retry_env='+('set' if b'HERMES_STREAM_RETRIES' in keys else 'default'))
    proc=subprocess.run(['journalctl','--user','--unit','hermes-gateway.service','--since=@'+str(max(0,int(stamp)-5)),'--no-pager','--output=cat','--quiet','--lines=10000'],env=service_env,capture_output=True,text=True,timeout=25)
    if proc.returncode: raise ValueError('Journal')
    for name,pattern in {'sendphoto':r'sendPhoto|send_photo','senddocument':r'sendDocument|send_document',
                         'upload413':r'\b413\b|payload.too.large','upload502':r'\b502\b|bad.gateway',
                         'upload_error':r'(?:photo|document|upload|media).{0,100}(?:error|failed|exception|timed?\s*out)',
                         'stream_stale':r'stream stale|stale.stream|stream attempt.*superseded',
                         'rate429':r'\b429\b|rate.limit'}.items():
        print('browser_journal_'+name+'='+str(sum(bool(re.search(pattern,line,re.I)) for line in proc.stdout.splitlines())))
    config=yaml.safe_load((home/'.hermes/config.yaml').read_bytes()) or {}
    browser=config.get('browser') or {}
    if not isinstance(browser,dict): browser={}
    for field in ('engine','mode','backend'):
        val=browser.get(field)
        val=str(val).lower() if val is not None else 'unset'
        if val not in ('unset','chromium','chrome','lightpanda','local','auto','browser-use','browser_use','playwright','cloud'): val='other'
        print('browser_config_'+field+'='+val)
    cache=home/'.cache/ms-playwright'
    installed=cache.is_dir() and any(cache.glob('chromium-*/chrome-linux/chrome')) or cache.is_dir() and any(cache.glob('chromium-*/chrome-linux64/chrome'))
    print('browser_playwright_chromium='+('yes' if installed else 'no'))
    for binary in ('chromium','chromium-browser','google-chrome','lightpanda','Xvfb'):
        print('browser_binary_'+binary.replace('-','_').lower()+'='+('yes' if shutil.which(binary) else 'no'))
    ps=subprocess.run(['ps','-eo','comm='],capture_output=True,text=True,timeout=8,check=True).stdout.splitlines()
    procs={line.strip().lower() for line in ps}
    for label, values in {'chrome':{'chrome','chromium','chromium-browse'},'lightpanda':{'lightpanda'},'xvfb':{'xvfb'}}.items():
        print('browser_process_'+label+'='+('yes' if values & procs else 'no'))
    print('browser_inspection=complete')
except (OSError,ValueError,TypeError,KeyError,sqlite3.Error,subprocess.SubprocessError,yaml.YAMLError):
    print('browser_inspection=failed')
    raise SystemExit(1) from None
