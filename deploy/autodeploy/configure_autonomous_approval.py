#!/usr/bin/env python3
"""Preflight or atomically change approval config; no restart and no tool execution."""
import fcntl
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import configure_fast_route as gateway
import configure_chunk_route as bridges
import render_autonomous_approval as renderer
import transaction_files as files


def probe(home, config=None):
    exe, env = gateway.mapped_venv(home)
    with tempfile.TemporaryDirectory(prefix='hermes-autonomous-probe-', dir='/dev/shm') as name:
        if config is not None:
            files._write_new(Path(name)/'config.yaml', config, 0o600)
        probe_home = name if config is not None else str(home)
        env.update(HOME=probe_home, HERMES_HOME=(name if config is not None else str(home/'.hermes')),
                   XDG_CONFIG_HOME=(name if config is not None else str(home/'.config')), XDG_CACHE_HOME=name,
                   TMPDIR=name, HERMES_SESSION_PLATFORM='telegram', HERMES_DISABLE_LAZY_INSTALLS='1')
        result = subprocess.run([str(exe), str(Path(__file__).with_name('probe_autonomous_approval.py'))],
                                cwd=name, env=env, capture_output=True, timeout=75)
        if result.returncode or result.stdout != b'autonomous_probe=pass\n':
            raise ValueError('Probe failed')
    print('autonomous_preflight=pass', flush=True)


def main():
    if len(sys.argv)!=3 or not re.fullmatch(r'[1-9][0-9]{0,19}',sys.argv[1]) or sys.argv[2] not in ('preflight','install'):
        raise ValueError('Invocation')
    home=Path.home().resolve()
    relay=home/'.config/hermes-model-relay'
    root=relay/'switches'
    files._private_dir(relay); files._private_dir(root)
    fd=os.open(root/'lock',os.O_CREAT|os.O_WRONLY|os.O_NOFOLLOW,0o600)
    try:
        info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o077 or info.st_nlink!=1:
            raise ValueError('Lock')
        fcntl.flock(fd,fcntl.LOCK_EX)
        bridges.check_services()
        target=home/'.hermes/config.yaml'
        original,_=files._read_file(target,private=True)
        updated=renderer.render(original)
        probe(home,updated)
        if sys.argv[2]=='preflight':
            print('autonomous_config=unchanged',flush=True)
            return
        bridges.check_services()
        run=root/sys.argv[1]
        run.mkdir(mode=0o700)
        txn=run/'transaction'
        files.prepare(txn,[(target,updated)])
        saved,_=files._read_file(txn/'0.old',private=True)
        if saved!=original: raise ValueError('Config changed')
        try:
            files.install(txn)
            files.verify_installed(txn)
            bridges.check_services()
            probe(home)
            files._write_new(run/'committed',b'yes\n',0o600)
            files._sync_dir(run)
        except Exception:
            try:
                files.restore(txn)
                print('autonomous_rollback=restored',flush=True)
            except Exception:
                print('autonomous_rollback=failed',flush=True)
            raise
        print('autonomous_config=installed',flush=True)
    finally:
        os.close(fd)


if __name__=='__main__':
    try: main()
    except Exception:
        print('autonomous_change=failed',flush=True)
        raise SystemExit(1) from None
