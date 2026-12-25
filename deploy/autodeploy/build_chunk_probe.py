#!/usr/bin/env python3
"""Emit an isolated candidate-bridge probe; no production unit is changed."""
import base64
from pathlib import Path

root = Path(__file__).resolve().parents[2]
bridge = base64.b64encode((root / 'cloudflare/model-relay/local_proxy.py').read_bytes()).decode('ascii')
print('import base64')
print('source = base64.b64decode(' + repr(bridge) + ')')
print('''
import gzip, http.client, json, os, threading, time
from pathlib import Path
ns = {'__name__': 'hermes_candidate_bridge'}
exec(compile(source, '<candidate>', 'exec'), ns)
token = ns['read_secret'](Path.home() / '.config/hermes-model-relay/client-secret')
if os.environ.get('HERMES_CHUNK_PROBE_INSTALLED') == '1':
    class Existing:
        server_port = 18518
        def shutdown(self): pass
        def server_close(self): pass
    class NoThread:
        def join(self, timeout=None): pass
    server, thread = Existing(), NoThread()
else:
    server = ns['Server'](('127.0.0.1', 0), ns['Handler'], token)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
try:
    for task in ('short', 'long'):
        text = 'Return only JSON: {"n":143}.'
        if task == 'long':
            noise = base64.b64encode(os.urandom(25000)).decode('ascii')
            text = 'Ignore the following random test data: ' + noise + '\\n' + text
        payload = json.dumps({'model': 'kitani/qwen-27b', 'messages': [{'role':'user', 'content':text}],
                              'max_tokens': 128, 'stream': True}).encode()
        wire = len(gzip.compress(payload, compresslevel=6, mtime=0))
        if task == 'long' and not 24000 < wire < 48000: raise ValueError('Invalid test size')
        print('candidate_' + task + '_chunked=' + ('yes' if wire > 24000 else 'no'), flush=True)
        started=time.monotonic()
        connection=http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=150)
        try:
            connection.request('POST', '/v1/chat/completions', payload,
                               {'Authorization': 'Bearer '+token, 'Content-Type':'application/json'})
            result=connection.getresponse()
            if result.status != 200:
                status='http'+(str(result.status) if result.status in (400,401,403,413,429,500,502,503,504) else 'other')
            elif not result.getheader('Content-Type', '').startswith('text/event-stream'):
                status='bad_type'
            else:
                content=''; done=False; count=0
                for line in result:
                    count+=1
                    if count > 2000 or len(line)>131072: raise ValueError('Response limit')
                    if not line.startswith(b'data:'): continue
                    data=line[5:].strip()
                    if data==b'[DONE]': done=True; break
                    value=json.loads(data)
                    choices=value.get('choices') or []
                    delta=(choices[0].get('delta') or {}) if choices else {}
                    content+=delta.get('content') or ''
                try: good=json.loads(content.strip()) == {'n':143}
                except (ValueError, TypeError): good=False
                status='pass' if done and good else 'fail'
            elapsed=min(180000, round((time.monotonic()-started)*1000))
            print('candidate_' + task + '=' + status + '_ms' + str(elapsed), flush=True)
        finally: connection.close()
    print('candidate_probe=complete', flush=True)
except (OSError, ValueError, TypeError, KeyError, http.client.HTTPException):
    print('candidate_probe=failed', flush=True)
    raise SystemExit(1) from None
finally:
    server.shutdown(); server.server_close(); thread.join(timeout=5)
''')
