#!/usr/bin/env python3
"""Validate prospective primary and fallback through Hermes' real route resolver.

Reads private JSON from stdin and prints only fixed pass/fail categories. Uses a
separate empty home and synthetic requests, not user conversations.
"""
import json
import os
import re
import sys


def main():
    data = json.loads(sys.stdin.read(20000))
    if not isinstance(data, dict) or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', data.get('key_env', '')):
        raise ValueError('Invalid input')
    if not re.fullmatch(r'[a-f0-9]{64}', data.get('relay_token', '')) or not isinstance(data.get('old_token'), str) or not data['old_token']:
        raise ValueError('Invalid credentials')
    os.environ[data['key_env']] = data['old_token']
    from agent.route_binding import resolve_route_entry_client
    from hermes_cli.fallback_config import get_fallback_chain, resolve_entry_api_key
    fallback = {'provider':'custom', 'model':'puta', 'base_url':'https://ahura.site/v1', 'key_env':data['key_env']}
    chain = get_fallback_chain({'fallback_providers':[fallback]})
    if len(chain) != 1 or resolve_entry_api_key(chain[0]) != data['old_token']:
        raise ValueError('Fallback secret resolution failed')
    entries = [('primary', {'provider':'custom', 'model':'kitani/qwen-27b', 'base_url':'http://127.0.0.1:18517/v1', 'api_key':data['relay_token']}),
               ('fallback', chain[0])]
    for label, entry in entries:
        route = resolve_route_entry_client(entry, entry['provider'], entry['model'])
        if route.client is None or route.model != entry['model'] or str(route.client.base_url).rstrip('/') != entry['base_url']:
            raise ValueError('Route resolution failed')
        client = route.client.with_options(timeout=45.0, max_retries=0)
        response = client.chat.completions.create(model=route.model, max_tokens=1024, stream=True,
            messages=[{'role':'user','content':'فقط یک شیء JSON بدون توضیح برگردان: مقدار n برابر حاصل ۱۱ ضربدر ۱۳ و متن t دقیقاً سلام باشد.'}])
        text = ''.join((chunk.choices[0].delta.content or '') for chunk in response if chunk.choices)
        if json.loads(text.strip()) != {'n':143, 't':'سلام'}:
            raise ValueError('Synthetic task failed')
        print('switch_' + label + '=pass', flush=True)
    print('switch_preflight=pass', flush=True)

if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        status = getattr(error, 'status_code', None)
        if status in (400, 401, 403, 404, 408, 413, 422, 429, 500, 502, 503, 504):
            print('switch_probe=http' + str(status), flush=True)
        else:
            print('switch_probe=failed', flush=True)
        raise SystemExit(1) from None
