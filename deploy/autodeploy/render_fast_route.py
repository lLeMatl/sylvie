#!/usr/bin/env python3
"""Render a narrow, reversible model-route change without altering other YAML."""
import json
import re
import yaml

OLD_ORIGIN = 'https://ahura.site/v1'
NEW_ORIGIN = 'http://127.0.0.1:18517/v1'
NEW_MODEL = 'kitani/qwen-27b'
OLD_FALLBACK = 'https://hermes-model-relay.altiora-ir.workers.dev/v1'

class UniqueLoader(yaml.SafeLoader):
    pass

def unique_mapping(loader, node, deep=False):
    result = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        if key in result:
            raise ValueError('Duplicate YAML key')
        result[key] = loader.construct_object(value_node, deep=deep)
    return result

UniqueLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, unique_mapping)

def parse(raw):
    value = yaml.load(raw.decode('utf-8'), Loader=UniqueLoader)
    if not isinstance(value, dict):
        raise ValueError('Expected mapping')
    return value

def mapping(node):
    if not isinstance(node, yaml.MappingNode):
        raise ValueError('Expected mapping node')
    result = {}
    for key, value in node.value:
        if not isinstance(key, yaml.ScalarNode) or key.value in result:
            raise ValueError('Invalid key')
        result[key.value] = value
    return result

def render(raw, relay_token):
    if not isinstance(raw, bytes) or not re.fullmatch(r'[a-f0-9]{64}', relay_token):
        raise ValueError('Invalid input')
    old = parse(raw)
    model = old.get('model')
    if not isinstance(model, dict) or model.get('provider') != 'custom':
        raise ValueError('Unexpected model')
    model_keys = [name for name in ('default', 'name', 'model') if name in model]
    url_keys = [name for name in ('base_url', 'api_base') if name in model]
    if len(model_keys) != 1 or len(url_keys) != 1 or model[model_keys[0]] != 'puta' or str(model[url_keys[0]]).rstrip('/') != OLD_ORIGIN:
        raise ValueError('Unexpected current route')
    reference = model.get('api_key')
    match = re.fullmatch(r'\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))', reference or '')
    if not match:
        raise ValueError('Expected an existing key reference')
    key_env = match.group(1) or match.group(2)
    chain = old.get('fallback_providers')
    if (old.get('fallback_model') is not None or not isinstance(chain, list) or len(chain) != 1
            or not isinstance(chain[0], dict) or chain[0].get('provider') != 'custom'
            or chain[0].get('model') != 'infercom/gpt-oss-120b' or chain[0].get('base_url', '').rstrip('/') != OLD_FALLBACK
            or chain[0].get('api_key') != relay_token or set(chain[0]) != {'provider', 'model', 'base_url', 'api_key'}):
        raise ValueError('Unexpected existing fallback')
    new_fallback = [{'provider': 'custom', 'model': 'puta', 'base_url': OLD_ORIGIN, 'key_env': key_env}]
    text = raw.decode('utf-8')
    root = mapping(yaml.compose(text, Loader=UniqueLoader))
    model_node = mapping(root['model'])
    replacements = [(model_node[model_keys[0]], NEW_MODEL), (model_node[url_keys[0]], NEW_ORIGIN),
                    (model_node['api_key'], relay_token), (root['fallback_providers'], new_fallback)]
    spans = [(node.start_mark.index, node.end_mark.index, json.dumps(value, ensure_ascii=False)) for node, value in replacements]
    for start, end, value in sorted(spans, reverse=True):
        text = text[:start] + value + text[end:]
    updated = text.encode('utf-8')
    expected = dict(old)
    expected['model'] = dict(model, **{model_keys[0]: NEW_MODEL, url_keys[0]: NEW_ORIGIN, 'api_key': relay_token})
    expected['fallback_providers'] = new_fallback
    if parse(updated) != expected:
        raise ValueError('Config preservation failed')
    return updated
