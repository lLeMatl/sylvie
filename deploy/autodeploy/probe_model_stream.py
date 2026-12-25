#!/usr/bin/env python3
"""Send one short synthetic Persian prompt to the configured model.

Reports only HTTP category, latency and fixed booleans; credentials, response
text, conversation history and arbitrary config values never leave the VPS.
This is a real billable model call on the existing provider, not a gateway turn.
"""
import json
import os
from pathlib import Path
import re
import shlex
import signal
import sys
import time
import urllib.error
import urllib.request

ORIGIN = 'https://ahura.site/v1'
PROMPT = 'به فارسی و در پنج جمله کوتاه، چند راهکار عملی برای صرفه‌جویی در مصرف آب بنویس.'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def extract_literal(raw):
    fields = shlex.split(raw, comments=True, posix=True)
    if len(fields) != 1 or not fields[0] or len(fields[0]) > 4096 or any(c.isspace() for c in fields[0]):
        raise ValueError('Unsupported secret value')
    return fields[0]


def resolve_secret(reference, home):
    match = re.fullmatch(r'\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))', reference.strip())
    if not match:
        raise ValueError('Unsupported secret reference')
    name = match.group(1) or match.group(2)
    values = []
    for path in (home / '.hermes/.env', home / 'sylvie/hermes-agent/.env'):
        try:
            text = path.read_text(encoding='utf-8')
        except FileNotFoundError:
            continue
        pattern = re.compile(r'^\s*(?:export\s+)?' + re.escape(name) + r'\s*=\s*(.*?)\s*$', re.M)
        matches = pattern.findall(text)
        if len(matches) > 1:
            raise ValueError('Ambiguous secret reference')
        if matches:
            values.append(extract_literal(matches[0]))
    if values:
        return values[0]  # user home dotenv has precedence over the project dotenv
    value = os.environ.get(name, '')
    if not value or len(value) > 4096 or any(c.isspace() for c in value):
        raise ValueError('Secret unavailable')
    return value


def parse_event(line):
    if not line.startswith(b'data:'):
        return None
    raw = line[5:].strip()
    if raw == b'[DONE]':
        return ''
    try:
        obj = json.loads(raw)
        choices = obj.get('choices') or []
        text = choices[0].get('delta', {}).get('content') if choices else None
        return text if isinstance(text, str) else None
    except (ValueError, KeyError, TypeError, IndexError):
        return None


def main():
    import yaml
    home = Path.home()
    config = yaml.safe_load((home / '.hermes/config.yaml').read_text(encoding='utf-8'))
    model = config.get('model', {})
    if (not isinstance(model, dict) or str(model.get('base_url') or model.get('api_base') or '').rstrip('/') != ORIGIN
            or str(model.get('default') or model.get('name') or model.get('model') or '') != 'puta'):
        raise ValueError('Unexpected model route')
    reference = model.get('api_key')
    if not isinstance(reference, str):
        raise ValueError('Missing secret reference')
    token = resolve_secret(reference, home)
    body = json.dumps({'model': 'puta', 'messages': [{'role': 'user', 'content': PROMPT}],
                       'max_tokens': 128, 'stream': True}, ensure_ascii=False).encode('utf-8')
    req = urllib.request.Request(ORIGIN + '/chat/completions', data=body,
                                 headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json',
                                          'Accept': 'text/event-stream'}, method='POST')
    def deadline(_signum, _frame):
        raise TimeoutError('Probe timeout')
    signal.signal(signal.SIGALRM, deadline)
    signal.alarm(60)
    start = time.monotonic()
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect()).open(req, timeout=45) as response:
            if response.status != 200:
                print('model_http=other')
                return
            if 'text/event-stream' not in response.headers.get('content-type', '').lower():
                print('stream_support=no')
                return
            text = ''
            first = None
            events = 0
            content_chunks = 0
            for line in iter(lambda: response.readline(131073), b''):
                if len(line) > 131072 or events > 1000:
                    raise ValueError('Oversized response')
                if line.startswith(b'data:'):
                    events += 1
                if line.strip() == b'data: [DONE]':
                    break
                piece = parse_event(line)
                if piece:
                    content_chunks += 1
                    if first is None:
                        first = time.monotonic()
                    text += piece
                    if len(text) > 16000:
                        raise ValueError('Oversized response')
            print('model_http=ok')
            print('stream_support=' + ('yes' if first is not None else 'no'))
            if first is not None:
                print('stream_first_content_ms=' + str(round((first - start) * 1000)))
                print('stream_total_ms=' + str(round((time.monotonic() - start) * 1000)))
                print('stream_content_chunks=' + str(content_chunks))
                print('persian_text=' + ('yes' if re.search(r'[\u0600-\u06ff]', text) else 'no'))
    except urllib.error.HTTPError as error:
        status = error.code
        print('model_http=' + (str(status) if status in (400, 401, 403, 404, 429, 500, 502, 503, 504) else 'other'))
    finally:
        signal.alarm(0)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, UnicodeError, ImportError, urllib.error.URLError):
        print('model_stream_probe=failed')
        raise SystemExit(1) from None
