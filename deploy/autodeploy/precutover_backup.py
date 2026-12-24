#!/usr/bin/env python3
"""Create a private full Hermes backup; never stop the gateway or print data.

The archive is intentionally retained and unencrypted on the VPS. It can
contain all user credentials and data. This is not a restore test.
"""
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import zipfile


def command(args, **kwargs):
    return subprocess.run(args, capture_output=True, timeout=kwargs.pop('timeout', 60), **kwargs)


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[1]):
        raise ValueError('Invalid run')
    home = Path.home().resolve()
    agent = home / 'sylvie/hermes-agent'
    hermes_home = home / '.hermes'
    launcher = agent / '.hermes/bin/hermes'
    if launcher.is_symlink() or not launcher.is_file() or not os.access(launcher, os.X_OK):
        raise ValueError('Unexpected launcher')
    if hermes_home.is_symlink() or not hermes_home.is_dir() or hermes_home.resolve() != hermes_home:
        raise ValueError('Unexpected Hermes home')
    env = {'HOME': str(home), 'PATH': '/usr/local/bin:/usr/bin:/bin', 'LANG': 'C.UTF-8',
           'HERMES_HOME': str(hermes_home), 'PYTHONDONTWRITEBYTECODE': '1'}
    runtime = '/run/user/' + str(os.getuid())
    if Path(runtime, 'bus').exists():
        env['XDG_RUNTIME_DIR'] = runtime
        env['DBUS_SESSION_BUS_ADDRESS'] = 'unix:path=' + runtime + '/bus'
    def active():
        return command(['systemctl', '--user', 'is-active', '--quiet', 'hermes-gateway.service'], env=env).returncode == 0
    if not active():
        raise ValueError('Gateway inactive')
    # Upper-bound local home contents, rather than risk filling the disk.
    # External provider files may still lie elsewhere: leave a large reserve.
    size = command(['du', '--bytes', '--summarize', '--count-links', '--', str(home)], env=env, timeout=180)
    if size.returncode or not size.stdout.split():
        raise ValueError('Cannot estimate data size')
    used = int(size.stdout.split()[0])
    free = shutil.disk_usage(home).free
    # Allow room for both the ZIP and SQLite staging copies, plus a reserve;
    # this is conservative but cannot prevent other processes consuming space.
    if free < 2 * used + 4 * 1024**3:
        raise ValueError('Insufficient reserve')
    print('backup_space=sufficient', flush=True)
    os.umask(0o077)
    for parent in (home / '.local', home / '.local/share'):
        info = parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or parent.resolve() != parent:
            raise ValueError('Unsafe backup parent')
    base = home / '.local/share/hermes-relay-backups'
    base.mkdir(mode=0o700, exist_ok=True)
    info = base.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or base.resolve() != base:
        raise ValueError('Unsafe backup directory')
    archive = base / ('pre-cutover-' + sys.argv[1] + '.zip')
    if archive.exists() or archive.is_symlink():
        raise ValueError('Archive already exists')
    print('backup_phase=started', flush=True)
    result = command([str(launcher), 'backup', '--output', str(archive), '--keep', '0'], env=env, cwd=agent, timeout=1200)
    if result.returncode:
        raise ValueError('Backup command failed')
    info = archive.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or not info.st_size:
        raise ValueError('Unsafe archive')
    with zipfile.ZipFile(archive) as data:
        if data.testzip() is not None:
            raise ValueError('Corrupt archive')
        names = {Path(x.filename).name for x in data.infolist() if not x.is_dir()}
        if not {'.env', 'config.yaml'} <= names:
            raise ValueError('Required configuration absent')
        if (hermes_home / 'state.db').is_file() and 'state.db' not in names:
            raise ValueError('State database absent')
    print('backup_archive=verified', flush=True)
    if not active():
        raise ValueError('Gateway inactive after backup')
    print('original_gateway_still_active=yes', flush=True)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, UnicodeError, zipfile.BadZipFile, subprocess.SubprocessError):
        print('backup_failed=yes', flush=True)
        raise SystemExit(1) from None
