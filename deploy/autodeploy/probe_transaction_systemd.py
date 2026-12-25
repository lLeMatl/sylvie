#!/usr/bin/env python3
"""Exercise transaction recovery with only private synthetic files and services.

Runs on the VPS as its current user. It cannot edit the real gateway or its
state: only dynamically named, disposable test units and files are targeted.
No Telegram or external network connection is made. This is not a deployment.
Observed recovery has been intermittent on the target VPS; this probe and the
underlying control prototype are not evidence of a reliable rollback.
"""
import faulthandler
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time

import transaction_control as ctl
import transaction_files as files

UNIT_PREFIX = 'hermes-relay-sandbox-'


def cmd(*args, timeout=30):
    return subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=timeout).returncode


def active(unit):
    return cmd('systemctl', '--user', 'is-active', '--quiet', unit) == 0


def ensure_unit(unit):
    if not re.fullmatch(r'hermes-relay-sandbox-[1-9][0-9]{0,19}-(?:before|after)(?:-watchdog)?(?:\.service|\.timer)', unit):
        raise ValueError('invalid fixture unit')


class SyntheticService:
    def __init__(self, root, unit, pause_before):
        ensure_unit(unit)
        self.root = root
        self.unit = unit
        self.pause_before = pause_before

    def assert_single_original(self):
        if not active(self.unit):
            raise RuntimeError('fixture inactive')

    def stop_and_confirm(self):
        (self.root / 'step').write_text('checking', encoding='ascii')
        if active(self.unit):
            (self.root / 'step').write_text('stopping', encoding='ascii')
            if cmd('systemctl', '--user', 'stop', self.unit):
                raise RuntimeError('fixture stop failed')
        (self.root / 'step').write_text('stopped_check', encoding='ascii')
        if active(self.unit):
            raise RuntimeError('fixture still active')
        if self.pause_before:
            (self.root / 'paused').write_text('ready', encoding='ascii')
            time.sleep(120)

    def start_and_confirm(self):
        if cmd('systemctl', '--user', 'start', self.unit):
            # A stopped transient service may already have been garbage-collected.
            if cmd('systemd-run', '--user', '--quiet', '--unit=' + self.unit[:-8],
                   '--property=Type=simple', '--property=Restart=no', sys.executable,
                   '-c', 'import time; time.sleep(300)'):
                raise RuntimeError('fixture start failed')
        if not active(self.unit):
            raise RuntimeError('fixture inactive')

    def await_real_polling(self):
        # Only a synthetic pause; this intentionally does not test polling.
        (self.root / 'paused').write_text('ready', encoding='ascii')
        time.sleep(120)

    def assert_single_replacement(self):
        if not active(self.unit):
            raise RuntimeError('fixture inactive')


class SyntheticWatchdog:
    def __init__(self, root, tx, unit, watchdog_unit):
        self.root, self.tx, self.unit, self.watchdog_unit = root, tx, unit, watchdog_unit
        ensure_unit(watchdog_unit + '.timer')
        ensure_unit(watchdog_unit + '.service')

    def arm(self):
        if cmd('systemd-run', '--user', '--quiet', '--on-active=20s', '--unit=' + self.watchdog_unit,
               sys.executable, str(Path(__file__).resolve()), 'recover', str(self.root), str(self.tx), self.unit):
            raise RuntimeError('timer failed')
        if not active(self.watchdog_unit + '.timer'):
            raise RuntimeError('timer inactive')

    def disarm(self):
        cmd('systemctl', '--user', 'stop', self.watchdog_unit + '.timer')


def prepare_fixture(root, run_id, phase):
    directory = root / phase
    directory.mkdir(mode=0o700)
    txbase = directory / 'transactions'
    txbase.mkdir(mode=0o700)
    target = directory / 'fixture.conf'
    target.write_bytes(b'old fixture\n')
    target.chmod(0o600)
    tx = txbase / 'transaction'
    files.prepare(tx, [(target, b'new fixture\n')])
    base = UNIT_PREFIX + run_id + '-' + phase
    unit, watchdog = base + '.service', base + '-watchdog'
    ensure_unit(unit)
    # The fixture sleeps without opening any sockets or importing Hermes.
    if cmd('systemd-run', '--user', '--quiet', '--unit=' + base,
           '--property=Type=simple', '--property=Restart=no', sys.executable, '-c', 'import time; time.sleep(300)'):
        raise RuntimeError('fixture failed')
    if not active(unit):
        cmd('systemctl', '--user', 'stop', unit)
        raise RuntimeError('fixture inactive')
    return directory, tx, target, unit, watchdog


def run_trial(root, run_id, phase):
    directory, tx, target, unit, watchdog = prepare_fixture(root, run_id, phase)
    controller = None
    try:
        log = (directory / 'controller.log').open('wb')
        controller = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), 'controller', str(directory),
                                       str(tx), unit, watchdog, phase], stdout=log, stderr=subprocess.DEVNULL)
        log.close()
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline and not (directory / 'paused').exists():
            if controller.poll() is not None:
                for line in (directory / 'controller.log').read_text(encoding='ascii').splitlines():
                    if re.fullmatch(r'sandbox_error=[a-z_]+', line):
                        print('controller_' + line, flush=True)
                raise RuntimeError('controller failed')
            time.sleep(0.1)
        if not (directory / 'paused').exists():
            raise RuntimeError('controller did not pause')
        controller.kill()
        controller.wait(timeout=10)
        deadline = time.monotonic() + 55
        complete = tx / 'completed'
        while time.monotonic() < deadline and not complete.exists():
            time.sleep(0.25)
        expected = b'restored\n' if phase == 'before' else b'manual_state_review\n'
        if not complete.exists() or complete.read_bytes() != expected or target.read_bytes() != b'old fixture\n':
            for field in ('LoadState', 'ActiveState', 'Result', 'ExecMainStatus'):
                prop = subprocess.run(['systemctl', '--user', 'show', watchdog + '.service', '-p', field, '--value'],
                                      stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10).stdout.strip()
                if re.fullmatch(rb'[a-z0-9-]{1,40}', prop):
                    print('watchdog_' + field.lower() + '=' + prop.decode('ascii'), flush=True)
            print('watchdog_timer=' + ('active' if active(watchdog + '.timer') else 'inactive'), flush=True)
            pid = subprocess.run(['systemctl', '--user', 'show', watchdog + '.service', '-p', 'MainPID', '--value'],
                                 stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10).stdout.strip()
            if pid.isdigit() and int(pid) > 0:
                try:
                    wait = (Path('/proc') / pid.decode('ascii') / 'wchan').read_text().strip()
                    kind = ('lock' if 'lock' in wait else 'poll' if 'poll' in wait else
                            'sleep' if 'sleep' in wait else 'wait' if 'wait' in wait else 'running' if wait == '0' else 'other')
                    print('watchdog_wait=' + kind, flush=True)
                    argv = (Path('/proc') / pid.decode('ascii') / 'cmdline').read_bytes().split(b'\0')
                    kind = 'recovery' if b'recover' in argv else 'controller' if b'controller' in argv else 'other'
                    print('watchdog_command=' + kind, flush=True)
                except OSError:
                    print('watchdog_wait=unknown', flush=True)
            print('fixture_active=' + ('yes' if active(unit) else 'no'), flush=True)
            for field in ('ActiveState', 'SubState', 'Result'):
                prop = subprocess.run(['systemctl', '--user', 'show', unit, '-p', field, '--value'],
                                      stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10).stdout.strip()
                if re.fullmatch(rb'[a-z0-9-]{1,40}', prop):
                    print('fixture_' + field.lower() + '=' + prop.decode('ascii'), flush=True)
            step = (directory / 'step').read_text(encoding='ascii')
            if step in {'checking', 'stopping', 'stopped_check'}:
                print('watchdog_step=' + step, flush=True)
            cmd('systemctl', '--user', 'kill', '--kill-who=main', '--signal=SIGUSR1', watchdog + '.service')
            time.sleep(0.2)
            trace_path = directory / 'trace.log'
            print('watchdog_trace=' + ('yes' if trace_path.exists() else 'no'), flush=True)
            if trace_path.exists():
                allowed = {'transaction_lock', 'recover', 'stop_and_confirm', 'start_and_confirm', 'cmd',
                           '_read_file', '_replace', 'restore', '_write_marker', '_sync_dir', 'main'}
                trace = trace_path.read_text(encoding='utf-8', errors='replace')
                names = set(re.findall(r' in ([a-zA-Z_]+)\n', trace)) & allowed
                for name in sorted(names):
                    print('watchdog_stack=' + name.lower(), flush=True)
            # Only print fixed error categories emitted by our own fixture unit.
            result = subprocess.run(['journalctl', '--user', '--no-pager', '-u', watchdog + '.service', '-o', 'cat'],
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10)
            for line in result.stdout.splitlines():
                if re.fullmatch(rb'sandbox_error=[a-z_]+', line):
                    print('watchdog_' + line.decode('ascii'), flush=True)
            raise RuntimeError('watchdog did not restore')
        # Before replacement the old fixture is restarted; afterwards recovery
        # refuses to restart it against potentially migrated real-world state.
        if active(unit) != (phase == 'before'):
            raise RuntimeError('unexpected fixture state')
    finally:
        if controller and controller.poll() is None:
            controller.kill()
            controller.wait(timeout=10)
        for name in (watchdog + '.timer', watchdog + '.service', unit):
            ensure_unit(name)
            cmd('systemctl', '--user', 'stop', name)


def main():
    runtime = Path('/run/user') / str(os.getuid())
    if not (runtime / 'bus').exists():
        raise RuntimeError('no user bus')
    os.environ['XDG_RUNTIME_DIR'] = str(runtime)
    os.environ['DBUS_SESSION_BUS_ADDRESS'] = 'unix:path=' + str(runtime / 'bus')
    if len(sys.argv) == 2:
        run_id = sys.argv[1]
        if not re.fullmatch(r'[1-9][0-9]{0,19}', run_id):
            raise ValueError('invalid run')
        if not active('hermes-gateway.service'):
            raise RuntimeError('real gateway inactive')
        root = Path(__file__).resolve().parent
        run_trial(root, run_id, 'before')
        print('sandbox_before_start_recovery=success', flush=True)
        run_trial(root, run_id, 'after')
        print('sandbox_after_start_fenced=success', flush=True)
        if not active('hermes-gateway.service'):
            raise RuntimeError('real gateway inactive after probe')
        print('original_gateway_still_active=yes', flush=True)
    elif len(sys.argv) in (5, 7) and sys.argv[1] in ('controller', 'recover'):
        root, tx, unit = Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4]
        # Always validate that all file paths belong to this disposable tree.
        base = Path(__file__).resolve().parent
        if root.parent != base or tx != root / 'transactions/transaction':
            raise ValueError('invalid fixture path')
        ensure_unit(unit)
        if sys.argv[1] == 'recover' and len(sys.argv) == 5:
            with (root / 'trace.log').open('w') as trace:
                faulthandler.register(signal.SIGUSR1, file=trace)
                ctl.recover(tx, SyntheticService(root, unit, False))
        elif sys.argv[1] == 'controller' and len(sys.argv) == 7 and sys.argv[6] in ('before', 'after'):
            phase, watchdog = sys.argv[6], sys.argv[5]
            ctl.run(tx, SyntheticService(root, unit, phase == 'before'), SyntheticWatchdog(root, tx, unit, watchdog))
        else:
            raise ValueError('invalid mode')
    else:
        raise ValueError('invalid arguments')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        codes = {'invalid run', 'no user bus', 'real gateway inactive', 'real gateway inactive after probe',
                 'fixture failed', 'fixture inactive', 'fixture stop failed', 'fixture still active',
                 'fixture start failed', 'timer failed', 'timer inactive', 'controller failed',
                 'controller did not pause', 'watchdog did not restore', 'unexpected fixture state',
                 'invalid fixture path', 'invalid fixture unit', 'invalid mode', 'invalid arguments'}
        detail = str(exc)
        code = detail.replace(' ', '_') if detail in codes else 'other'
        print('sandbox_error=' + code, flush=True)
        print('sandbox_transaction_probe=failed', flush=True)
        raise SystemExit(1) from None
