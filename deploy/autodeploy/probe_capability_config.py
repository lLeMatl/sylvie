#!/usr/bin/env python3
"""Check config selection and approval rules in an isolated gateway-mapped runtime."""
import copy

try:
    from hermes_cli.config import load_config_readonly
    from tools.toolsets import _get_platform_tools, _select_tool_names
    from approval.tool_policy import evaluate_tool_policy

    cfg = load_config_readonly()
    baseline = copy.deepcopy(cfg)
    baseline.pop('platform_toolsets', None)
    baseline.pop('approvals', None)
    before = _get_platform_tools(baseline, 'telegram')
    after = _get_platform_tools(cfg, 'telegram')
    if not before <= after or not {'video', 'video_gen', 'x_search', 'kanban'} <= after:
        raise ValueError('Telegram toolset selection')
    before_tools = _select_tool_names(sorted(before), None, True)
    after_tools = _select_tool_names(sorted(after), None, True)
    if not before_tools <= after_tools or not {'video_analyze', 'video_generate', 'x_search'} <= after_tools:
        raise ValueError('Telegram tool selection')
    for name in ('terminal', 'process_manage', 'write_file', 'patch', 'execute_code',
                 'browser_exec', 'browser_cdp', 'browser_dialog', 'browser_vault', 'computer_use',
                 'skill_manage', 'cronjob_manage', 'delegate_task', 'send_message', 'image_generate',
                 'video_generate', 'xai_video_edit', 'xai_video_extend', 'vision_analyze', 'video_analyze',
                 'x_search', 'kanban_create', 'kanban_list'):
        if evaluate_tool_policy(name, {})[0] != 'ask':
            raise ValueError('Missing human approval')
    for name in ('read_file', 'web_search', 'skills_list'):
        if evaluate_tool_policy(name, {})[0] is not None:
            raise ValueError('Unexpected read-only restriction')
    approvals = cfg.get('approvals') or {}
    if any(approvals.get(k) != v for k, v in (
            ('mode', 'manual'), ('cron_mode', 'deny'), ('single_query_mode', 'deny'), ('unattended_mode', 'deny'))):
        raise ValueError('Approval mode')
    print('capability_probe=pass', flush=True)
except Exception:
    print('capability_probe=failed', flush=True)
    raise SystemExit(1) from None
