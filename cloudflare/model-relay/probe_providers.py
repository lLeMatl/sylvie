#!/usr/bin/env python3
"""Run bounded synthetic streaming and tool probes from VPS; never print content.

Two requests per configured provider account, potentially billable. Model IDs are
fixed and no user messages or real tool results are sent. Presence and a pass in
these tiny tests do not establish model quality, quota, privacy or reliability.
"""
import concurrent.futures
import json
import os
from pathlib import Path
import re
import signal
import stat
import time
import urllib.error
import urllib.request

ORIGIN = 'https://hermes-model-relay.altiora-ir.workers.dev'
MODELS = ('crow/nemotron-ultra', 'crow2/nemotron-ultra', 'crow3/nemotron-ultra',
          'crow4/nemotron-ultra', 'kitani/qwen-35b', 'groq/gpt-oss-20b',
          'infercom/gpt-oss-120b', 'ahura/puta', 'gemini/flash-lite', 'mistral/small')
LABELS = ('crow', 'crow2', 'crow3', 'crow4', 'kitani', 'groq', 'infercom', 'ahura', 'gemini', 'mistral')
TOOL = {'type': 'function', 'function': {'name': 'weather', 'description': 'Get weather for city',
        'parameters': {'type': 'object', 'properties': {'city': {'type': 'string'}}, 'required': ['city']}}}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def token_from_file():
    path = Path.home() / '.config/hermes-model-relay/client-secret'
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
            or info.st_nlink != 1 or path.resolve() != path or info.st_size != 64):
        raise ValueError('Unsafe client secret')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as file:
        token = file.read(65).decode('ascii')
    if not re.fullmatch(r'[a-f0-9]{64}', token):
        raise ValueError('Invalid client secret')
    return token


def request(path, token, payload=None):
    headers = {'Authorization': 'Bearer ' + token, 'User-Agent': 'Hermes-Model-Relay/1.0'}
    data = None
    if payload is not None:
        headers.update({'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream'})
        data = json.dumps(payload, ensure_ascii=False).encode('utf-8')
    return urllib.request.Request(ORIGIN + path, data=data, headers=headers)


def attempt(model, token, task):
    messages = [{'role': 'user', 'content': 'فقط عدد حاصل را بنویس: ۲۷ ضربدر ۴ به‌علاوه ۵.' if task == 'stream' else 'برای دریافت وضعیت آب و هوای تهران از ابزار weather استفاده کن و حدس نزن.'}]
    payload = {'model': model, 'messages': messages, 'max_tokens': 1024, 'stream': task == 'stream'}
    if task == 'tool':
        payload.update({'tools': [TOOL], 'tool_choice': 'auto'})
    start = time.monotonic()
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        with opener.open(request('/v1/chat/completions', token, payload), timeout=45) as response:
            kind = response.headers.get('content-type', '').lower()
            if task == 'stream':
                if not kind.startswith('text/event-stream'):
                    return 'not_stream'
                text, chunks, done, events = '', 0, False, 0
                for line in iter(lambda: response.readline(131073), b''):
                    if len(line) > 131072 or events > 1000 or len(text) > 16000:
                        raise ValueError('Oversized stream')
                    if not line.startswith(b'data:'):
                        continue
                    events += 1
                    raw = line[5:].strip()
                    if raw == b'[DONE]':
                        done = True
                        break
                    choices = json.loads(raw).get('choices') or []
                    delta = choices[0].get('delta', {}) if choices else {}
                    part = delta.get('content')
                    if isinstance(part, str) and part:
                        chunks += 1
                        text += part
                answer = text.strip().translate(str.maketrans('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'))
                ok = done and answer == '113'
                return ('pass' if ok else 'fail') + '_c' + str(min(chunks, 999)) + '_ms' + str(round((time.monotonic()-start)*1000))
            if not kind.startswith('application/json'):
                return 'not_json'
            raw = response.read(131073)
            if len(raw) > 131072:
                raise ValueError('Oversized response')
            obj = json.loads(raw)
            calls = obj['choices'][0]['message'].get('tool_calls') or []
            fn = calls[0]['function'] if len(calls) == 1 else {}
            args = json.loads(fn.get('arguments', '{}'))
            ok = fn.get('name') == 'weather' and args.get('city', '').lower() in ('تهران', 'tehran')
            return ('pass' if ok else 'fail') + '_ms' + str(round((time.monotonic()-start)*1000))
    except urllib.error.HTTPError as error:
        return 'http' + (str(error.code) if error.code in (400, 401, 403, 404, 408, 422, 429, 500, 502, 503, 504) else 'other')
    except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError, UnicodeError, urllib.error.URLError):
        return 'error'


def main():
    token = token_from_file()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    with opener.open(request('/v1/models', token), timeout=20) as response:
        raw = response.read(32769)
        if len(raw) > 32768:
            raise ValueError('Oversized catalog')
        data = json.loads(raw)
        if data.get('object') != 'list' or not isinstance(data.get('data'), list):
            raise ValueError('Invalid catalog')
        ids = {item.get('id') for item in data['data'] if isinstance(item, dict) and isinstance(item.get('id'), str)}
    print('catalog_count=' + str(len(ids)), flush=True)
    def timeout(_signum, _frame):
        print('provider_probe=timeout', flush=True)
        os._exit(1)
    signal.signal(signal.SIGALRM, timeout)
    signal.alarm(150)
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
            jobs = {}
            for label, model in zip(LABELS, MODELS):
                if model not in ids:
                    print('provider_' + label + '=not_configured', flush=True)
                else:
                    for task in ('stream', 'tool'):
                        jobs[(label, task)] = pool.submit(attempt, model, token, task)
            for (label, task), future in jobs.items():
                print('provider_' + label + '_' + task + '=' + future.result(), flush=True)
    finally:
        signal.alarm(0)
    print('provider_probe=completed', flush=True)


if __name__ == '__main__':
    try:
        main()
    except urllib.error.HTTPError as error:
        print('catalog_http=' + (str(error.code) if error.code in (400, 401, 403, 404, 429, 500, 502, 503, 504) else 'other'), flush=True)
        raise SystemExit(1) from None
    except (OSError, ValueError, TypeError, KeyError, AttributeError, UnicodeError, urllib.error.URLError):
        print('provider_probe=failed', flush=True)
        raise SystemExit(1) from None
