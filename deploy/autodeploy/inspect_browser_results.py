#!/usr/bin/env python3
"""Categorize the latest Telegram browser outputs without printing content or paths."""
import json
import re
import sqlite3
from pathlib import Path

try:
    db=sqlite3.connect((Path.home()/'.hermes/state.db').resolve().as_uri()+'?mode=ro',uri=True,timeout=3)
    db.execute('PRAGMA query_only=ON')
    row=db.execute("SELECT m.session_id,m.timestamp FROM messages m JOIN sessions s ON s.id=m.session_id WHERE lower(s.source) LIKE '%telegram%' AND m.role='user' ORDER BY m.timestamp DESC,m.id DESC LIMIT 1").fetchone()
    if not row: raise ValueError('turn missing')
    rows=db.execute("SELECT role,tool_name,content FROM messages WHERE session_id=? AND timestamp>=? ORDER BY timestamp,id LIMIT 500",row).fetchall()
    browser=[str(content or '')[:500000] for role,name,content in rows if role=='tool' and name=='browser_exec']
    if len(browser)!=2: raise ValueError('unexpected turn')
    for i,text in enumerate(browser,1):
        def emit(key,val): print(f'result{i}_{key}='+('yes' if val else 'no'))
        try: data=json.loads(text)
        except (ValueError,TypeError): data=None
        emit('json_dict',isinstance(data,dict))
        emit('json_list',isinstance(data,list))
        emit('native_multimodal',bool(re.search(r'_multimodal|native_vision|image_url|image_base64',text,re.I)))
        emit('success_true',bool(re.search(r'["\']success["\']\s*:\s*(?:true|True)',text)))
        emit('success_false',bool(re.search(r'["\']success["\']\s*:\s*(?:false|False)',text)))
        emit('screenshot_key',bool(re.search(r'["\']screenshot_path["\']\s*:',text)))
        found=re.search(r'''["']screenshot_path["']\s*:\s*["']([^"'\r\n]{1,4096})["']''',text)
        val=found.group(1) if found else ''
        path=Path(val)
        absolute=path.is_absolute()
        exists=False
        image=False
        if absolute:
            try:
                resolved=path.resolve(strict=True)
                roots=(Path.home().resolve(),Path('/tmp').resolve())
                if any(resolved.is_relative_to(root) for root in roots) and resolved.is_file():
                    exists=True
                    with resolved.open('rb') as f: header=f.read(12)
                    image=header.startswith(b'\x89PNG\r\n\x1a\n') or header.startswith(b'\xff\xd8\xff') or (header.startswith(b'RIFF') and header[8:12]==b'WEBP')
            except (OSError,ValueError): pass
        emit('screenshot_value_absolute',absolute)
        emit('screenshot_file_exists',exists)
        emit('screenshot_image_header',image)
        emit('screenshot_filename',bool(re.search(r'(?:screenshot|screen[_-]?shot)[^\s"\']{0,200}\.(?:png|jpe?g|webp)',text,re.I)))
        emit('profile',bool(re.search(r'real.profile|local=true',text,re.I)))
        emit('busy',bool(re.search(r'\bbusy\b|already in use|lock(?:ed)?',text,re.I)))
        emit('error',bool(re.search(r'\berror\b|exception|traceback|failed|timed?\s*out',text,re.I)))
        emit('timeout',bool(re.search(r'timed?\s*out|timeout',text,re.I)))
        emit('permission',bool(re.search(r'permission denied|not permitted|forbidden',text,re.I)))
        emit('refused',bool(re.search(r'connection refused|failed to connect',text,re.I)))
        emit('browser_config',bool(re.search(r'browser.{0,100}config|config.{0,100}browser',text,re.I|re.S)))
        emit('screenshot_word',bool(re.search(r'screenshot|capture_screenshot',text,re.I)))
        emit('length_over_1000',len(text)>1000)
    print('result_inspection=complete')
    db.close()
except (OSError,ValueError,TypeError,sqlite3.Error):
    print('result_inspection=failed')
    raise SystemExit(1) from None
