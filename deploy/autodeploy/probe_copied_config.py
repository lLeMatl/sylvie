#!/usr/bin/env python3
"""Probe copied production config in tmpfs, without polling or modifying it.

Runs the candidate's actual gateway config loader and adapter getMe. This
cannot represent external secret providers, managed overlays or user plugins;
it refuses known external sources and never starts a gateway. The private
throwaway home and copied secrets are removed on normal exit.
"""
import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile


def private_file(path, *, required=True):
    try:
        info = path.lstat()
    except FileNotFoundError:
        if required:
            raise ValueError('Required file absent') from None
        return None
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
            or info.st_size > 2_000_000 or path.resolve() != path):
        raise ValueError('Unsafe private input')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as source:
        data = source.read(2_000_001)
    if len(data) > 2_000_000:
        raise ValueError('Input too large')
    return data


def render_env(raw, origin, secret):
    text = raw.decode('utf-8')
    if '\x00' in text:
        raise ValueError('NUL in environment')
    output, count = [], 0
    assign = re.compile(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$')
    for line in text.splitlines(keepends=True):
        match = assign.match(line.rstrip('\r\n'))
        if match and match.group(1) in ('HERMES_TELEGRAM_RELAY_URL', 'HERMES_TELEGRAM_RELAY_SECRET', 'HERMES_CONFIG_BACKEND', 'HERMES_MANAGED_DIR'):
            raise ValueError('Unexpected config source')
        if match and match.group(1) == 'TELEGRAM_BOT_TOKEN':
            value = match.group(2)
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
                value = value[1:-1]
            if not re.fullmatch(r'[0-9]+:[A-Za-z0-9_-]+', value) or value == '0:relay':
                raise ValueError('Unexpected token')
            output.append('TELEGRAM_BOT_TOKEN=0:relay\n')
            count += 1
        else:
            output.append(line)
    if count != 1:
        raise ValueError('Ambiguous token')
    if output and not output[-1].endswith(('\n', '\r')):
        output.append('\n')
    output.append('HERMES_TELEGRAM_RELAY_URL=' + origin + '\n')
    output.append('HERMES_TELEGRAM_RELAY_SECRET=' + secret + '\n')
    return ''.join(output).encode('utf-8')


def main():
    if len(sys.argv) != 4:
        raise ValueError('Invalid args')
    target, run_id, origin = sys.argv[1:]
    if (not re.fullmatch(r'[a-f0-9]{40}', target) or not re.fullmatch(r'[1-9][0-9]{0,19}', run_id)
            or not re.fullmatch(r'https://hermes-telegram-relay\.[a-z0-9-]+\.workers\.dev', origin)):
        raise ValueError('Invalid target')
    home = Path.home().resolve()
    base = home / '.local/share/hermes-relay-candidates'
    stage = base / (target + '-' + run_id)
    for item in (base, stage):
        info = item.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or item.resolve() != item:
            raise ValueError('Unsafe stage')
    source = stage / 'source/hermes-agent'
    launcher = source / '.hermes/bin/hermes'
    probe = source / 'relay_candidate_probe.py'
    if launcher.is_symlink() or not launcher.is_file() or not os.access(launcher, os.X_OK):
        raise ValueError('No launcher')
    if not probe.is_file() or probe.is_symlink() or probe.stat().st_uid != os.getuid():
        raise ValueError('No probe')
    payload = sys.stdin.buffer.read(100_001)
    if not payload or len(payload) > 100_000:
        raise ValueError('Invalid probe')
    fd = os.open(probe, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW)
    with os.fdopen(fd, 'wb') as f:
        f.write(payload)
    print('copied_probe_phase=inputs', flush=True)
    live = home / '.hermes'
    if any(p.exists() for p in (live / '.op.env', live / 'gateway.json', Path('/etc/hermes/config.yaml'))):
        raise ValueError('Unsupported external config source')
    raw_env = private_file(live / '.env')
    config = private_file(live / 'config.yaml')
    project_env = private_file(home / 'sylvie/hermes-agent/.env')
    secret_path = home / '.config/hermes-telegram-relay/relay-secret'
    secret = private_file(secret_path).decode('ascii')
    if not re.fullmatch(r'[A-Za-z0-9_-]{32,128}', secret):
        raise ValueError('Invalid secret')
    rendered = render_env(raw_env, origin, secret)
    # Refuse additional project-level route/remote backend assignments; actual
    # precedence involving such values would need an expanded preflight.
    if re.search(rb'(?im)^\s*(?:export\s+)?(?:TELEGRAM_BOT_TOKEN|HERMES_TELEGRAM_RELAY_URL|HERMES_TELEGRAM_RELAY_SECRET|HERMES_CONFIG_BACKEND|HERMES_MANAGED_DIR)\s*=', project_env):
        raise ValueError('Unsupported project configuration')
    key = hashlib.sha256(str(source.resolve()).encode()).hexdigest()[:16]
    owner_state = stage / 'source/installs' / key
    if owner_state.is_symlink() or not (owner_state / 'facts.json').is_file():
        raise ValueError('Candidate state absent')
    runtime = '/run/user/' + str(os.getuid())
    env = {'PATH': '/usr/local/bin:/usr/bin:/bin', 'HOME': str(stage / 'isolated-home'), 'LANG': 'C.UTF-8',
           'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_TERMINAL_PROMPT': '0',
           'GIT_OPTIONAL_LOCKS': '0', 'PYTHONDONTWRITEBYTECODE': '1', 'HERMES_RUNTIME_DIR': str(stage / 'source/tools'),
           'XDG_CACHE_HOME': str(stage / 'cache'), 'UV_CACHE_DIR': str(stage / 'uv-cache'),
           'UV_PYTHON_INSTALL_DIR': str(stage / 'uv-python'), 'TMPDIR': str(stage),
           'PROBE_COPIED_CONFIG': '1', 'PROBE_EXPECTED_ORIGIN': origin, 'RELAY_SECRET_FILE': str(secret_path)}
    if Path(runtime, 'bus').exists():
        env['XDG_RUNTIME_DIR'] = runtime
        env['DBUS_SESSION_BUS_ADDRESS'] = 'unix:path=' + runtime + '/bus'
    def active():
        return subprocess.run(['systemctl', '--user', 'is-active', '--quiet', 'hermes-gateway.service'], env=env,
                              capture_output=True, timeout=15).returncode == 0
    if not active():
        raise ValueError('Gateway inactive')
    # /dev/shm is a private tmpfs in the target environment; do not put copies
    # of unrelated model credentials in a persisted checkout or artifact.
    root = Path('/dev/shm')
    mounts = Path('/proc/mounts').read_text(encoding='ascii').splitlines()
    if (not root.is_dir() or not os.access(root, os.W_OK)
            or not any(len(parts := line.split()) >= 3 and parts[1:3] == ['/dev/shm', 'tmpfs'] for line in mounts)):
        raise ValueError('No shared memory tmpfs')
    os.umask(0o077)
    print('copied_probe_phase=tmpfs', flush=True)
    with tempfile.TemporaryDirectory(prefix='hermes-relay-probe-', dir=root) as tmp:
        temp = Path(tmp)
        (temp / '.env').write_bytes(rendered)
        (temp / 'config.yaml').write_bytes(config)
        (temp / 'project.env').write_bytes(project_env)
        (temp / 'installs').mkdir(mode=0o700)
        (temp / 'installs' / key).symlink_to(owner_state, target_is_directory=True)
        print('copied_probe_phase=launcher', flush=True)
        result = subprocess.run([str(launcher), '--run-module', 'relay_candidate_probe'], cwd=source,
                                env={**env, 'HERMES_HOME': str(temp), 'COPIED_PROJECT_ENV': str(temp / 'project.env')},
                                capture_output=True, timeout=150)
        allowed = {b'probe_phase=started', b'probe_phase=imports', b'probe_phase=config', b'probe_phase=transport',
                   b'probe_phase=getme', b'candidate_copied_config=success', b'candidate_real_adapter_getme=success'}
        errors = {('probe_error=' + value).encode() for value in ('ValueError', 'OSError', 'ImportError', 'ModuleNotFoundError',
                  'RuntimeError', 'NetworkError', 'TimedOut', 'InvalidToken', 'Forbidden', 'other')}
        for line in result.stdout.splitlines():
            if line in allowed or line in errors:
                print(line.decode('ascii'), flush=True)
        if (result.returncode or b'candidate_real_adapter_getme=success' not in result.stdout.splitlines()
                or b'candidate_copied_config=success' not in result.stdout.splitlines()):
            raise ValueError('Copied config probe failed')
    if not active():
        raise ValueError('Gateway inactive after probe')
    print('copied_config_probe=success')
    print('original_gateway_still_active=yes')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, UnicodeError, subprocess.SubprocessError):
        print('copied_config_probe=failed')
        raise SystemExit(1) from None
