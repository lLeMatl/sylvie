#!/usr/bin/env python3
"""Enable gateway response streaming with a private, reversible config change.

This is a one-off operator tool, not an automatic deployment. The provider's
streaming support must already have been checked. No model, prompt, API key or
conversation data is changed; the service restart may briefly interrupt work.
"""
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time

import yaml
import transaction_files as files
import live_relay_cutover as gateway


def rendered(raw):
    text = raw.decode('utf-8')
    data = yaml.safe_load(text)
    if not isinstance(data, dict) or 'streaming' in data:
        raise ValueError('Existing streaming setting needs manual review')
    display = data.get('display') or {}
    if not isinstance(display, dict):
        raise ValueError('Invalid display config')
    platforms = display.get('platforms') or {}
    if not isinstance(platforms, dict):
        raise ValueError('Invalid platform config')
    telegram = platforms.get('telegram') or {}
    if not isinstance(telegram, dict) or telegram.get('streaming') is False:
        raise ValueError('Telegram streaming is explicitly disabled')
    if text and not text.endswith(('\r', '\n')):
        text += '\n'
    updated = (text + '\nstreaming:\n  enabled: true\n').encode('utf-8')
    expected = dict(data)
    expected['streaming'] = {'enabled': True}
    if yaml.safe_load(updated) != expected:
        raise ValueError('Unsafe YAML update')
    return updated


def recover(root):
    if gateway.marker(root, 'committed') or gateway.marker(root, 'restored'):
        return 'already_finished'
    if not gateway.marker(root, 'started'):
        return 'unchanged'
    gateway.request_unit('stop')
    gateway.wait_state('inactive', 90)
    files.restore(root / 'transaction')
    gateway.request_unit('start')
    gateway.wait_state('active', 90)
    gateway.mark(root, 'restored')
    return 'restored'


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ('apply', 'recover') or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[2]):
        raise ValueError('Invalid arguments')
    mode, run_id = sys.argv[1:]
    home = Path.home().resolve()
    root = home / '.local/share/hermes-streaming-changes' / run_id
    if Path(__file__).resolve() != root / 'enable_gateway_streaming.py':
        raise ValueError('Unexpected directory')
    files._private_dir(root)
    runtime = '/run/user/' + str(os.getuid())
    if not Path(runtime, 'bus').exists():
        raise ValueError('User bus unavailable')
    os.environ['XDG_RUNTIME_DIR'] = runtime
    os.environ['DBUS_SESSION_BUS_ADDRESS'] = 'unix:path=' + runtime + '/bus'
    fd = gateway.acquire(root)
    try:
        if mode == 'recover':
            print('stream_recovery=' + recover(root), flush=True)
            return
        def deadline(_signum, _frame):
            raise TimeoutError('Operation deadline')
        signal.signal(signal.SIGALRM, deadline)
        signal.alarm(240)
        if gateway.unit_props()[0] != 'active' or gateway.marker(root, 'started'):
            raise ValueError('Gateway not ready')
        config = home / '.hermes/config.yaml'
        current = gateway.private(config)
        update = rendered(current)
        files.prepare(root / 'transaction', [(config, update)])
        timer = 'hermes-streaming-recovery-' + run_id
        result = gateway.command('systemd-run', '--user', '--quiet', '--on-active=6min', '--unit=' + timer,
                                 sys.executable, str(root / 'enable_gateway_streaming.py'), 'recover', run_id)
        if result.returncode or gateway.command('systemctl', '--user', 'is-active', '--quiet', timer + '.timer').returncode:
            raise RuntimeError('Watchdog unavailable')
        print('stream_watchdog=armed', flush=True)
        gateway.mark(root, 'started')
        started = int(time.time())
        try:
            gateway.request_unit('stop')
            gateway.wait_state('inactive', 90)
            print('gateway_restart=stopped', flush=True)
            files.install(root / 'transaction')
            gateway.request_unit('start')
            gateway.wait_state('active', 90)
            gateway.await_polling(started)
            files.verify_installed(root / 'transaction')
            gateway.mark(root, 'committed')
            print('streaming_config=enabled', flush=True)
        except Exception:
            print('streaming_config=failed', flush=True)
            try:
                print('stream_recovery=' + recover(root), flush=True)
            except Exception:
                print('stream_recovery=failed', flush=True)
            raise
        finally:
            if gateway.marker(root, 'committed') or gateway.marker(root, 'restored'):
                gateway.command('systemctl', '--user', 'stop', '--no-block', timer + '.timer')
    finally:
        os.close(fd)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, UnicodeError, subprocess.SubprocessError, yaml.YAMLError):
        print('streaming_change=failed', flush=True)
        raise SystemExit(1) from None
