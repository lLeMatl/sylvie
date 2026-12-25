#!/usr/bin/env python3
"""Publish one tested screenshot-helper change with an exact preimage and rollback."""
import fcntl
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

import configure_chunk_route as bridge
import transaction_files as files


def test_installed(bootstrap):
    env=dict(os.environ,HERMES_BROWSER_PROBE_INSTALLED='1')
    result=subprocess.run(['/usr/bin/python3',str(bootstrap)],env=env,capture_output=True,timeout=140)
    lines=result.stdout.decode('ascii').splitlines()
    required={'shot_tool_success=yes','shot_file_valid=yes','shot_has_screenshot_path=yes','shot_probe=complete'}
    if result.returncode or not required.issubset(set(lines)):
        print('browserfix_test=failed',flush=True)
        raise ValueError('Isolated screenshot test failed')
    print('browserfix_test=pass',flush=True)


def main():
    if len(sys.argv)!=5 or not re.fullmatch(r'[1-9][0-9]{0,19}',sys.argv[1]): raise ValueError('Invocation')
    old=Path(sys.argv[2]).read_bytes(); new=Path(sys.argv[3]).read_bytes(); bootstrap=Path(sys.argv[4])
    if old==new or len(new)>2_000_000: raise ValueError('Invalid patch')
    compile(new,'<browser-helper>','exec')
    home=Path.home().resolve(); project=home/'sylvie/hermes-agent'
    rev=subprocess.run(['git','-C',str(project),'rev-parse','HEAD'],capture_output=True,check=True,timeout=10).stdout.decode('ascii').strip()
    if rev!='439ff8b46ae8004254e2ff7e5cb8f88befb6ff7e': raise ValueError('Unexpected checkout')
    root=home/'.config/hermes-model-relay/switches'
    files._private_dir(root.parent); files._private_dir(root)
    fd=os.open(root/'lock',os.O_CREAT|os.O_WRONLY|os.O_NOFOLLOW,0o600)
    try:
        info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o077 or info.st_nlink!=1: raise ValueError('Lock')
        fcntl.flock(fd,fcntl.LOCK_EX)
        bridge.check_services()
        target=project/'tools/browser_use_shot.py'
        actual,_=files._read_file(target)
        if actual!=old: raise ValueError('Unexpected file')
        run=root/sys.argv[1]; run.mkdir(mode=0o700)
        txn=run/'transaction'
        files.prepare(txn,[(target,new)])
        saved,_=files._read_file(txn/'0.old',private=True)
        if saved!=old: raise ValueError('Target changed')
        try:
            files.install(txn); files.verify_installed(txn)
            test_installed(bootstrap)
            bridge.check_services()
            files._write_new(run/'committed',b'yes\n',0o600)
            files._sync_dir(run)
        except Exception:
            try:
                files.restore(txn)
                print('browserfix_rollback=restored',flush=True)
            except Exception:
                print('browserfix_rollback=failed',flush=True)
            raise
        print('browserfix_file=installed',flush=True)
        print('browserfix_gateway=active',flush=True)
    finally: os.close(fd)

if __name__=='__main__':
    try: main()
    except Exception:
        print('browserfix_change=failed',flush=True)
        raise SystemExit(1) from None
