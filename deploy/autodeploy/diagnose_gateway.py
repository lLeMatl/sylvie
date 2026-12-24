#!/usr/bin/env python3
"""Classify recent user-gateway diagnostics locally without exposing log text.

No network calls, messages, polling or writes. Counts are bounded and only
fixed field names and integers/known states are emitted. Journal messages,
arguments, file names, configuration and exception text never leave the VPS.
"""
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

# Match diagnostic phrases rather than reporting arbitrary journal content.
PATTERNS = {
    'connect_attempt': r'connecting to telegram \(attempt',
    'connected_polling': r'connected to telegram \(polling mode\)',
    'connected_webhook': r'connected to telegram \(webhook mode\)',
    'connect_failed': r'failed to connect to telegram',
    'poll_error': r'telegram polling (?:error|reconnect failed)',
    'poll_progress': r'telegram polling .*getupdates progressing',
    'poll_conflict': r'(?:getupdates|polling).*(?:conflict|terminated by other|409)',
    'telegram_network': r'(?:telegram|httpx|getupdates).*(?:networkerror|connecterror|timed?\s*out|timeout|connection refused)',
    'unauthorized': r'unauthorized user',
    'agent_failed': r'agent turn (?:failed|ended partially)',
    'model_error': r'(?:model|provider|completion|api).*(?:failed|error|unauthorized|timed?\s*out)',
    'dependency_error': r'(?:modulenotfounderror|importerror|no module named)',
}


def classify(text):
    lines = text.splitlines()
    counts = {key: 0 for key in PATTERNS}
    for line in lines:
        for key, pattern in PATTERNS.items():
            if re.search(pattern, line, re.IGNORECASE):
                counts[key] += 1
    return counts


def run(*args):
    return subprocess.run(args, capture_output=True, text=True, timeout=30, env=os.environ.copy())


def main():
    runtime = '/run/user/' + str(os.getuid())
    if Path(runtime, 'bus').exists():
        os.environ.setdefault('XDG_RUNTIME_DIR', runtime)
        os.environ.setdefault('DBUS_SESSION_BUS_ADDRESS', 'unix:path=' + runtime + '/bus')
    unit = 'hermes-gateway.service'
    active = run('systemctl', '--user', 'is-active', '--quiet', unit)
    print('gateway_active=' + ('yes' if active.returncode == 0 else 'no'))
    result = run('journalctl', '--user', '--unit', unit, '--since=-24 hours', '--lines=3000', '--no-pager', '--output=cat', '--quiet')
    if result.returncode:
        print('journal_available=no')
        return
    print('journal_available=yes')
    for key, count in classify(result.stdout).items():
        print('journal_' + key + '=' + str(count))
    # Only compare against four fixed, public repository paths; the name or
    # contents of any other modified file is never reported.
    repo = Path.home() / 'sylvie'
    os.environ['GIT_OPTIONAL_LOCKS'] = '0'
    os.environ['GIT_CONFIG_COUNT'] = '1'
    os.environ['GIT_CONFIG_KEY_0'] = 'core.fsmonitor'
    os.environ['GIT_CONFIG_VALUE_0'] = 'false'
    names = run('git', '-C', str(repo), 'diff', '--name-only', '-z', 'HEAD', '--')
    known = {
        'adapter': 'hermes-agent/plugins/platforms/telegram/adapter.py',
        'sender': 'hermes-agent/plugins/platforms/telegram/standalone.py',
        'network': 'hermes-agent/plugins/platforms/telegram/telegram_network.py',
        'local_policy': 'hermes-agent/terminal_backends/local_env_policy.py',
    }
    changed = set(names.stdout.split('\0')) if names.returncode == 0 else None
    for key, path in known.items():
        print('modified_' + key + '=' + ('unknown' if changed is None else ('yes' if path in changed else 'no')))
    try:
        free = shutil.disk_usage(Path.home()).free
        print('staging_disk_space=' + ('sufficient' if free >= 6 * 1024**3 else 'insufficient'))
    except OSError:
        print('staging_disk_space=unknown')
    project_env = repo / 'hermes-agent/.env'
    print('project_env_present=' + ('yes' if project_env.exists() else 'no'))


if __name__ == '__main__':
    try:
        main()
    except (OSError, subprocess.TimeoutExpired, UnicodeError):
        print('Gateway diagnostics unavailable; no log content was emitted.', file=sys.stderr)
        raise SystemExit(1) from None
