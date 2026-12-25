#!/usr/bin/env python3
"""Install three pinned gateway files with a restart watchdog and private rollback images.

The only code changes are the screenshot delivery opt-in. No database or config
is replaced. An interrupted rollout can stop the gateway briefly; recovery is
best-effort and must not overwrite files changed by a non-cooperating writer.
"""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import sqlite3
import stat
import subprocess
import sys
import time

import live_relay_cutover as gateway
import configure_chunk_route as bridges
import transaction_files as files

BASE='439ff8b46ae8004254e2ff7e5cb8f88befb6ff7e'
TARGETS=(
    ('gateway/run_media_append.py','ba60be16af0f5e376657bc45f1d854640ac7d824e940d5caa22a7c978d539f28','bce78daed3d7c9d3013c2d99339590ec1953bcfd83aaa194b6f7a6a8d2204d42'),
    ('gateway/run_turn_runner.py','f51fba3ae30f396725a2c8745d0a32525b83036d7ada68ae971d213ad972f4c9','bfdad108420d559ade0d157603b82733852b45329722e3c1687673b1649e0f54'),
    ('tools/browser_use_cli.py','1010a600639759d0b294926c89a137aaaf9b33e3ac7d1e5b93b79689634f1fbc','d902d540b47d3b0ca7d3a74dbbe64005f5a985a7eb7bfd2c33f9509df9bd6e94'),
)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def idle(home):
    """Best-effort check; SIGUSR1 remains the actual drain mechanism."""
    path=home/'.hermes/state.db'
    db=sqlite3.connect(path.resolve(strict=True).as_uri()+'?mode=ro',uri=True,timeout=3)
    try:
        db.execute('PRAGMA query_only=ON')
        rows=db.execute('SELECT entry_json FROM gateway_routing LIMIT 10001').fetchall()
        if len(rows)>10000: raise ValueError('Too many routes')
        for (raw,) in rows:
            entry=json.loads(raw)
            if not isinstance(entry,dict) or entry.get('active_turn_token'):
                raise ValueError('Active or invalid route')
    finally: db.close()


def validate_sources(home, root):
    project=home/'sylvie/hermes-agent'
    head=gateway.command('git','-C',str(project),'rev-parse','HEAD')
    if head.returncode or head.stdout.strip().decode('ascii')!=BASE:
        raise ValueError('Unexpected checkout')
    updates=[]
    for index,(path,old_hash,new_hash) in enumerate(TARGETS):
        target=project/path
        old,_=files._read_file(target)
        new,_=files._read_file(root/('candidate-'+str(index)),private=True)
        if digest(old)!=old_hash or digest(new)!=new_hash:
            raise ValueError('Unexpected preimage or candidate')
        compile(new,'<candidate>','exec')
        updates.append((target,new))
    return updates


def restart_eligible():
    state,pid=gateway.unit_props()
    if state!='active' or not pid.isdigit() or int(pid)<=1:
        raise ValueError('Gateway unavailable')
    proc=Path('/proc')/pid
    if proc.stat().st_uid!=os.getuid(): raise ValueError('Wrong gateway owner')
    status=(proc/'status').read_text()
    sig=re.search(r'^SigCgt:\s*([0-9a-fA-F]+)$',status,re.M)
    if not sig or not (int(sig.group(1),16)&(1<<(signal.SIGUSR1-1))):
        raise ValueError('No graceful restart handler')
    prop=gateway.command('systemctl','--user','show','hermes-gateway.service','-p','Restart','--value')
    if prop.returncode or prop.stdout.strip()!=b'always': raise ValueError('No auto-restart')
    return pid


def await_new_polling(old_pid, since):
    deadline=time.monotonic()+150
    while time.monotonic()<deadline:
        state,pid=gateway.unit_props()
        if state=='active' and pid.isdigit() and pid not in ('0',old_pid):
            invocation=gateway.command('systemctl','--user','show','hermes-gateway.service',
                                       '-p','InvocationID','--value')
            value=invocation.stdout.strip().decode('ascii') if invocation.returncode==0 else ''
            if re.fullmatch(r'[a-f0-9]{32}',value):
                journal=gateway.command('journalctl','--user','-u','hermes-gateway.service',
                    '--since','@'+str(since),'--no-pager','-o','cat','-n','20000',
                    '_SYSTEMD_INVOCATION_ID='+value,timeout=15)
                if journal.returncode==0 and re.search(rb'connected to telegram \(polling mode\)',journal.stdout,re.I):
                    if restart_eligible()!=pid:
                        raise ValueError('Gateway changed during verification')
                    print('delivery_gateway=polling',flush=True)
                    return
        time.sleep(2)
    raise RuntimeError('New polling gateway not verified')


def recover(root):
    if gateway.marker(root,'committed') or gateway.marker(root,'restored'):
        return 'already_finished'
    if not gateway.marker(root,'started'):
        return 'unchanged'
    gateway.request_unit('stop')
    gateway.wait_state('inactive',90)
    files.restore(root/'transaction')
    gateway.request_unit('start')
    gateway.wait_state('active',90)
    gateway.mark(root,'restored')
    return 'restored'


def main():
    if len(sys.argv)!=3 or sys.argv[1] not in ('apply','recover') or not re.fullmatch(r'[1-9][0-9]{0,19}',sys.argv[2]):
        raise ValueError('Invocation')
    mode,run_id=sys.argv[1:]
    home=Path.home().resolve()
    base=home/'.local/share/hermes-screenshot-delivery'
    root=base/run_id
    if Path(__file__).resolve()!=root/'install_screenshot_delivery.py': raise ValueError('Unexpected path')
    files._private_dir(base); files._private_dir(root)
    runtime='/run/user/'+str(os.getuid())
    if not Path(runtime,'bus').exists(): raise ValueError('Missing user bus')
    os.environ.update(XDG_RUNTIME_DIR=runtime,DBUS_SESSION_BUS_ADDRESS='unix:path='+runtime+'/bus',
                      GIT_CONFIG_NOSYSTEM='1',GIT_CONFIG_GLOBAL='/dev/null')
    fd=gateway.acquire(root)
    try:
        if mode=='recover':
            print('delivery_recovery='+recover(root),flush=True)
            return
        def deadline(_signum,_frame): raise TimeoutError('Operation deadline')
        signal.signal(signal.SIGALRM,deadline)
        signal.alarm(240)
        if gateway.marker(root,'started') or gateway.marker(root,'committed'): raise ValueError('Reused transaction')
        bridges.check_services()
        idle(home)
        old_pid=restart_eligible()
        updates=validate_sources(home,root)
        files.prepare(root/'transaction',updates)
        for index,(_,expected,_) in enumerate(TARGETS):
            saved,_=files._read_file(root/'transaction'/f'{index}.old',private=True)
            if digest(saved)!=expected: raise ValueError('Changed before transaction')
        timer='hermes-screenshot-recovery-'+run_id
        task=gateway.command('systemd-run','--user','--quiet','--on-active=6min','--unit='+timer,
                             sys.executable,str(root/'install_screenshot_delivery.py'),'recover',run_id)
        if task.returncode or gateway.command('systemctl','--user','is-active','--quiet',timer+'.timer').returncode:
            raise RuntimeError('Watchdog unavailable')
        print('delivery_watchdog=armed',flush=True)
        gateway.mark(root,'started')
        try:
            idle(home)
            if restart_eligible()!=old_pid: raise ValueError('Gateway changed')
            files.install(root/'transaction')
            files.verify_installed(root/'transaction')
            start=int(time.time())
            if restart_eligible()!=old_pid: raise ValueError('Gateway changed')
            os.kill(int(old_pid),signal.SIGUSR1)
            await_new_polling(old_pid,start)
            files.verify_installed(root/'transaction')
            bridges.check_services()
            gateway.mark(root,'committed')
            print('delivery_install=committed',flush=True)
        except Exception:
            print('delivery_install=failed',flush=True)
            try: print('delivery_recovery='+recover(root),flush=True)
            except Exception: print('delivery_recovery=failed',flush=True)
            raise
        finally:
            if gateway.marker(root,'committed') or gateway.marker(root,'restored'):
                gateway.command('systemctl','--user','stop','--no-block',timer+'.timer')
    finally: os.close(fd)


if __name__=='__main__':
    try: main()
    except Exception:
        print('delivery_operation=failed',flush=True)
        raise SystemExit(1) from None
