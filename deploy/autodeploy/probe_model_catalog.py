#!/usr/bin/env python3
"""Classify the configured provider's model catalog without emitting its data.

This is an authenticated, read-only GET to the already configured provider.
No user prompts, model IDs or credentials are printed.
"""
import json
from pathlib import Path
import urllib.error
import urllib.request

import yaml
import probe_model_stream as stream

CANDIDATES = ('gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-5', 'gpt-5-mini',
              'gpt-5.1', 'gpt-5.2', 'gpt-5.4', 'gemini-2.5-pro', 'gemini-2.5-flash',
              'gemini-3-pro-preview', 'gemini-3-flash-preview', 'deepseek-chat', 'deepseek-reasoner')
# Probe only fixed public model IDs; never print arbitrary catalog entries.
_MORE = ('gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-nano',
         'gpt-5', 'gpt-5-mini', 'gpt-5-nano', 'gpt-5.1', 'gpt-5.2', 'gpt-5.3', 'gpt-5.4',
         'gpt-5.1-codex', 'gpt-5.2-codex', 'gpt-5.3-codex', 'o3', 'o4-mini',
         'gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro',
         'gemini-3-pro-preview', 'gemini-3-flash-preview', 'gemini-3.1-pro-preview',
         'gemini-3.1-flash-lite-preview', 'deepseek-chat', 'deepseek-reasoner',
         'deepseek-v3', 'deepseek-v3.1', 'deepseek-v3.2', 'deepseek-r1',
         'qwen3-32b', 'qwen3-235b-a22b', 'qwen3-coder', 'qwen3.5-plus')
CANDIDATES += tuple(prefix + name for prefix in ('', 'openai/', 'google/', 'deepseek/', 'qwen/') for name in _MORE)


def classify_catalog(body):
    data = body.get('data') if isinstance(body, dict) else None
    if not isinstance(data, list):
        raise ValueError('Invalid catalog')
    names = [item.get('id', '') for item in data[:500] if isinstance(item, dict) and isinstance(item.get('id'), str)]
    lower = [name.lower() for name in names]
    result = {
        'catalog_models': len(names),
        'catalog_puta': 'yes' if 'puta' in lower else 'no',
        'catalog_gpt': 'yes' if any('gpt-' in name for name in lower) else 'no',
        'catalog_claude': 'yes' if any('claude' in name for name in lower) else 'no',
        'catalog_gemini': 'yes' if any('gemini' in name for name in lower) else 'no',
        'catalog_deepseek': 'yes' if any('deepseek' in name for name in lower) else 'no',
        'catalog_qwen': 'yes' if any('qwen' in name for name in lower) else 'no',
    }
    for index, candidate in enumerate(CANDIDATES):
        result['candidate_' + str(index)] = 'yes' if candidate in lower else 'no'
    return result


def main():
    home = Path.home()
    config = yaml.safe_load((home / '.hermes/config.yaml').read_text(encoding='utf-8'))
    model = config.get('model', {})
    if (not isinstance(model, dict) or str(model.get('base_url') or model.get('api_base') or '').rstrip('/') != stream.ORIGIN
            or str(model.get('default') or model.get('name') or model.get('model') or '') != 'puta'):
        raise ValueError('Unexpected provider')
    reference = model.get('api_key')
    if not isinstance(reference, str):
        raise ValueError('Missing secret reference')
    token = stream.resolve_secret(reference, home)
    request = urllib.request.Request(stream.ORIGIN + '/models', headers={'Authorization': 'Bearer ' + token}, method='GET')
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({}), stream.NoRedirect()).open(request, timeout=20) as response:
            raw = response.read(1048577)
            if len(raw) > 1048576:
                raise ValueError('Oversized response')
            data = json.loads(raw)
    except urllib.error.HTTPError as error:
        code = error.code
        print('catalog_http=' + (str(code) if code in (400, 401, 403, 404, 429, 500, 502, 503, 504) else 'other'))
        return
    print('catalog_http=ok')
    for key, value in classify_catalog(data).items():
        print(key + '=' + str(value))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, UnicodeError, urllib.error.URLError, yaml.YAMLError):
        print('catalog_probe=failed')
        raise SystemExit(1) from None
