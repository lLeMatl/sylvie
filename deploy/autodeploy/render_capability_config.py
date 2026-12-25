#!/usr/bin/env python3
"""Prepare a narrow Telegram toolset opt-in with human approval on sensitive tools.

This does not install software, connect external accounts, override skill
revocations, or imply that a selected tool's provider or runtime is available.
"""
import copy
import re
import yaml
import render_fast_route as config

TELEGRAM_TOOLSETS = ['hermes-telegram', 'video', 'video_gen', 'x_search', 'kanban']
SENSITIVE_TOOLS = (
    'terminal', 'process_manage', 'write_file', 'patch', 'execute_code',
    'browser_exec', 'browser_cdp', 'browser_dialog', 'browser_vault', 'computer_use',
    'skill_manage', 'cronjob_manage', 'delegate_task', 'send_message',
    'image_generate', 'video_generate', 'xai_video_edit', 'xai_video_extend',
    'vision_analyze', 'video_analyze', 'x_search', 'kanban_*',
)
APPROVALS = {
    'mode': 'manual', 'cron_mode': 'deny', 'single_query_mode': 'deny', 'unattended_mode': 'deny',
    'tools': {name: 'ask' for name in SENSITIVE_TOOLS},
}


def render(raw: bytes, token: str) -> bytes:
    if not isinstance(raw, bytes) or not isinstance(token, str) or not re.fullmatch(r'[a-f0-9]{64}', token):
        raise ValueError('Invalid input')
    original = config.parse(raw)
    model = original.get('model')
    if (not isinstance(model, dict) or model.get('provider') != 'custom'
            or model.get('default') != 'kitani/qwen-27b'
            or str(model.get('base_url', '')).rstrip('/') != 'http://127.0.0.1:18518/v1'
            or model.get('api_key') != token):
        raise ValueError('Unexpected primary')
    if 'platform_toolsets' in original or 'approvals' in original:
        raise ValueError('Existing configuration requires manual review')
    agent = original.get('agent') or {}
    if not isinstance(agent, dict) or agent.get('disabled_toolsets'):
        raise ValueError('Existing tool restrictions require manual review')
    skills = original.get('skills') or {}
    if not isinstance(skills, dict) or skills.get('disabled') or skills.get('platform_disabled'):
        raise ValueError('Existing skill restrictions require manual review')
    text = raw.decode('utf-8')
    if re.search(r'(?m)^\.\.\.\s*(?:#.*)?$', text):
        raise ValueError('YAML document terminator')
    if not text.endswith('\n'):
        text += '\n'
    additions = {'platform_toolsets': {'telegram': TELEGRAM_TOOLSETS}, 'approvals': APPROVALS}
    text += '\n' + yaml.safe_dump(additions, sort_keys=False, allow_unicode=True)
    updated = text.encode('utf-8')
    expected = copy.deepcopy(original)
    expected.update(copy.deepcopy(additions))
    if config.parse(updated) != expected:
        raise ValueError('Configuration preservation failed')
    return updated
