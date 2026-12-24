#!/usr/bin/env python3
"""Compare two existing provider aliases on three synthetic tasks, without user data.

Six real requests may incur provider charges. This is an intentionally narrow
screen for task correctness and tool-call shape, not a general quality test.
Only fixed categories and timings are printed.
"""
import concurrent.futures
import json
import os
from pathlib import Path
import signal
import time
import urllib.error
import urllib.request

import yaml
import probe_model_stream as common

MODELS = {'current': 'puta', 'alternative': 'gemini-3.1-flash-lite-preview'}
TASKS = {
    'json': 'فقط یک شیء JSON بدون توضیح برگردان: مقدار n برابر حاصل ۱۱ ضربدر ۱۳ و متن t دقیقاً سلام باشد.',
    'math': 'فقط عدد حاصل را بنویس: ۲۷ ضربدر ۴ به‌علاوه ۵.',
    'tool': 'برای دریافت وضعیت آب و هوای تهران از ابزار weather استفاده کن و حدس نزن.',
}
TOOLS = [{'type': 'function', 'function': {'name': 'weather', 'description': 'Get current weather for a city',
          'parameters': {'type': 'object', 'properties': {'city': {'type': 'string'}}, 'required': ['city']}}}]


def evaluate(task, text, calls):
    if task == 'json':
        try:
            value = json.loads(text.strip())
            return isinstance(value, dict) and len(value) == 2 and value.get('n') == 143 and value.get('t') == 'سلام'
        except (ValueError, TypeError):
            return False
    if task == 'math':
        return text.strip().translate(str.maketrans('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789')) == '113'
    if task == 'tool':
        try:
            return (len(calls) == 1 and calls[0]['name'] == 'weather'
                    and json.loads(calls[0]['arguments']).get('city', '').lower() in ('تهران', 'tehran'))
        except (ValueError, KeyError, TypeError, AttributeError):
            return False
    raise ValueError('Unknown task')


def attempt(task, model, token):
    payload = {'model': model, 'messages': [{'role': 'user', 'content': TASKS[task]}],
               'max_tokens': 1024, 'stream': True}
    if task == 'tool':
        payload['tools'] = TOOLS
        payload['tool_choice'] = 'auto'
    request = urllib.request.Request(common.ORIGIN + '/chat/completions',
        data=json.dumps(payload, ensure_ascii=False).encode(), method='POST',
        headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'Accept': 'text/event-stream'})
    started = time.monotonic()
    text, calls, chunks, events, completed, finish = '', {}, 0, 0, False, 'missing'
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({}), common.NoRedirect()).open(request, timeout=45) as response:
            if 'text/event-stream' not in response.headers.get('content-type', '').lower():
                return {'status': 'not_stream'}
            for line in iter(lambda: response.readline(131073), b''):
                if len(line) > 131072 or events > 1000 or len(text) > 16000:
                    raise ValueError('Oversized response')
                if not line.startswith(b'data:'):
                    continue
                events += 1
                raw = line[5:].strip()
                if raw == b'[DONE]':
                    completed = True
                    break
                obj = json.loads(raw)
                choices = obj.get('choices') or []
                delta = choices[0].get('delta', {}) if choices else {}
                reason = choices[0].get('finish_reason') if choices else None
                if reason:
                    finish = reason if reason in ('stop', 'length', 'tool_calls', 'content_filter') else 'other'
                part = delta.get('content')
                if isinstance(part, str) and part:
                    chunks += 1
                    text += part
                for call in delta.get('tool_calls') or []:
                    index = call.get('index', 0)
                    if not isinstance(index, int) or not 0 <= index < 10:
                        raise ValueError('Invalid tool index')
                    value = calls.setdefault(index, {'name': '', 'arguments': ''})
                    function = call.get('function') or {}
                    for key in ('name', 'arguments'):
                        part = function.get(key) or ''
                        if not isinstance(part, str) or len(value[key]) + len(part) > 16000:
                            raise ValueError('Invalid tool data')
                        value[key] += part
        return {'status': 'ok' if completed else 'incomplete',
                'result': 'pass' if completed and evaluate(task, text, list(calls.values())) else 'fail',
                'ms': round((time.monotonic() - started) * 1000), 'chunks': chunks, 'finish': finish,
                'content_shape': ('empty' if not text.strip() else 'fenced' if text.strip().startswith('```') else 'other')}
    except urllib.error.HTTPError as error:
        return {'status': str(error.code) if error.code in (400, 401, 403, 404, 429, 500, 502, 503, 504) else 'other'}
    except (OSError, ValueError, TypeError, KeyError, AttributeError, urllib.error.URLError):
        return {'status': 'error'}


def main():
    home = Path.home()
    config = yaml.safe_load((home / '.hermes/config.yaml').read_text(encoding='utf-8'))
    model = config.get('model', {})
    if (not isinstance(model, dict) or str(model.get('base_url') or model.get('api_base') or '').rstrip('/') != common.ORIGIN
            or str(model.get('default') or model.get('name') or model.get('model') or '') != 'puta'
            or not isinstance(model.get('api_key'), str)):
        raise ValueError('Unexpected route')
    token = common.resolve_secret(model['api_key'], home)
    def deadline(_signal, _frame):
        # Exit without waiting for a stuck executor thread to finish.
        print('bench_failed=yes', flush=True)
        os._exit(1)
    signal.signal(signal.SIGALRM, deadline)
    signal.alarm(170)
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            for task in TASKS:
                futures = {label: pool.submit(attempt, task, name, token) for label, name in MODELS.items()}
                for label, future in futures.items():
                    for key, value in future.result().items():
                        print('bench_' + task + '_' + label + '_' + key + '=' + str(value), flush=True)
    finally:
        signal.alarm(0)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, UnicodeError, TimeoutError, yaml.YAMLError):
        print('bench_failed=yes', flush=True)
        raise SystemExit(1) from None
