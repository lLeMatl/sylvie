#!/usr/bin/env python3
"""Re-run only the non-polling adapter probe in an existing private candidate.

The probe script arrives on stdin. It is the sole staged file overwritten; no
live checkout, production home, systemd unit or Telegram update is modified.
"""
import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess
import sys


def main():
    if len(sys.argv) != 4:
        raise ValueError('Invalid arguments')
    target, run_id, origin = sys.argv[1:]
    if not re.fullmatch(r'[a-f0-9]{40}', target) or not re.fullmatch(r'[1-9][0-9]{0,19}', run_id):
        raise ValueError('Invalid candidate')
    if not re.fullmatch(r'https://hermes-telegram-relay\.[a-z0-9-]+\.workers\.dev', origin):
        raise ValueError('Invalid origin')
    home = Path.home().resolve()
    base = home / '.local/share/hermes-relay-candidates'
    stage = base / (target + '-' + run_id)
    for path in (base, stage):
        info = path.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or path.resolve() != path:
            raise ValueError('Unsafe candidate')
    source = stage / 'source'
    probe = source / 'hermes-agent/relay_candidate_probe.py'
    info = probe.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or probe.resolve() != probe:
        raise ValueError('Unsafe probe path')
    content = sys.stdin.buffer.read(100_001)
    if len(content) == 0 or len(content) > 100_000:
        raise ValueError('Invalid probe')
    fd = os.open(probe, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(content)
    launcher = source / 'hermes-agent/.hermes/bin/hermes'
    if launcher.is_symlink() or not launcher.is_file() or not os.access(launcher, os.X_OK):
        raise ValueError('Candidate launcher unavailable')
    env = {'PATH': '/usr/local/bin:/usr/bin:/bin', 'HOME': str(stage / 'isolated-home'), 'LANG': 'C.UTF-8',
           'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_TERMINAL_PROMPT': '0',
           'GIT_OPTIONAL_LOCKS': '0', 'PYTHONDONTWRITEBYTECODE': '1', 'HERMES_HOME': str(source),
           'HERMES_RUNTIME_DIR': str(source / 'tools'), 'XDG_CACHE_HOME': str(stage / 'cache'),
           'UV_CACHE_DIR': str(stage / 'uv-cache'), 'UV_PYTHON_INSTALL_DIR': str(stage / 'uv-python'),
           'TMPDIR': str(stage), 'HERMES_TELEGRAM_RELAY_URL': origin,
           'RELAY_SECRET_FILE': str(home / '.config/hermes-telegram-relay/relay-secret')}
    runtime = '/run/user/' + str(os.getuid())
    if Path(runtime, 'bus').exists():
        env['XDG_RUNTIME_DIR'] = runtime
        env['DBUS_SESSION_BUS_ADDRESS'] = 'unix:path=' + runtime + '/bus'
    def active():
        return subprocess.run(['systemctl', '--user', 'is-active', '--quiet', 'hermes-gateway.service'],
                              env=env, capture_output=True, timeout=15).returncode == 0
    if not active():
        raise ValueError('Gateway not active')
    print('dependency_prepare=started', flush=True)
    try:
        install = subprocess.run([str(launcher), '--run-module', 'pm.cli', 'install', '--extra', 'telegram'],
                                 cwd=source / 'hermes-agent', env=env, capture_output=True, timeout=600)
    except subprocess.TimeoutExpired:
        print('dependency_prepare=timeout', flush=True)
        raise ValueError('Candidate dependency installation timed out') from None
    if install.returncode:
        print('dependency_prepare=failed', flush=True)
        raise ValueError('Candidate dependency installation failed')
    print('dependency_prepare=success', flush=True)
    # The service will use a Hermes home distinct from the release's dependency
    # owner. Test both the owner's isolated home and a second disposable home;
    # neither is the production Hermes home.
    borrowed = stage / ('borrowed-home-' + str(os.getpid()))
    borrowed.mkdir(mode=0o700)
    if borrowed.is_symlink() or borrowed.resolve() != borrowed:
        raise ValueError('Unsafe borrowed home')
    # PM selects dependencies per (home, checkout). Link only this candidate's
    # isolated install state into the disposable borrowing home; never link or
    # change the production Hermes home here. This is an explicit compatibility
    # experiment, not a production cutover.
    key = hashlib.sha256(str((source / 'hermes-agent').resolve()).encode()).hexdigest()[:16]
    owner_state = source / 'installs' / key
    if owner_state.is_symlink() or not owner_state.is_dir() or not (owner_state / 'facts.json').is_file():
        raise ValueError('Candidate dependency state unavailable')
    (borrowed / 'installs').mkdir(mode=0o700)
    (borrowed / 'installs' / key).symlink_to(owner_state, target_is_directory=True)
    allowed = {b'probe_phase=started', b'probe_phase=imports', b'probe_phase=config', b'probe_phase=transport', b'probe_phase=getme',
               b'candidate_synthetic_config=success', b'candidate_real_adapter_getme=success'}
    errors = {('probe_error=' + value).encode() for value in ('ValueError', 'OSError', 'ImportError',
              'ModuleNotFoundError', 'RuntimeError', 'NetworkError', 'TimedOut', 'InvalidToken', 'Forbidden', 'other')}
    errors |= {('probe_missing=' + value).encode() for value in ('telegram', 'ruamel', 'truststore', 'yaml', 'httpx', 'dotenv', 'pydantic', 'openai', 'other')}
    for label, hermes_home in (('owner', source), ('borrowed', borrowed)):
        print('probe_home=' + label, flush=True)
        try:
            result = subprocess.run([str(launcher), '--run-module', 'relay_candidate_probe'], cwd=source / 'hermes-agent',
                                    env={**env, 'HERMES_HOME': str(hermes_home)}, capture_output=True, timeout=120)
            output, stderr, code = result.stdout, result.stderr, result.returncode
        except subprocess.TimeoutExpired as exc:
            output, stderr, code = exc.stdout or b'', exc.stderr or b'', 124
        lines = output.splitlines()
        for line in lines:
            if line in allowed or line in errors:
                print(line.decode('ascii'))
        if code == 124:
            print('probe_timed_out=yes')
        if code or b'candidate_real_adapter_getme=success' not in lines or b'candidate_synthetic_config=success' not in lines:
            # No stderr is forwarded. Emit fixed categories only, including
            # failures before the probe's own Python module is entered.
            print('launcher_exit=' + str(code))
            print('launcher_output=' + ('yes' if output or stderr else 'no'))
            combined = (output + b'\n' + stderr).lower()
            patterns = {'traceback': b'traceback (most recent call last)', 'sync': b'dependency sync',
                        'permission': b'permissionerror', 'missing_module': b'no module named',
                        'no_space': b'no space left on device', 'lock': b'update is still running',
                        'runtime_error': b'runtimeerror', 'import_error': b'importerror',
                        'hermes': b'hermes:', 'failed': b'failed', 'error': b'error', 'killed': b'killed',
                        'uv': b'uv ', 'python': b'python', 'refused': b'refus'}
            for name, pattern in patterns.items():
                if pattern in combined:
                    print('launcher_issue=' + name)
            if active():
                print('original_gateway_still_active=yes')
            raise ValueError('Probe did not pass')
    if not active():
        raise ValueError('Gateway not active after preflight')
    print('borrowed_home_probe=success')
    print('original_gateway_still_active=yes')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError):
        print('Candidate probe did not pass; details suppressed.', file=sys.stderr)
        raise SystemExit(1) from None
