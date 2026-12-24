#!/usr/bin/env python3
"""Compare two model aliases using one fixed synthetic Persian JSON task each.

This makes two potentially billable calls to the existing provider. It prints
only timings and narrow pass/fail categories, never model text or credentials.
A single toy task is not a general quality benchmark.
"""
import json
from pathlib import Path
import signal
import time
import urllib.error
import urllib.request

import yaml
import probe_model_stream as common

PROMPT = 'فقط یک شیء JSON بدون توضیح برگردان: مقدار n برابر حاصل ۱۱ ضربدر ۱۳ و متن t دقیقاً سلام باشد.'
MODELS = {'puta': 'puta', 'flash': 'gemini-3-flash-preview'}


def evaluate(text):
    try:
        value = json.loads(text.strip())
        return isinstance(value, dict) and value.get('n') == 143 and value.get('t') == 'سلام' and len(value) == 2
    except (ValueError, TypeError):
        return False


def attempt(model, token):
    body = json.dumps({'model': model, 'messages': [{'role': 'user', 'content': PROMPT}],
                       'max_tokens': 128, 'stream': True}, ensure_ascii=False).encode('utf-8')
    request = urllib.request.Request(common.ORIGIN + '/chat/completions', data=body, method='POST',
                                     headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json',
                                              'Accept': 'text/event-stream'})
    start, first, content, events = time.monotonic(), None, '', 0
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({}), common.NoRedirect()).open(request, timeout=45) as response:
            if 'text/event-stream' not in response.headers.get('content-type', '').lower():
                return {'http': 'not_stream'}
            for line in iter(lambda: response.readline(131073), b''):
                if len(line) > 131072 or events > 1000:
                    raise ValueError('Oversized response')
                if line.startswith(b'data:'):
                    events += 1
                if line.strip() == b'data: [DONE]':
                    break
                piece = common.parse_event(line)
                if piece:
                    if first is None:
                        first = time.monotonic()
                    content += piece
                    if len(content) > 16000:
                        raise ValueError('Oversized response')
        result = {'http': 'ok', 'schema': 'pass' if evaluate(content) else 'fail' if content else 'no_content'}
        if first is not None:
            result['first_ms'] = round((first - start) * 1000)
            result['total_ms'] = round((time.monotonic() - start) * 1000)
        return result
    except urllib.error.HTTPError as error:
        return {'http': str(error.code) if error.code in (400, 401, 403, 404, 429, 500, 502, 503, 504) else 'other'}


def main():
    home = Path.home()
    config = yaml.safe_load((home / '.hermes/config.yaml').read_text(encoding='utf-8'))
    model = config.get('model', {})
    if (not isinstance(model, dict) or str(model.get('base_url') or model.get('api_base') or '').rstrip('/') != common.ORIGIN
            or str(model.get('default') or model.get('name') or model.get('model') or '') != 'puta'
            or not isinstance(model.get('api_key'), str)):
        raise ValueError('Unexpected route')
    token = common.resolve_secret(model['api_key'], home)
    def deadline(_signum, _frame):
        raise TimeoutError('Comparison deadline')
    signal.signal(signal.SIGALRM, deadline)
    signal.alarm(110)
    try:
        for label, model_id in MODELS.items():
            result = attempt(model_id, token)
            for key, value in result.items():
                print('compare_' + label + '_' + key + '=' + str(value), flush=True)
    finally:
        signal.alarm(0)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, UnicodeError, urllib.error.URLError, yaml.YAMLError):
        print('model_comparison=failed', flush=True)
        raise SystemExit(1) from None
