#!/usr/bin/env python3
"""Read-only, fixed-field inspection for a possible relay cutover.

Never output unit contents, environment values, journal contents or paths.
This does not start Telegram, read updates, change configuration or restart.
"""
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess

HOME = Path.home()
UNIT = 'hermes-gateway.service'
KEYS = ('TELEGRAM_BOT_TOKEN', 'HERMES_TELEGRAM_RELAY_URL', 'HERMES_TELEGRAM_RELAY_SECRET',
        'TELEGRAM_PROXY', 'HERMES_HOME', 'HERMES_MANAGED_DIR', 'HERMES_CONFIG_BACKEND')


def run(*args):
    return subprocess.run(args, capture_output=True, text=True, timeout=20, env=os.environ.copy())


def classify_env(path):
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_size > 2_000_000:
            return 'unsafe', {}
        text = path.read_text(encoding='utf-8')
    except FileNotFoundError:
        return 'absent', {}
    except (OSError, UnicodeError):
        return 'unavailable', {}
    found = {key: [] for key in KEYS}
    for line in text.splitlines():
        match = re.match(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$', line)
        if match and match.group(1) in found:
            found[match.group(1)].append(match.group(2))
    return ('private' if not info.st_mode & 0o077 else 'nonprivate'), found


def present(values, key):
    count = len(values.get(key, []))
    return 'none' if count == 0 else ('one' if count == 1 else 'multiple')


def summarize_config(data):
    """Only presence/boolean categories: never return content or arbitrary keys."""
    if not isinstance(data, dict):
        raise ValueError('Invalid config')
    def mapping(value):
        return value if isinstance(value, dict) else {}
    gateway = mapping(data.get('gateway'))
    sections = [mapping(data.get('telegram')), mapping(mapping(data.get('platforms')).get('telegram')),
                mapping(gateway.get('telegram')), mapping(mapping(gateway.get('platforms')).get('telegram'))]
    pairs = sections + [mapping(s.get('extra')) for s in sections]
    fields = {
        'telegram_disabled': any(s.get('enabled') is False for s in sections),
        'telegram_proxy': any(bool(s.get('proxy_url')) for s in pairs),
        'telegram_custom_base': any(bool(s.get('base_url')) or bool(s.get('base_file_url')) for s in pairs),
        'telegram_drop_pending': any(s.get('drop_pending_on_cold_boot') is True for s in pairs),
        'external_secret_config': bool(data.get('secrets')),
    }
    return {key: 'yes' if value else 'no' for key, value in fields.items()}


def read_config_categories(path):
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_size > 2_000_000:
            raise ValueError('Unsafe config')
        import yaml
        data = yaml.safe_load(path.read_text(encoding='utf-8'))
        return summarize_config(data or {})
    except (OSError, UnicodeError, ImportError, ValueError, TypeError):
        return None
    except Exception:
        # YAML parse errors vary with installed parser versions; never print them.
        return None


def emit(key, value):
    print(key + '=' + value, flush=True)


def main():
    runtime = '/run/user/' + str(os.getuid())
    if Path(runtime, 'bus').exists():
        os.environ.setdefault('XDG_RUNTIME_DIR', runtime)
        os.environ.setdefault('DBUS_SESSION_BUS_ADDRESS', 'unix:path=' + runtime + '/bus')
    active = run('systemctl', '--user', 'is-active', '--quiet', UNIT).returncode == 0
    emit('gateway_active', 'yes' if active else 'no')
    show = run('systemctl', '--user', 'show', UNIT, '-p', 'MainPID', '-p', 'Environment',
               '-p', 'EnvironmentFiles', '-p', 'DropInPaths', '-p', 'WorkingDirectory')
    if show.returncode:
        raise ValueError('unit unavailable')
    props = dict(line.split('=', 1) for line in show.stdout.splitlines() if '=' in line)
    emit('unit_envfiles', 'yes' if props.get('EnvironmentFiles') else 'no')
    emit('unit_dropins', 'yes' if props.get('DropInPaths') else 'no')
    for label, key in (('token', 'TELEGRAM_BOT_TOKEN'), ('relay_url', 'HERMES_TELEGRAM_RELAY_URL'),
                       ('relay_secret', 'HERMES_TELEGRAM_RELAY_SECRET'), ('home', 'HERMES_HOME'),
                       ('proxy', 'TELEGRAM_PROXY'), ('managed_dir', 'HERMES_MANAGED_DIR'),
                       ('config_backend', 'HERMES_CONFIG_BACKEND')):
        unit_env = props.get('Environment', '')
        emit('unit_' + label, 'yes' if re.search(r'(?:^|\s)' + key + r'=', unit_env) else 'no')
    emit('workdir_default_home', 'yes' if props.get('WorkingDirectory') == str(HOME / '.hermes') else 'no')
    pid = props.get('MainPID', '')
    try:
        if not pid.isdigit() or int(pid) <= 0:
            raise ValueError('no pid')
        environ = (Path('/proc') / pid / 'environ').read_bytes()
        values = dict(item.split(b'=', 1) for item in environ.split(b'\0') if b'=' in item)
        emit('process_env_readable', 'yes')
        home = values.get(b'HERMES_HOME', b'')
        emit('process_home', 'default' if home in (b'', os.fsencode(HOME / '.hermes')) else 'other')
        for label, key in (('token', b'TELEGRAM_BOT_TOKEN'), ('relay_url', b'HERMES_TELEGRAM_RELAY_URL'),
                           ('relay_secret', b'HERMES_TELEGRAM_RELAY_SECRET'), ('proxy', b'TELEGRAM_PROXY'),
                           ('managed_dir', b'HERMES_MANAGED_DIR'), ('config_backend', b'HERMES_CONFIG_BACKEND')):
            emit('process_' + label, 'yes' if key in values else 'no')
    except (OSError, ValueError):
        emit('process_env_readable', 'no')
        emit('process_home', 'unknown')
        for label in ('token', 'relay_url', 'relay_secret', 'proxy', 'managed_dir', 'config_backend'):
            emit('process_' + label, 'unknown')
    for name, path in (('home', HOME / '.hermes/.env'), ('project', HOME / 'sylvie/hermes-agent/.env')):
        state, found = classify_env(path)
        emit(name + '_env', state)
        for label, key in (('token', 'TELEGRAM_BOT_TOKEN'), ('relay_url', 'HERMES_TELEGRAM_RELAY_URL'),
                           ('relay_secret', 'HERMES_TELEGRAM_RELAY_SECRET'), ('proxy', 'TELEGRAM_PROXY'),
                           ('home', 'HERMES_HOME'), ('managed_dir', 'HERMES_MANAGED_DIR'),
                           ('config_backend', 'HERMES_CONFIG_BACKEND')):
            emit(name + '_' + label + '_assignments', present(found, key) if state not in ('unsafe', 'unavailable') else 'unknown')
    for label, path in (('config', HOME / '.hermes/config.yaml'),
                        ('relay_secret_file', HOME / '.config/hermes-telegram-relay/relay-secret')):
        try:
            info = path.lstat()
            state = 'private' if stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o077 else 'other'
        except FileNotFoundError:
            state = 'absent'
        except OSError:
            state = 'unknown'
        emit(label, state)
    config = read_config_categories(HOME / '.hermes/config.yaml')
    emit('yaml_inspected', 'yes' if config is not None else 'no')
    for name in ('telegram_disabled', 'telegram_proxy', 'telegram_custom_base', 'telegram_drop_pending', 'external_secret_config'):
        emit('yaml_' + name, config[name] if config is not None else 'unknown')
    emit('legacy_gateway_json', 'yes' if (HOME / '.hermes/gateway.json').exists() else 'no')
    emit('system_managed_config', 'yes' if Path('/etc/hermes/config.yaml').exists() else 'no')
    emit('systemd_run_available', 'yes' if shutil.which('systemd-run') else 'no')
    emit('machine_arch', {'x86_64': 'amd64', 'aarch64': 'arm64'}.get(os.uname().machine, 'other'))
    emit('go_available', 'yes' if subprocess.run(['sh', '-c', 'command -v go >/dev/null'], capture_output=True, timeout=10).returncode == 0 else 'no')
    emit('lantern_socket', 'yes' if Path('/var/run/lantern/lanternd.sock').exists() else 'no')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError):
        print('inspection_failed=yes')
        raise SystemExit(1) from None
