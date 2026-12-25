#!/usr/bin/env python3
"""One authorized screenshot delivery, guarded and never retried automatically."""
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import stat
import sys
import time
import urllib.parse
import urllib.error
import ssl
import urllib.request

ORIGIN='https://hermes-telegram-relay.altiora-ir.workers.dev'

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def private_file(path, limit):
    info=path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o077 or info.st_nlink!=1 or info.st_size>limit:
        raise ValueError('unsafe private file')
    return path.read_bytes()


def run():
    global stage
    stage='path'
    home=Path.home().resolve()
    target=home/'.config/browser-harness/tmp/p-7944f2aec449/shot.png'
    # Refuse symlinks, and hold bytes in memory while checking the current file did not change.
    if target.resolve(strict=True)!=target: raise ValueError('unexpected image path')
    stage='open'
    fd=os.open(target,os.O_RDONLY|os.O_NOFOLLOW)
    try:
        before=os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or before.st_uid!=os.getuid() or before.st_nlink!=1 or not 0<before.st_size<=10_000_000:
            raise ValueError('unsafe image')
        with os.fdopen(fd,'rb',closefd=False) as image: data=image.read(10_000_001)
        after=os.fstat(fd)
    finally: os.close(fd)
    if (before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns,before.st_ctime_ns)!=(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns):
        raise ValueError('image changed')
    stage='image'
    if len(data)!=before.st_size or not data.startswith(b'\x89PNG\r\n\x1a\n') or time.time()-before.st_mtime>3600:
        raise ValueError('unexpected image')
    stage='database'
    db=sqlite3.connect((home/'.hermes/state.db').resolve().as_uri()+'?mode=ro',uri=True,timeout=3)
    try:
        db.execute('PRAGMA query_only=ON')
        row=db.execute("SELECT m.session_id,m.timestamp,m.content FROM messages m JOIN sessions s ON s.id=m.session_id WHERE m.role='tool' AND m.tool_name='browser_exec' AND lower(s.source) LIKE '%telegram%' ORDER BY m.timestamp DESC,m.id DESC LIMIT 1").fetchone()
        if not row: raise ValueError('missing browser result')
        sid,ts,content=row
        text=str(content or '')[:500000]
        if not re.search(r'''["']success["']\s*:\s*(?:true|True)\b''',text) or not re.search(r'''["']screenshot_path["']\s*:\s*["']'''+re.escape(str(target))+r'''["']''',text):
            raise ValueError('different browser result')
        if not -120<=ts-before.st_mtime<=120: raise ValueError('different image time')
        if db.execute("SELECT count(*) FROM messages WHERE session_id=? AND role='user' AND timestamp>?",(sid,ts)).fetchone()[0]:
            raise ValueError('conversation advanced')
    finally: db.close()
    stage='env'
    cfg=private_file(home/'.hermes/.env',2_000_000).decode()
    def values(key):
        return [v.strip().strip('"\'') for v in re.findall(r'^\s*(?:export\s+)?'+key+r'\s*=\s*(.*?)\s*$',cfg,re.M)]
    allowed=values('TELEGRAM_ALLOWED_USERS'); channel=values('TELEGRAM_HOME_CHANNEL')
    ids=[x.strip() for x in allowed[0].split(',') if x.strip()] if len(allowed)==1 else []
    chat=channel[0] if len(channel)==1 and channel[0] in ids else ids[0] if not channel and len(set(ids))==1 else ''
    if not re.fullmatch(r'[1-9][0-9]{0,19}',chat): raise ValueError('ambiguous target')
    stage='routing'
    entries=json.loads(private_file(home/'.hermes/sessions/sessions.json',2_000_000))
    origins=[v['origin'] for v in entries.values() if isinstance(v,dict) and v.get('session_id')==sid and isinstance(v.get('origin'),dict)]
    if len(origins)!=1 or str(origins[0].get('chat_id') or '')!=chat or origins[0].get('chat_type')!='dm' or origins[0].get('thread_id'):
        raise ValueError('target does not match session')
    stage='relay'
    relay=home/'.config/hermes-telegram-relay'
    rinfo=relay.lstat()
    if not stat.S_ISDIR(rinfo.st_mode) or rinfo.st_uid!=os.getuid() or rinfo.st_mode&0o077 or relay.resolve()!=relay:
        raise ValueError('unsafe relay directory')
    stage='secret'
    secret=private_file(relay/'relay-secret',128).decode('ascii')
    if not re.fullmatch(r'[A-Za-z0-9_-]{32,128}',secret): raise ValueError('bad secret')
    opener=urllib.request.build_opener(NoRedirect)
    def post(method,body,ctype):
        req=urllib.request.Request(ORIGIN+'/bot0%3Arelay/'+method,data=body,method='POST',headers={
            'Authorization':'Bearer '+secret,'Content-Type':ctype,'Accept':'application/json','User-Agent':'python-telegram-bot v22.8'})
        global stage
        try:
            with opener.open(req,timeout=45) as response:
                if response.status!=200: stage='httpother'; raise ValueError('telegram status')
                result=json.loads(response.read(65537))
        except urllib.error.HTTPError as exc:
            stage='http'+str(exc.code) if exc.code in (400,401,403,404,408,413,422,429,500,502,503,504) else 'httpother'
            if exc.code==403:
                try:
                    body=exc.read(65536)
                    if b'error code: 1010' in body.lower(): stage='cf1010'
                    elif body.lstrip().startswith(b'<'): stage='cfhtml'
                    else:
                        value=json.loads(body)
                        if isinstance(value,dict) and value.get('ok') is False and value.get('error_code')==403: stage='tg403'
                        else: stage='other403'
                except (ValueError,TypeError,OSError): stage='other403'
            raise
        except urllib.error.URLError as exc:
            stage='tls' if isinstance(exc.reason,ssl.SSLError) else 'network'
            raise
        except (ValueError,TypeError):
            if stage=='getchat': stage='decode'
            raise
        if not isinstance(result,dict) or result.get('ok') is not True:
            stage='telegramerror'; raise ValueError('telegram error')
        return result.get('result') or {}
    stage='getchat'
    remote=post('getChat',urllib.parse.urlencode({'chat_id':chat}).encode(),'application/x-www-form-urlencoded')
    stage='chatmismatch'
    if remote.get('type')!='private' or str(remote.get('id'))!=chat: raise ValueError('not private')
    stage='receipt'
    boundary='hermes'+secrets.token_hex(16)
    body=(f'--{boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n{chat}\r\n'
          f'--{boundary}\r\nContent-Disposition: form-data; name="photo"; filename="screenshot.png"\r\n'
          'Content-Type: image/png\r\n\r\n').encode()+data+f'\r\n--{boundary}--\r\n'.encode()
    print('shot_preflight=pass',flush=True)


if __name__=='__main__':
    try: run()
    except Exception:
        print('shot_preflight='+stage,flush=True)
        raise SystemExit(1) from None
