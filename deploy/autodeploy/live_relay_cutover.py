#!/usr/bin/env python3
"""One-off relay cutover for the existing user gateway, preserving local edits.

The bootstrap places this file, transaction_files.py and public overlay files in
an owner-only persistent run directory. This script never prints secrets or
message content. It does not replace or roll back databases.
"""
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import stat
import subprocess
import sys
import time

import transaction_files as files

UNIT = 'hermes-gateway.service'
BASE = '439ff8b46ae8004254e2ff7e5cb8f88befb6ff7e'
ORIGIN = 'https://hermes-telegram-relay.altiora-ir.workers.dev'
OVERLAY = (
    'hermes-agent/plugins/platforms/telegram/adapter.py',
    'hermes-agent/plugins/platforms/telegram/standalone.py',
    'hermes-agent/plugins/platforms/telegram/telegram_network.py',
    'hermes-agent/terminal_backends/local_env_policy.py',
)


def command(*args, timeout=20, input=None):
    return subprocess.run(args, input=input, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)


def private(path):
    data, mode = files._read_file(path, private=True)
    return data


def render_env(raw, origin, secret):
    """Keep non-token lines verbatim; refuse multiline and ambiguous dotenv."""
    text = raw.decode('utf-8')
    if '\x00' in text or not re.fullmatch(r'[A-Za-z0-9_-]{32,128}', secret):
        raise ValueError('Invalid environment')
    out, count = [], 0
    assignment = re.compile(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$')
    blocked = {'HERMES_TELEGRAM_RELAY_URL', 'HERMES_TELEGRAM_RELAY_SECRET', 'HERMES_CONFIG_BACKEND', 'HERMES_MANAGED_DIR'}
    for line in text.splitlines(keepends=True):
        body = line.rstrip('\r\n')
        if not body.strip() or body.lstrip().startswith('#'):
            out.append(line)
            continue
        match = assignment.fullmatch(body)
        if not match:
            raise ValueError('Unsupported environment syntax')
        key, value = match.groups()
        if key in blocked:
            raise ValueError('Unexpected config source')
        if value.startswith(('"', "'")):
            quote = value[0]
            escape = False
            end = None
            for i, char in enumerate(value[1:], 1):
                if escape:
                    escape = False
                elif char == '\\' and quote == '"':
                    escape = True
                elif char == quote:
                    end = i
                    break
            if end is None or (value[end + 1:].strip() and not value[end + 1:].lstrip().startswith('#')):
                raise ValueError('Unsupported quoted value')
            literal = value[1:end]
        else:
            literal = value.split(' #', 1)[0].strip()
        if key == 'TELEGRAM_BOT_TOKEN':
            if not re.fullmatch(r'[0-9]+:[A-Za-z0-9_-]+', literal) or literal == '0:relay':
                raise ValueError('Unexpected token')
            out.append('TELEGRAM_BOT_TOKEN=0:relay\n')
            count += 1
        else:
            out.append(line)
    if count != 1:
        raise ValueError('Ambiguous token')
    result = ''.join(out)
    if result and not result.endswith(('\n', '\r')):
        result += '\n'
    return (result + 'HERMES_TELEGRAM_RELAY_URL=' + origin + '\nHERMES_TELEGRAM_RELAY_SECRET=' + secret + '\n').encode()


def unit_props():
    result = command('systemctl', '--user', 'show', UNIT, '-p', 'ActiveState', '-p', 'MainPID')
    if result.returncode:
        raise RuntimeError('Unit unavailable')
    props = dict(line.split('=', 1) for line in result.stdout.decode('utf-8').splitlines() if '=' in line)
    return props.get('ActiveState'), props.get('MainPID')


def request_unit(action):
    result = command('systemctl', '--user', action, '--no-block', UNIT)
    if result.returncode:
        raise RuntimeError('Unit request failed')


def wait_state(target, seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        state, pid = unit_props()
        if target == 'inactive' and state == 'inactive' and pid == '0':
            return
        if target == 'active' and state == 'active' and pid and pid.isdigit() and int(pid) > 0:
            return
        time.sleep(0.5)
    raise RuntimeError('Unit transition timeout')


def marker(root, name):
    path = root / name
    try:
        content = private(path)
    except FileNotFoundError:
        return False
    if content != b'yes\n':
        raise ValueError('Invalid marker')
    return True


def mark(root, name):
    files._write_new(root / name, b'yes\n', 0o600)
    files._sync_dir(root)


def recover(root):
    if marker(root, 'committed') or marker(root, 'restored'):
        return 'already_finished'
    if not marker(root, 'started'):
        return 'unchanged'
    request_unit('stop')
    wait_state('inactive', 65)
    files.restore(root / 'transaction')
    request_unit('start')
    wait_state('active', 90)
    mark(root, 'restored')
    return 'restored'


def acquire(root):
    path = root / 'lock'
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_nlink != 1:
        os.close(fd)
        raise ValueError('Unsafe lock')
    fcntl.flock(fd, fcntl.LOCK_EX)
    return fd


def journal_since(start):
    result = command('journalctl', '--user', '-u', UNIT, '--since', '@' + str(start), '--no-pager', '-o', 'cat', '-n', '1000')
    return result.stdout.decode('utf-8', 'replace') if result.returncode == 0 else ''


def await_polling(start):
    deadline = time.monotonic() + 110
    while time.monotonic() < deadline:
        state, pid = unit_props()
        text = journal_since(start)
        if re.search(r'connected to telegram \(polling mode\)', text, re.I) and state == 'active' and pid != '0':
            print('gateway_polling=connected', flush=True)
            return
        if state in ('failed', 'inactive'):
            break
        time.sleep(2)
    text = journal_since(start)
    for category, pattern in {
        'dependency': r'(?:ImportError|ModuleNotFoundError|No module named)',
        'network': r'(?:Telegram|httpx).*(?:timeout|timed out|networkerror|connecterror)',
        'unauthorized': r'(?:unauthorized|invalidtoken|forbidden)',
        'conflict': r'(?:conflict|terminated by other|getupdates.*409)',
    }.items():
        if re.search(pattern, text, re.I):
            print('gateway_issue=' + category, flush=True)
    raise RuntimeError('Polling not confirmed')


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ('deploy', 'recover') or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[2]):
        raise ValueError('Invalid request')
    mode, run_id = sys.argv[1:]
    home = Path.home().resolve()
    root = home / '.local/share/hermes-relay-cutovers' / run_id
    if Path(__file__).resolve() != root / 'live_relay_cutover.py':
        raise ValueError('Unexpected run directory')
    files._private_dir(root)
    runtime = '/run/user/' + str(os.getuid())
    if not Path(runtime, 'bus').exists():
        raise ValueError('Missing user bus')
    os.environ['XDG_RUNTIME_DIR'] = runtime
    os.environ['DBUS_SESSION_BUS_ADDRESS'] = 'unix:path=' + runtime + '/bus'
    os.environ['GIT_OPTIONAL_LOCKS'] = '0'
    os.environ['GIT_CONFIG_COUNT'] = '1'
    os.environ['GIT_CONFIG_KEY_0'] = 'core.fsmonitor'
    os.environ['GIT_CONFIG_VALUE_0'] = 'false'
    fd = acquire(root)
    try:
        if mode == 'recover':
            print('recovery=' + recover(root), flush=True)
            return
        def deadline(_signum, _frame):
            raise TimeoutError('Cutover deadline')
        signal.signal(signal.SIGALRM, deadline)
        signal.alarm(210)
        if marker(root, 'started') or marker(root, 'committed'):
            raise ValueError('Run already used')
        if unit_props()[0] != 'active':
            raise ValueError('Gateway is not active')
        repo = home / 'sylvie'
        head = command('git', '-C', str(repo), 'rev-parse', 'HEAD')
        if head.returncode or head.stdout.strip().decode() != BASE:
            raise ValueError('Unexpected checkout')
        clean = command('git', '-C', str(repo), 'diff', '--quiet', 'HEAD', '--', *OVERLAY)
        if clean.returncode:
            raise ValueError('Overlay files changed')
        print('preflight=checkout_ok', flush=True)
        backup = home / '.local/share/hermes-relay-backups/pre-cutover-51670371141.zip'
        info = backup.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError('Backup unavailable')
        secret = private(home / '.config/hermes-telegram-relay/relay-secret').decode('ascii')
        env_path = home / '.hermes/.env'
        new_env = render_env(private(env_path), ORIGIN, secret)
        print('preflight=environment_ok', flush=True)
        updates = [(repo / name, private(root / ('overlay-' + str(i)))) for i, name in enumerate(OVERLAY)]
        updates.append((env_path, new_env))
        files.prepare(root / 'transaction', updates)
        print('preflight=rollback_files_saved', flush=True)
        watchdog = 'hermes-relay-recovery-' + run_id
        script = root / 'live_relay_cutover.py'
        result = command('systemd-run', '--user', '--quiet', '--on-active=5min', '--unit=' + watchdog,
                         sys.executable, str(script), 'recover', run_id)
        if result.returncode or command('systemctl', '--user', 'is-active', '--quiet', watchdog + '.timer').returncode:
            raise RuntimeError('Watchdog not armed')
        print('watchdog=armed', flush=True)
        mark(root, 'started')
        start = int(time.time())
        try:
            request_unit('stop')
            wait_state('inactive', 65)
            print('previous_gateway=stopped', flush=True)
            files.install(root / 'transaction')
            print('relay_files=installed', flush=True)
            request_unit('start')
            wait_state('active', 65)
            await_polling(start)
            files.verify_installed(root / 'transaction')
            mark(root, 'committed')
            print('cutover=committed', flush=True)
        except Exception:
            print('cutover=failed', flush=True)
            try:
                print('recovery=' + recover(root), flush=True)
            except Exception:
                print('recovery=failed', flush=True)
            raise
        finally:
            if marker(root, 'committed') or marker(root, 'restored'):
                command('systemctl', '--user', 'stop', '--no-block', watchdog + '.timer')
    finally:
        os.close(fd)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, UnicodeError, subprocess.SubprocessError):
        print('cutover_operation=failed', flush=True)
        raise SystemExit(1) from None
