#!/usr/bin/env python3
"""Compare current and relay model on bounded synthetic prompts, no user data.

Eight real model requests may incur provider charges. Reports only categories,
timing and chunk counts. These small tasks are not proof of general quality.
"""
import concurrent.futures
import json
import os
import socket
from pathlib import Path
import signal
import time
import urllib.error
import urllib.request

import yaml
import probe_model_stream as common
import probe_from_vps as relay

TOOLS = [{'type': 'function', 'function': {'name': 'weather', 'description': 'Get current weather for a city',
          'parameters': {'type': 'object', 'properties': {'city': {'type': 'string'}}, 'required': ['city']}}}]
LONG = '\n'.join('Record %04d: account group delta has seven blue objects and three green objects, status verified.' % i for i in range(1300))
TASKS = {
    'json': 'فقط یک شیء JSON بدون توضیح برگردان: مقدار n برابر حاصل ۱۱ ضربدر ۱۳ و متن t دقیقاً سلام باشد.',
    'math': 'فقط عدد حاصل را بنویس: ۲۷ ضربدر ۴ به‌علاوه ۵.',
    'tool': 'برای دریافت وضعیت آب و هوای تهران از ابزار weather استفاده کن و حدس نزن.',
    **{f'long{n}': '\n'.join(LONG.splitlines()[:n]) + '\nفقط یک شیء JSON بدون توضیح برگردان: مقدار n برابر حاصل ۱۱ ضربدر ۱۳ و متن t دقیقاً سلام باشد.' for n in (200, 500, 900, 1300)},
}


def passed(task, text, calls):
    if task == 'json' or task.startswith('long'):
        try:
            return json.loads(text.strip()) == {'n': 143, 't': 'سلام'}
        except (ValueError, TypeError):
            return False
    if task == 'math':
        return text.strip().translate(str.maketrans('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789')) == '113'
    try:
        return len(calls) == 1 and calls[0]['name'] == 'weather' and json.loads(calls[0]['arguments']).get('city', '').lower() in ('تهران', 'tehran')
    except (ValueError, TypeError, KeyError, AttributeError):
        return False


def attempt(task, model, origin, token):
    body = {'model': model, 'messages': [{'role': 'user', 'content': TASKS[task]}], 'max_tokens': 1024, 'stream': True}
    if task == 'tool':
        body['tools'], body['tool_choice'] = TOOLS, 'auto'
    req = urllib.request.Request(origin + '/chat/completions', data=json.dumps(body, ensure_ascii=False).encode(), method='POST',
        headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'Accept': 'text/event-stream',
                 'User-Agent': 'Hermes-Model-Relay/1.0'})
    start = time.monotonic()
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), common.NoRedirect())
        with opener.open(req, timeout=60) as response:
            if 'text/event-stream' not in response.headers.get('content-type', '').lower():
                return 'not_stream'
            text, calls, chunks, events, done, first = '', {}, 0, 0, False, None
            for line in iter(lambda: response.readline(131073), b''):
                if len(line) > 131072 or events > 1000 or len(text) > 16000:
                    raise ValueError('Too large')
                if not line.startswith(b'data:'):
                    continue
                raw = line[5:].strip()
                events += 1
                if raw == b'[DONE]':
                    done = True
                    break
                obj = json.loads(raw)
                choices = obj.get('choices') or []
                delta = choices[0].get('delta', {}) if choices else {}
                part = delta.get('content')
                if isinstance(part, str) and part:
                    first = first or time.monotonic()
                    chunks += 1
                    text += part
                for call in delta.get('tool_calls') or []:
                    idx = call.get('index', 0)
                    if not isinstance(idx, int) or not 0 <= idx < 10:
                        raise ValueError('Invalid index')
                    value = calls.setdefault(idx, {'name': '', 'arguments': ''})
                    function = call.get('function') or {}
                    for key in ('name', 'arguments'):
                        part = function.get(key) or ''
                        if not isinstance(part, str) or len(value[key]) + len(part) > 16000:
                            raise ValueError('Invalid tool')
                        if part:
                            first = first or time.monotonic()
                        value[key] += part
        ok = done and passed(task, text, list(calls.values()))
        return ('pass' if ok else 'fail') + '_ms' + str(round((time.monotonic() - start)*1000)) + '_first' + str(round(((first or time.monotonic()) - start)*1000)) + '_chunks' + str(min(chunks, 999))
    except urllib.error.HTTPError as error:
        return 'http' + (str(error.code) if error.code in (400, 401, 403, 404, 408, 422, 429, 500, 502, 503, 504) else 'other')
    except (socket.timeout, TimeoutError):
        return 'timeout'
    except urllib.error.URLError:
        return 'network'
    except OSError as error:
        name = type(error).__name__
        if name in ('ConnectionResetError', 'BrokenPipeError', 'ConnectionAbortedError', 'ConnectionRefusedError', 'RemoteDisconnected', 'SSLError', 'TimeoutError'):
            return 'io_' + name
        return 'io_other'
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, UnicodeError):
        return 'format'


def main():
    home = Path.home()
    cfg = yaml.safe_load((home / '.hermes/config.yaml').read_text(encoding='utf-8'))
    model = cfg.get('model', {})
    if not isinstance(model, dict) or str(model.get('base_url') or model.get('api_base') or '').rstrip('/') != common.ORIGIN or str(model.get('default') or model.get('name') or model.get('model') or '') != 'puta' or not isinstance(model.get('api_key'), str):
        raise ValueError('Unexpected live model')
    direct_token = common.resolve_secret(model['api_key'], home)
    relay_token = relay.load_secret(home / '.config/hermes-model-relay/client-secret')
    routes = {'current': ('puta', common.ORIGIN, direct_token),
              'infercom': ('infercom/gpt-oss-120b', relay.ORIGIN + '/v1', relay_token)}
    def deadline(_signal, _frame):
        print('speed_probe=timeout', flush=True)
        os._exit(1)
    signal.signal(signal.SIGALRM, deadline)
    signal.alarm(180)
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        for task in ('long200', 'long500', 'long900', 'long1300'):
            jobs = {label: pool.submit(attempt, task, *route) for label, route in routes.items()}
            for label, future in jobs.items():
                print('speed_' + task + '_' + label + '=' + future.result(), flush=True)
    signal.alarm(0)
    print('speed_probe=complete', flush=True)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TypeError, AttributeError, UnicodeError, yaml.YAMLError):
        print('speed_probe=failed', flush=True)
        raise SystemExit(1) from None
