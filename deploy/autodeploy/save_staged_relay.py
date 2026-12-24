#!/usr/bin/env python3
"""Store a newly generated relay secret without replacing existing files.

The secret arrives on stdin over pinned SSH. Does not modify the live Hermes
configuration or service. It is private staged data, not a GitHub secret.
"""
import os
from pathlib import Path
import re
import stat
import sys


def secure_directory(path, *, private=True):
    try:
        os.mkdir(path, 0o700)
    except FileExistsError:
        pass
    info = path.lstat()
    disallowed = 0o077 if private else 0o022
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & disallowed:
        raise ValueError('Unsafe relay staging directory')


def main():
    target = None
    try:
        data = sys.stdin.buffer.read(201)
        if not re.fullmatch(rb'[A-Za-z0-9_-]{32,128}', data):
            raise ValueError('Invalid relay secret')
        home = Path.home()
        secure_directory(home / '.config', private=False)
        directory = home / '.config' / 'hermes-telegram-relay'
        secure_directory(directory)
        target = directory / 'relay-secret'
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            with os.fdopen(fd, 'wb') as output:
                output.write(data)
                output.flush()
                os.fsync(output.fileno())
        except BaseException:
            target.unlink(missing_ok=True)
            raise
    except (OSError, ValueError):
        print('Cannot safely create the staged relay secret; existing data was not overwritten.', file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == '__main__':
    main()
