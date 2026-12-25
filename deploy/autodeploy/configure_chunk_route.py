#!/usr/bin/env python3
"""Switch the fast route to the staged bridge without restarting a service."""
import fcntl
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys

import render_chunk_route as renderer
import transaction_files as files


def check_services():
    runtime = '/run/user/' + str(os.getuid())
    env = dict(os.environ, XDG_RUNTIME_DIR=runtime, DBUS_SESSION_BUS_ADDRESS='unix:path=' + runtime + '/bus')
    for command, service in [('is-active', 'hermes-gateway.service'),
                             ('is-active', 'hermes-model-compression.service'),
                             ('is-active', 'hermes-model-chunk.service'),
                             ('is-enabled', 'hermes-model-chunk.service')]:
        result = subprocess.run(['systemctl', '--user', command, '--quiet', service], env=env, capture_output=True, timeout=15)
        if result.returncode: raise ValueError('Service unavailable')
    for port in (18517, 18518):
        with socket.create_connection(('127.0.0.1', port), timeout=3): pass


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[1]): raise ValueError('Run id')
    home = Path.home().resolve()
    relay = home/'.config/hermes-model-relay'
    root = relay/'switches'
    files._private_dir(relay); files._private_dir(root)
    fd = os.open(root/'lock', os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_nlink != 1:
            raise ValueError('Lock')
        fcntl.flock(fd, fcntl.LOCK_EX)
        check_services()
        secret, _ = files._read_file(relay/'client-secret', private=True)
        token = secret.decode('ascii')
        target = home/'.hermes/config.yaml'
        original, _ = files._read_file(target, private=True)
        updated = renderer.render(original, token)
        run = root/sys.argv[1]
        run.mkdir(mode=0o700)
        txn = run/'transaction'
        files.prepare(txn, [(target, updated)])
        saved, _ = files._read_file(txn/'0.old', private=True)
        if saved != original: raise ValueError('Config changed before transaction')
        try:
            files.install(txn)
            files.verify_installed(txn)
            check_services()
            files._write_new(run/'committed', b'yes\n', 0o600)
            files._sync_dir(run)
        except Exception:
            try:
                files.restore(txn)
                print('chunk_rollback=restored', flush=True)
            except Exception:
                print('chunk_rollback=failed', flush=True)
            raise
        print('chunk_config=installed', flush=True)
        print('chunk_gateway=active', flush=True)
        print('chunk_old_bridge=active', flush=True)
        print('chunk_new_bridge=active', flush=True)
    finally:
        os.close(fd)

if __name__ == '__main__':
    try: main()
    except Exception:
        print('chunk_change=failed', flush=True)
        raise SystemExit(1) from None
