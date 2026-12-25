#!/usr/bin/env python3
"""Append a model-scoped idle timeout without rewriting the existing config."""
import copy
import re
import render_fast_route as config

MODEL='kitani/qwen-27b'
BRIDGE='http://127.0.0.1:18518/v1'
SECONDS=60


def render(raw, token):
    if not isinstance(raw, bytes) or not re.fullmatch(r'[a-f0-9]{64}', token):
        raise ValueError('Invalid input')
    original=config.parse(raw)
    model=original.get('model')
    if not isinstance(model,dict) or model.get('provider')!='custom' or model.get('api_key')!=token:
        raise ValueError('Unexpected primary')
    names=[key for key in ('default','name','model') if key in model]
    urls=[key for key in ('base_url','api_base') if key in model]
    fallback=original.get('fallback_providers')
    if (len(names)!=1 or model[names[0]]!=MODEL or len(urls)!=1 or model[urls[0]]!=BRIDGE
            or original.get('fallback_model') is not None or not isinstance(fallback,list) or len(fallback)!=1
            or not isinstance(fallback[0],dict) or fallback[0].get('provider')!='custom'
            or fallback[0].get('model')!='puta' or fallback[0].get('base_url','').rstrip('/')!='https://ahura.site/v1'
            or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', fallback[0].get('key_env',''))
            or 'providers' in original):
        raise ValueError('Unexpected existing configuration')
    text=raw.decode('utf-8')
    # A document terminator or multiple documents would make appended YAML ambiguous.
    if re.search(r'(?m)^\.\.\.\s*(?:#.*)?$',text): raise ValueError('YAML document terminator')
    if not text.endswith('\n'): text+='\n'
    text+='\nproviders:\n  custom:\n    models:\n      "kitani/qwen-27b":\n        stale_timeout_seconds: 60\n'
    updated=text.encode('utf-8')
    expected=copy.deepcopy(original)
    expected['providers']={'custom':{'models':{MODEL:{'stale_timeout_seconds':SECONDS}}}}
    if config.parse(updated)!=expected: raise ValueError('Unexpected change')
    return updated
