#!/usr/bin/env python3
"""Check decisions without executing commands or contacting Telegram."""
try:
    from approval.context import _get_approval_mode
    from approval.tool_policy import evaluate_tool_policy
    from approval.gate import check_all_command_guards, check_execute_code_guard
    if _get_approval_mode() != 'off': raise ValueError('Mode')
    for name in ('terminal', 'browser_exec', 'execute_code', 'send_message', 'write_file', 'cronjob_manage'):
        if evaluate_tool_policy(name, {})[0] is not None: raise ValueError('Tool policy')
    if not check_all_command_guards('rm -rf /tmp/hermes-approval-probe', 'local')['approved']:
        raise ValueError('Bypass')
    if check_all_command_guards('rm -rf /', 'local')['approved']:
        raise ValueError('Hardline')
    if not check_execute_code_guard('pass', 'local')['approved']:
        raise ValueError('Code gate')
    print('autonomous_probe=pass')
except Exception:
    print('autonomous_probe=failed')
    raise SystemExit(1) from None
