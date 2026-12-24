#!/usr/bin/env python3
"""Count fixed classes of recent gateway provider errors; never emit logs."""
import os
from pathlib import Path
import re
import subprocess

# Do not mistake an api.telegram.org timeout for a model-provider failure.
CONTEXT = re.compile(r'\b(?:provider|model|completion|openai)\b', re.I)
FAILURE = re.compile(r'error|failed|failure|unauthorized|timeout|timed out|exception', re.I)
PATTERNS = {
    'warmup_nonfatal': r'model.context warm.up failed',
    'agent_turn_failed': r'agent turn (?:failed|ended partially)',
    'auth': r'\b401\b|unauthorized|invalid.api.key|incorrect.api.key|authentication.error',
    'forbidden': r'\b403\b|forbidden|permission.denied',
    'rate_limit': r'\b429\b|rate.limit|quota.exceeded',
    'server_error': r'\b50[0234]\b|internal.server.error|service.unavailable',
    'not_found': r'\b404\b|model.not.found|unknown.model',
    'timeout': r'timed?\s*out|timeout',
    'connection': r'connection.error|connecterror|connection.refused|network.error',
    'bad_request': r'\b400\b|bad.request|invalid.request',
}


def classify(text):
    result = {name: 0 for name in PATTERNS}
    result['provider_error_lines'] = 0
    result['other_provider_error'] = 0
    for line in text.splitlines():
        is_candidate = bool(CONTEXT.search(line) and FAILURE.search(line))
        if is_candidate:
            result['provider_error_lines'] += 1
        matched = False
        for name, regex in PATTERNS.items():
            if (is_candidate or name in ('warmup_nonfatal', 'agent_turn_failed')) and re.search(regex, line, re.I):
                result[name] += 1
                matched = True
        if is_candidate and not matched:
            result['other_provider_error'] += 1
    return result


def main():
    runtime = '/run/user/' + str(os.getuid())
    if Path(runtime, 'bus').exists():
        os.environ.setdefault('XDG_RUNTIME_DIR', runtime)
        os.environ.setdefault('DBUS_SESSION_BUS_ADDRESS', 'unix:path=' + runtime + '/bus')
    result = subprocess.run(['journalctl', '--user', '--unit', 'hermes-gateway.service', '--since=-24 hours',
                             '--lines=3000', '--no-pager', '--output=cat', '--quiet'],
                            capture_output=True, text=True, timeout=30, env=os.environ.copy())
    if result.returncode:
        raise ValueError('Journal unavailable')
    for key, count in classify(result.stdout).items():
        print('provider_' + key + '=' + str(count))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError):
        print('provider_diagnostic_failed=yes')
        raise SystemExit(1) from None
