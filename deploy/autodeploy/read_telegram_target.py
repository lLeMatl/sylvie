#!/usr/bin/env python3
"""Return one unambiguous authorized private-chat candidate to stdout only.

The Telegram API caller must independently verify the returned chat is private.
Intended for a pinned SSH pipe into a private runner file; never logs IDs.
"""
import os
from pathlib import Path
import re
import stat
import sys


def main():
    try:
        path = Path.home() / '.hermes' / '.env'
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > 2_000_000:
            raise ValueError('Unsafe environment file')
        values = {}
        for line in path.read_text(encoding='utf-8').splitlines():
            match = re.match(r'^\s*(?:export\s+)?(TELEGRAM_HOME_CHANNEL|TELEGRAM_ALLOWED_USERS)\s*=\s*(.*?)\s*$', line)
            if not match:
                continue
            value = match.group(2)
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
                value = value[1:-1]
            values.setdefault(match.group(1), []).append(value)
        home, allowed = values.get('TELEGRAM_HOME_CHANNEL', []), values.get('TELEGRAM_ALLOWED_USERS', [])
        if len(home) > 1 or len(allowed) != 1:
            raise ValueError('Ambiguous target')
        ids = [item.strip() for item in allowed[0].split(',') if item.strip()]
        if not ids or any(not re.fullmatch(r'[1-9][0-9]{0,19}', item) for item in ids):
            raise ValueError('Ambiguous allowed users')
        if home:
            if not re.fullmatch(r'[1-9][0-9]{0,19}', home[0]) or home[0] not in ids:
                raise ValueError('Home chat not explicitly allowed')
            selected = home[0]
        elif len(set(ids)) == 1:
            selected = ids[0]
        else:
            raise ValueError('Ambiguous target')
        sys.stdout.write(selected)
    except (OSError, UnicodeError, ValueError):
        print('No safe, unambiguous authorized Telegram private-chat candidate.', file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == '__main__':
    main()
