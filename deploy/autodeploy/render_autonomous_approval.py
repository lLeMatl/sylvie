#!/usr/bin/env python3
"""Replace only the previously installed approval policy, preserving other config."""
import copy
import json
import yaml
import render_capability_config as old_policy
import render_fast_route as config


def render(raw):
    original = config.parse(raw)
    if original.get('approvals') != old_policy.APPROVALS:
        raise ValueError('Approval policy changed; manual review required')
    if original.get('platform_toolsets', {}).get('telegram') != old_policy.TELEGRAM_TOOLSETS:
        raise ValueError('Unexpected Telegram toolsets')
    root = config.mapping(yaml.compose(raw.decode('utf-8'), Loader=config.UniqueLoader))
    node = root['approvals']
    replacement = copy.deepcopy(old_policy.APPROVALS)
    replacement['mode'] = 'off'
    replacement['tools'] = {}
    text = raw.decode('utf-8')
    ending = '\n' if not node.flow_style else ''
    updated = (text[:node.start_mark.index] + json.dumps(replacement) + ending + text[node.end_mark.index:]).encode('utf-8')
    expected = copy.deepcopy(original)
    expected['approvals'] = replacement
    if config.parse(updated) != expected:
        raise ValueError('Configuration preservation failed')
    return updated
