#!/usr/bin/env python3
"""Read a literal Telegram token from the default Hermes home to stdout only.

Intended to run over a pinned SSH connection with stdout redirected to a
private file. Never prints a credential or its value in errors.
"""
import os
from pathlib import Path
import re
import stat
import sys


def read_env(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > 2_000_000:
        raise ValueError('Unsafe Hermes environment file')
    return path.read_text(encoding='utf-8').splitlines()


def literal_values(lines, key):
    values = []
    for line in lines:
        match = re.match(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$', line)
        if not match or match.group(1) != key:
            continue
        value = match.group(2)
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
            value = value[1:-1]
        values.append(value)
    return values


def main():
    try:
        values = literal_values(read_env(Path.home() / '.hermes' / '.env'), 'TELEGRAM_BOT_TOKEN')
        if len(values) != 1 or not re.fullmatch(r'[0-9]+:[A-Za-z0-9_-]+', values[0]) or values[0] == '0:relay':
            raise ValueError('No unambiguous literal Telegram bot token')
        sys.stdout.write(values[0])
    except (OSError, UnicodeError, ValueError):
        print('Cannot read a secure, unambiguous literal Telegram bot token.', file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == '__main__':
    main()
