#!/usr/bin/env python3
"""Emit fixed classifications from a private candidate build log, never log text."""
import os
from pathlib import Path
import re
import stat
import sys

PATTERNS = {
    'probe_failed': r'Candidate adapter preflight failed',
    'module_missing': r'ModuleNotFoundError|No module named',
    'import_error': r'ImportError',
    'permission_error': r'PermissionError|permission denied',
    'dependency_error': r'failed to download|could not download|failed to resolve|no solution found',
    'traceback': r'Traceback \(most recent call last\)',
    'launcher_missing': r'no managed interpreter|launcher.*missing',
    'network_error': r'networkerror|connecterror|connection timed out',
}


def classify(text):
    return {key: bool(re.search(pattern, text, re.I)) for key, pattern in PATTERNS.items()}


def main():
    if len(sys.argv) != 3 or not re.fullmatch(r'[a-f0-9]{40}', sys.argv[1]) or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[2]):
        raise ValueError('Invalid candidate')
    base = Path.home() / '.local/share/hermes-relay-candidates'
    stage = base / (sys.argv[1] + '-' + sys.argv[2])
    path = stage / 'setup.log'
    info = path.lstat()
    if stage.is_symlink() or not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError('Unsafe candidate log')
    with path.open('rb') as f:
        f.seek(max(0, info.st_size - 5_000_000))
        text = f.read(5_000_000).decode('utf-8', 'replace')
    for key, value in classify(text).items():
        print(key + '=' + ('yes' if value else 'no'))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError):
        print('Candidate diagnostics unavailable; details suppressed.', file=sys.stderr)
        raise SystemExit(1) from None
