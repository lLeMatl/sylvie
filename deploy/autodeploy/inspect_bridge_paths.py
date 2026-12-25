#!/usr/bin/env python3
"""Inspect permissions of fixed deployment directories without emitting paths."""
import os
from pathlib import Path
import stat

home = Path.home().resolve()
paths = {'home': home, 'local': home/'.local', 'share': home/'.local/share', 'config': home/'.config',
         'systemd': home/'.config/systemd', 'user': home/'.config/systemd/user', 'relay': home/'.config/hermes-model-relay'}
for label, path in paths.items():
    try:
        info = path.lstat()
        kind = 'directory' if stat.S_ISDIR(info.st_mode) else 'symlink' if stat.S_ISLNK(info.st_mode) else 'other'
        owner = 'own' if info.st_uid == os.getuid() else 'other'
        mode = format(stat.S_IMODE(info.st_mode), '04o')
        print('bridge_path_' + label + '=' + kind + '_' + owner + '_' + mode)
    except FileNotFoundError:
        print('bridge_path_' + label + '=absent')
