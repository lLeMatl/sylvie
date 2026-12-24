#!/usr/bin/env python3
"""Read the private staged relay secret to stdout for a pinned SSH pipe only."""
import os
from pathlib import Path
import re
import stat
import sys


def main():
    try:
        path = Path.home() / '.config/hermes-telegram-relay/relay-secret'
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > 128:
            raise ValueError('Unsafe secret file')
        value = path.read_bytes()
        if not re.fullmatch(rb'[A-Za-z0-9_-]{32,128}', value):
            raise ValueError('Invalid secret file')
        sys.stdout.buffer.write(value)
    except (OSError, ValueError):
        print('Cannot read a secure staged relay secret.', file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == '__main__':
    main()
