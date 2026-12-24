#!/usr/bin/env python3
"""Probe user systemd transient services/timers; never touch the gateway.

The no-op service exits immediately. A separate timer is created, checked and
stopped without firing. All unit names are unique to the numeric CI run ID.
"""
import os
from pathlib import Path
import re
import subprocess
import sys


def command(*args):
    return subprocess.run(args, env=os.environ.copy(), capture_output=True, text=True, timeout=40)


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[1]):
        raise ValueError('Invalid run')
    runtime = '/run/user/' + str(os.getuid())
    if not Path(runtime, 'bus').exists():
        raise ValueError('No user bus')
    os.environ['XDG_RUNTIME_DIR'] = runtime
    os.environ['DBUS_SESSION_BUS_ADDRESS'] = 'unix:path=' + runtime + '/bus'
    base = 'hermes-relay-watchdog-probe-' + sys.argv[1]
    timer = base + '-timer.timer'
    active = command('systemctl', '--user', 'is-active', '--quiet', 'hermes-gateway.service')
    if active.returncode:
        raise ValueError('Gateway not active')
    for unit in (base + '-once.service', timer, base + '-timer.service'):
        status = command('systemctl', '--user', 'show', unit, '-p', 'LoadState', '--value')
        if status.returncode == 0 and status.stdout.strip() != 'not-found':
            raise ValueError('Probe unit already exists')
    try:
        once = command('systemd-run', '--user', '--quiet', '--wait', '--collect', '--unit=' + base + '-once', '/usr/bin/true')
        if once.returncode:
            raise ValueError('Transient service failed')
        print('transient_service=success', flush=True)
        scheduled = command('systemd-run', '--user', '--quiet', '--on-active=5min', '--unit=' + base + '-timer', '/usr/bin/true')
        if scheduled.returncode:
            raise ValueError('Transient timer failed')
        if command('systemctl', '--user', 'is-active', '--quiet', timer).returncode:
            raise ValueError('Timer is not active')
        print('transient_timer=scheduled', flush=True)
    finally:
        command('systemctl', '--user', 'stop', timer)
    # A missing/stopped timer is safe; an active one is not silently ignored.
    if command('systemctl', '--user', 'is-active', '--quiet', timer).returncode == 0:
        raise ValueError('Timer did not stop')
    print('transient_timer=stopped', flush=True)
    if command('systemctl', '--user', 'is-active', '--quiet', 'hermes-gateway.service').returncode:
        raise ValueError('Gateway not active after probe')
    print('original_gateway_still_active=yes', flush=True)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError):
        print('watchdog_probe_failed=yes', flush=True)
        raise SystemExit(1) from None
