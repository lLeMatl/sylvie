#!/usr/bin/env python3
"""Synthetic live OpenAI SDK checks on the VPS, never print model responses."""
import concurrent.futures
import json
import os
from pathlib import Path
import re
import signal
import stat
import time

from openai import OpenAI

MODELS = {'kitani27': 'kitani/qwen-27b'}
ORIGIN = 'http://127.0.0.1:18517/v1'
TOOLS = [{'type': 'function', 'function': {'name': 'weather', 'description': 'Get current weather for a city',
          'parameters': {'type': 'object', 'properties': {'city': {'type': 'string'}}, 'required': ['city']}}}]


def load_token():
    path = Path.home() / '.config/hermes-model-relay/client-secret'
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or
            info.st_nlink != 1 or path.resolve() != path or info.st_size != 64):
        raise ValueError('Invalid token file')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as f:
        token = f.read(65).decode('ascii')
    if not re.fullmatch(r'[a-f0-9]{64}', token):
        raise ValueError('Invalid token')
    return token


def test_model(label, model, token):
    started = time.monotonic()
    outcome = {'json': 'error', 'long': 'error', 'tool': 'error', 'followup': 'error'}
    try:
        client = OpenAI(api_key=token, base_url=ORIGIN, timeout=35.0, max_retries=0)
        response = client.chat.completions.create(model=model, max_tokens=1024, stream=True,
            messages=[{'role': 'user', 'content': 'فقط یک شیء JSON بدون توضیح برگردان: مقدار n برابر حاصل ۱۱ ضربدر ۱۳ و متن t دقیقاً سلام باشد.'}])
        text = ''.join((chunk.choices[0].delta.content or '') for chunk in response if chunk.choices)
        try:
            obj = json.loads(text.strip())
            outcome['json'] = 'pass' if obj == {'n': 143, 't': 'سلام'} else 'fail'
        except (ValueError, TypeError):
            outcome['json'] = 'fail'
        long_text = '\n'.join('Record %04d: account group delta has seven blue objects and three green objects, status verified.' % i for i in range(1300))
        response = client.chat.completions.create(model=model, max_tokens=1024, stream=True,
            messages=[{'role': 'user', 'content': long_text + '\nفقط یک شیء JSON بدون توضیح برگردان: مقدار n برابر حاصل ۱۱ ضربدر ۱۳ و متن t دقیقاً سلام باشد.'}])
        long_reply = ''.join((chunk.choices[0].delta.content or '') for chunk in response if chunk.choices)
        try:
            outcome['long'] = 'pass' if json.loads(long_reply.strip()) == {'n': 143, 't': 'سلام'} else 'fail'
        except (ValueError, TypeError):
            outcome['long'] = 'fail'
        request = [{'role': 'user', 'content': 'برای دریافت وضعیت آب و هوای تهران از ابزار weather استفاده کن و حدس نزن.'}]
        result = client.chat.completions.create(model=model, messages=request, tools=TOOLS, tool_choice='auto', max_tokens=1024, stream=True)
        calls = {}
        for chunk in result:
            for part in (chunk.choices[0].delta.tool_calls or []) if chunk.choices else []:
                data = calls.setdefault(part.index, {'id': '', 'name': '', 'arguments': ''})
                data['id'] += part.id or ''
                if part.function:
                    data['name'] += part.function.name or ''
                    data['arguments'] += part.function.arguments or ''
        call = calls.get(0, {})
        try:
            ok = len(calls) == 1 and bool(call.get('id')) and call.get('name') == 'weather' and json.loads(call.get('arguments', '{}')).get('city', '').lower() in ('تهران', 'tehran')
        except (ValueError, TypeError, AttributeError):
            ok = False
        outcome['tool'] = 'pass' if ok else 'fail'
        if ok:
            messages = request + [{'role': 'assistant', 'content': None, 'tool_calls': [{'id': call['id'], 'type': 'function', 'function': {'name': call['name'], 'arguments': call['arguments']}}]},
                                  {'role': 'tool', 'tool_call_id': call['id'], 'content': '{"temperature_c": 21, "condition": "sunny"}'}]
            follow = client.chat.completions.create(model=model, messages=messages, tools=TOOLS, max_tokens=1024)
            text = follow.choices[0].message.content or ''
            outcome['followup'] = 'pass' if text.strip() and ('21' in text or '۲۱' in text or '٢١' in text) else 'fail'
        else:
            outcome['followup'] = 'skipped'
    except Exception as error:
        status = getattr(error, 'status_code', None)
        category = 'http' + str(status) if status in (400, 401, 403, 404, 408, 422, 429, 500, 502, 503, 504) else 'error'
        for key in outcome:
            if outcome[key] == 'error':
                outcome[key] = category
    return 'sdk_' + label + '=' + outcome['json'] + ':' + outcome['long'] + ':' + outcome['tool'] + ':' + outcome['followup'] + ':ms' + str(round((time.monotonic() - started)*1000))


def main():
    token = load_token()
    def timeout(_sig, _frame):
        print('sdk_probe=timeout', flush=True)
        os._exit(1)
    signal.signal(signal.SIGALRM, timeout)
    signal.alarm(150)
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        jobs = [pool.submit(test_model, label, model, token) for label, model in MODELS.items()]
        for job in jobs:
            print(job.result(), flush=True)
    signal.alarm(0)
    print('sdk_probe=completed', flush=True)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TypeError, UnicodeError):
        print('sdk_probe=failed', flush=True)
        raise SystemExit(1) from None
