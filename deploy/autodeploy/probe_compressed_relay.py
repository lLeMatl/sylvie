#!/usr/bin/env python3
"""Send synthetic, bounded compressed model tasks from the VPS; no user data."""
import gzip
import json
import re
import stat
import os
from pathlib import Path
import time
import urllib.error
import urllib.request

ORIGIN = 'https://hermes-model-relay.altiora-ir.workers.dev/v1/chat/completions'
TOOLS = [{'type': 'function', 'function': {'name': 'weather', 'description': 'Get weather for a city', 'parameters': {'type': 'object', 'properties': {'city': {'type': 'string'}}, 'required': ['city']}}}]

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def secret():
    path = Path.home() / '.config/hermes-model-relay/client-secret'
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_nlink != 1 or info.st_size != 64 or path.resolve() != path:
        raise ValueError('Invalid secret file')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as stream:
        token = stream.read(65).decode('ascii')
    if not re.fullmatch(r'[a-f0-9]{64}', token):
        raise ValueError('Invalid secret')
    return token


def probe(task, token):
    text = 'فقط یک شیء JSON بدون توضیح برگردان: مقدار n برابر حاصل ۱۱ ضربدر ۱۳ و متن t دقیقاً سلام باشد.'
    if task == 'long':
        text = '\n'.join('Record %04d: account group delta has seven blue objects and three green objects, status verified.' % i for i in range(1300)) + '\n' + text
    if task == 'tool':
        text = 'برای دریافت وضعیت آب و هوای تهران از ابزار weather استفاده کن و حدس نزن.'
    model = {'infercom': 'infercom/gpt-oss-120b', 'kitani35': 'kitani/qwen-35b', 'kitani27': 'kitani/qwen-27b'}.get(os.environ.get('HERMES_TEST_MODEL', 'infercom'))
    if not model:
        raise ValueError('Unknown probe model')
    payload = {'model': model, 'messages': [{'role': 'user', 'content': text}], 'max_tokens': 1024, 'stream': True}
    if task == 'tool':
        payload.update(tools=TOOLS, tool_choice='auto')
    raw = json.dumps(payload, ensure_ascii=False).encode()
    data = gzip.compress(raw, mtime=0)
    if len(data) > 24000:
        return 'wire_too_large'
    local = os.environ.get('HERMES_TEST_LOCAL_BRIDGE') == '1'
    target = 'http://127.0.0.1:18517/v1/chat/completions' if local else ORIGIN
    headers = {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'Accept': 'text/event-stream', 'User-Agent': 'Hermes-Model-Relay/1.0'}
    if not local:
        headers['X-Hermes-Compression'] = 'gzip'
    request = urllib.request.Request(target, data=raw if local else data, headers=headers)
    start = time.monotonic()
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        with opener.open(request, timeout=90) as response:
            if not response.headers.get('content-type', '').lower().startswith('text/event-stream'):
                return 'bad_type'
            content, calls, done, count = '', {}, False, 0
            for line in response:
                if len(line) > 131072 or count > 1000:
                    raise ValueError('response too large')
                if not line.startswith(b'data:'):
                    continue
                value = line[5:].strip()
                count += 1
                if value == b'[DONE]':
                    done = True
                    break
                data = json.loads(value)
                choices = data.get('choices') or []
                delta = choices[0].get('delta', {}) if choices else {}
                content += delta.get('content') or ''
                for call in delta.get('tool_calls') or []:
                    idx = call.get('index', 0)
                    if not isinstance(idx, int) or not 0 <= idx < 10:
                        raise ValueError('bad index')
                    item = calls.setdefault(idx, {'name': '', 'arguments': ''})
                    fn = call.get('function') or {}
                    item['name'] += fn.get('name') or ''
                    item['arguments'] += fn.get('arguments') or ''
            if task == 'tool':
                items = list(calls.values())
                good = len(items) == 1 and items[0]['name'] == 'weather' and json.loads(items[0]['arguments']).get('city', '').lower() in ('تهران', 'tehran')
            else:
                good = json.loads(content.strip()) == {'n': 143, 't': 'سلام'}
            result = 'pass' if done and good else 'fail'
    except urllib.error.HTTPError as error:
        result = 'http' + (str(error.code) if error.code in (400, 401, 403, 413, 429, 500, 502, 503, 504) else 'other')
    except (OSError, ValueError, KeyError, TypeError, AttributeError, IndexError):
        result = 'error'
    return result + '_ms' + str(min(120000, round((time.monotonic() - start) * 1000)))


def main():
    token = secret()
    for task in ('json', 'long', 'tool'):
        print('compressed_' + task + '=' + probe(task, token), flush=True)
    print('compressed_probe=complete', flush=True)

if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, UnicodeError):
        print('compressed_probe=failed', flush=True)
        raise SystemExit(1) from None
