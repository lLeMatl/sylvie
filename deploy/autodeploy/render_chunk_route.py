#!/usr/bin/env python3
"""Change only the known fast bridge URL in an existing private YAML config."""
import copy
import json
import re
import yaml
import render_fast_route as base

OLD = 'http://127.0.0.1:18517/v1'
NEW = 'http://127.0.0.1:18518/v1'


def render(raw, token):
    if not isinstance(raw, bytes) or not re.fullmatch(r'[a-f0-9]{64}', token):
        raise ValueError('Invalid input')
    original = base.parse(raw)
    model = original.get('model')
    if not isinstance(model, dict) or model.get('provider') != 'custom' or model.get('api_key') != token:
        raise ValueError('Unexpected primary')
    models = [key for key in ('default', 'name', 'model') if key in model]
    urls = [key for key in ('base_url', 'api_base') if key in model]
    fallback = original.get('fallback_providers')
    if (len(models) != 1 or model[models[0]] != 'kitani/qwen-27b' or len(urls) != 1
            or model[urls[0]] != OLD or original.get('fallback_model') is not None
            or not isinstance(fallback, list) or len(fallback) != 1 or not isinstance(fallback[0], dict)
            or fallback[0].get('provider') != 'custom' or fallback[0].get('model') != 'puta'
            or fallback[0].get('base_url', '').rstrip('/') != 'https://ahura.site/v1'
            or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', fallback[0].get('key_env', ''))):
        raise ValueError('Unexpected route')
    text = raw.decode('utf-8')
    root = base.mapping(yaml.compose(text, Loader=base.UniqueLoader))
    node = base.mapping(root['model'])[urls[0]]
    text = text[:node.start_mark.index] + json.dumps(NEW) + text[node.end_mark.index:]
    updated = text.encode('utf-8')
    expected = copy.deepcopy(original)
    expected['model'][urls[0]] = NEW
    if base.parse(updated) != expected:
        raise ValueError('Unexpected config change')
    return updated
