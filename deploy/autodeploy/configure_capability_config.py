#!/usr/bin/env python3
"""Stage or install reviewed Telegram toolsets with private rollback images.

This does not restart services, execute tools, send Telegram messages, or
change the set of installed skills. A process crash during publication and
non-cooperating config writers are not fully recoverable by this mechanism.
"""
import fcntl
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

import configure_fast_route as gateway
import configure_chunk_route as bridge
import render_capability_config as renderer
import transaction_files as files


def probe(home, updated):
    exe, env = gateway.mapped_venv(home)
    with tempfile.TemporaryDirectory(prefix='hermes-capability-probe-', dir='/dev/shm') as name:
        root = Path(name)
        files._write_new(root/'config.yaml', updated, 0o600)
        env.update(HOME=name, HERMES_HOME=name, XDG_CONFIG_HOME=name, XDG_CACHE_HOME=name,
                   TMPDIR=name, HERMES_SESSION_PLATFORM='telegram', HERMES_DISABLE_LAZY_INSTALLS='1')
        result = subprocess.run([str(exe), str(Path(__file__).with_name('probe_capability_config.py'))],
                                env=env, cwd=name, capture_output=True, timeout=75)
        if result.returncode or result.stdout != b'capability_probe=pass\n':
            raise ValueError('Capability preflight failed')
    print('capability_preflight=pass', flush=True)


def main():
    if len(sys.argv) != 3 or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[1]) or sys.argv[2] not in ('preflight', 'install'):
        raise ValueError('Invocation')
    home = Path.home().resolve()
    relay = home/'.config/hermes-model-relay'
    root = relay/'switches'
    files._private_dir(relay)
    files._private_dir(root)
    fd = os.open(root/'lock', os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_nlink != 1:
            raise ValueError('Lock')
        fcntl.flock(fd, fcntl.LOCK_EX)
        bridge.check_services()
        token, _ = files._read_file(relay/'client-secret', private=True)
        target = home/'.hermes/config.yaml'
        original, _ = files._read_file(target, private=True)
        updated = renderer.render(original, token.decode('ascii'))
        probe(home, updated)
        if sys.argv[2] == 'preflight':
            print('capability_config=unchanged', flush=True)
            return
        bridge.check_services()
        run = root/sys.argv[1]
        run.mkdir(mode=0o700)
        txn = run/'transaction'
        files.prepare(txn, [(target, updated)])
        saved, _ = files._read_file(txn/'0.old', private=True)
        if saved != original:
            raise ValueError('Config changed before transaction')
        try:
            files.install(txn)
            files.verify_installed(txn)
            bridge.check_services()
            files._write_new(run/'committed', b'yes\n', 0o600)
            files._sync_dir(run)
        except Exception:
            try:
                files.restore(txn)
                print('capability_rollback=restored', flush=True)
            except Exception:
                print('capability_rollback=failed', flush=True)
            raise
        print('capability_config=installed', flush=True)
        print('capability_gateway=active', flush=True)
        print('capability_bridges=active', flush=True)
    finally:
        os.close(fd)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('capability_change=failed', flush=True)
        raise SystemExit(1) from None
