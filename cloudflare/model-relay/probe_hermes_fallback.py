#!/usr/bin/env python3
"""Exercise Hermes' actual custom fallback resolver with an isolated home.

No live configuration or conversations are loaded. Two real synthetic model
requests may incur provider charges. Output contains only fixed categories.
"""
import json
import os
from pathlib import Path
import re
import stat

ORIGIN = 'https://hermes-model-relay.altiora-ir.workers.dev/v1'
MODEL = 'infercom/gpt-oss-120b'
TOOLS = [{'type': 'function', 'function': {'name': 'weather', 'description': 'Get weather for a city',
          'parameters': {'type': 'object', 'properties': {'city': {'type': 'string'}}, 'required': ['city']}}}]


def main():
    path = Path(os.environ['MODEL_RELAY_SECRET_FILE'])
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
            or info.st_nlink != 1 or path.resolve() != path or info.st_size != 64):
        raise ValueError('Unsafe secret')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as f:
        token = f.read(65).decode('ascii')
    if not re.fullmatch(r'[a-f0-9]{64}', token):
        raise ValueError('Invalid secret')
    from hermes_cli.fallback_config import get_fallback_chain
    from agent.route_binding import resolve_route_entry_client
    if os.environ.get('FALLBACK_READ_LIVE_CONFIG') == '1':
        import yaml
        config_path = Path(os.environ['MODEL_RELAY_CONFIG_FILE'])
        info = config_path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
                or info.st_nlink != 1 or config_path.resolve() != config_path or info.st_size > 2_000_000):
            raise ValueError('Unsafe config')
        with os.fdopen(os.open(config_path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as f:
            config = yaml.safe_load(f.read(2_000_001))
    else:
        config = {'fallback_providers': [{'provider': 'custom', 'model': MODEL, 'base_url': ORIGIN, 'api_key': token}]}
    entries = get_fallback_chain(config)
    if len(entries) != 1:
        raise ValueError('Fallback chain malformed')
    entry = entries[0]
    if entry.get('provider') != 'custom' or entry.get('model') != MODEL or entry.get('base_url', '').rstrip('/') != ORIGIN or entry.get('api_key') != token:
        raise ValueError('Configured fallback does not match')
    route = resolve_route_entry_client(entry, entry['provider'], entry['model'])
    client, model = route.client, route.model
    if client is None or model != MODEL or str(client.base_url).rstrip('/') != ORIGIN or client.api_key != token:
        raise ValueError('Fallback client mismatch')
    print('fallback_resolver=pass', flush=True)
    response = client.chat.completions.create(model=model, max_tokens=1024,
        messages=[{'role': 'user', 'content': 'فقط یک شیء JSON بدون توضیح برگردان: مقدار n برابر حاصل ۱۱ ضربدر ۱۳ و متن t دقیقاً سلام باشد.'}])
    value = json.loads((response.choices[0].message.content or '').strip())
    print('fallback_json=' + ('pass' if value == {'n': 143, 't': 'سلام'} else 'fail'), flush=True)
    response = client.chat.completions.create(model=model, max_tokens=1024, tools=TOOLS, tool_choice='auto',
        messages=[{'role': 'user', 'content': 'برای دریافت وضعیت آب و هوای تهران از ابزار weather استفاده کن و حدس نزن.'}])
    calls = response.choices[0].message.tool_calls or []
    if len(calls) == 1:
        fn = calls[0].function
        args = json.loads(fn.arguments)
        good = fn.name == 'weather' and args.get('city', '').lower() in ('تهران', 'tehran')
    else:
        good = False
    print('fallback_tool=' + ('pass' if good else 'fail'), flush=True)
    if value != {'n': 143, 't': 'سلام'} or not good:
        raise ValueError('Synthetic task failed')
    print('fallback_probe=complete', flush=True)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        status = getattr(error, 'status_code', None)
        if status in (400, 401, 403, 404, 408, 422, 429, 500, 502, 503, 504):
            print('fallback_http=' + str(status), flush=True)
        else:
            name = type(error).__name__
            print('fallback_error=' + (name if name in ('ImportError', 'ModuleNotFoundError', 'ValueError', 'KeyError', 'TypeError', 'AttributeError') else 'other'), flush=True)
            if isinstance(error, ModuleNotFoundError):
                missing = error.name or ''
                allowed = {'agent.route_binding', 'hermes_cli', 'yaml', 'agent', 'openai', 'hermes_time', 'hermes_scope', 'pydantic'}
                print('fallback_missing=' + (missing if missing in allowed else 'other'), flush=True)
        print('fallback_probe=failed', flush=True)
        raise SystemExit(1) from None
