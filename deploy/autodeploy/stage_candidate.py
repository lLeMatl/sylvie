#!/usr/bin/env python3
"""Build an isolated gateway candidate, preserving live checkout changes.

This is a deliberately limited staging operation, NOT a deploy: it never
edits the live checkout or Hermes home, never starts a gateway or a poller,
and never touches systemd definitions. The caller streams a small allowlisted
Git archive through stdin. Diagnostic details are kept in a private directory;
only fixed result codes leave the machine.
"""
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tarfile

BASE = '439ff8b46ae8004254e2ff7e5cb8f88befb6ff7e'
OVERLAY = (
    'hermes-agent/plugins/platforms/telegram/adapter.py',
    'hermes-agent/plugins/platforms/telegram/standalone.py',
    'hermes-agent/plugins/platforms/telegram/telegram_network.py',
    'hermes-agent/terminal_backends/local_env_policy.py',
)
PROBE = 'deploy/autodeploy/probe_candidate.py'


def extract_overlay(stream):
    """Accept only the expected files, exactly once, from a bounded archive."""
    result = {}
    allowed = (*OVERLAY, PROBE)
    directories = {str(parent) for name in allowed for parent in Path(name).parents if str(parent) != '.'}
    with tarfile.open(fileobj=stream, mode='r|*') as archive:
        for member in archive:
            if member.isdir() and member.name.rstrip('/') in directories:
                continue
            if member.name not in allowed or member.name in result or not member.isfile() or member.size > 1_000_000:
                raise ValueError('Unexpected input archive member')
            item = archive.extractfile(member)
            if item is None:
                raise ValueError('Missing input archive member')
            result[member.name] = item.read(1_000_001)
    if set(result) != set((*OVERLAY, PROBE)):
        raise ValueError('Incomplete input archive')
    return result


def check_status(data):
    """Permit only unstaged tracked edits outside the relay overlay."""
    entries = data.split(b'\0')
    if entries[-1] != b'':
        raise ValueError('Invalid status')
    for entry in entries[:-1]:
        if len(entry) < 4 or entry[2:3] != b' ':
            raise ValueError('Invalid status entry')
        status, name = entry[:2], entry[3:]
        if status[:1] != b' ' or status[1:2] not in (b'M', b'D') or name in {p.encode() for p in OVERLAY}:
            raise ValueError('Unsupported live checkout changes')


def execute(args, *, env, cwd=None, input=None, timeout=60, output=None):
    if output is None:
        result = subprocess.run(args, cwd=cwd, env=env, input=input, capture_output=True, timeout=timeout)
    else:
        result = subprocess.run(args, cwd=cwd, env=env, input=input, stdout=output, stderr=subprocess.STDOUT, timeout=timeout)
    if result.returncode:
        raise ValueError('A staging operation failed')
    return result.stdout if output is None else b''


def main():
    if len(sys.argv) != 4:
        raise ValueError('Invalid arguments')
    target, run_id, origin = sys.argv[1:]
    if not re.fullmatch(r'[a-f0-9]{40}', target) or not re.fullmatch(r'[1-9][0-9]{0,19}', run_id):
        raise ValueError('Invalid target')
    if not re.fullmatch(r'https://hermes-telegram-relay\.[a-z0-9-]+\.workers\.dev', origin):
        raise ValueError('Invalid origin')
    overlay = extract_overlay(sys.stdin.buffer)
    home = Path.home().resolve()
    live = home / 'sylvie'
    if live.is_symlink() or not (live / '.git').is_dir():
        raise ValueError('Unexpected live checkout')
    os.umask(0o077)
    base = home / '.local/share/hermes-relay-candidates'
    base.mkdir(parents=True, mode=0o700, exist_ok=True)
    info = base.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or base.resolve() != base:
        raise ValueError('Unsafe staging directory')
    if shutil.disk_usage(base).free < 6 * 1024**3:
        raise ValueError('Insufficient free space for isolated build')
    stage = base / (target + '-' + run_id)
    stage.mkdir(mode=0o700)  # Refuse reuse rather than deleting an existing candidate.
    isolated_home = stage / 'isolated-home'
    isolated_home.mkdir(mode=0o700)
    candidate = stage / 'source'
    env = {'PATH': '/usr/local/bin:/usr/bin:/bin', 'HOME': str(isolated_home), 'LANG': 'C.UTF-8',
           'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_TERMINAL_PROMPT': '0',
           'GIT_OPTIONAL_LOCKS': '0', 'PYTHONDONTWRITEBYTECODE': '1'}
    runtime = '/run/user/' + str(os.getuid())
    if Path(runtime, 'bus').exists():
        env['XDG_RUNTIME_DIR'] = runtime
        env['DBUS_SESSION_BUS_ADDRESS'] = 'unix:path=' + runtime + '/bus'
    execute(['systemctl', '--user', 'is-active', '--quiet', 'hermes-gateway.service'], env=env)
    def git(*args, repo=live, **kwargs):
        return execute(['git', '-C', str(repo), *args], env=env, **kwargs)
    if git('rev-parse', 'HEAD').strip().decode() != BASE or git('symbolic-ref', '--quiet', '--short', 'HEAD').strip() != b'main':
        raise ValueError('Live checkout changed')
    if git('remote', 'get-url', 'origin').strip() not in (
            b'https://github.com/lLeMatl/sylvie.git', b'https://github.com/lLeMatl/sylvie',
            b'git@github.com:lLeMatl/sylvie.git', b'git@github.com:lLeMatl/sylvie'):
        raise ValueError('Unexpected repository')
    check_status(git('status', '--porcelain=v1', '-z', '--untracked-files=all', timeout=120))
    patch = git('diff', '--binary', '--full-index', 'HEAD', '--', timeout=120)
    if len(patch) > 10_000_000:
        raise ValueError('Local patch too large')
    print('stage_step=copy', flush=True)
    with (stage / 'setup.log').open('wb') as log:
        execute(['git', '-c', 'core.hooksPath=/dev/null', 'clone', '--local', '--no-hardlinks', '--no-checkout', '--no-tags', str(live), str(candidate)], env=env, timeout=300, output=log)
        git('-c', 'core.hooksPath=/dev/null', 'checkout', '--detach', BASE, repo=candidate, timeout=300, output=log)
        if patch:
            git('apply', '--check', '-', repo=candidate, input=patch, timeout=120, output=log)
            git('apply', '-', repo=candidate, input=patch, timeout=120, output=log)
        del patch
        for name in OVERLAY:
            path = candidate / name
            if path.is_symlink() or not path.is_file():
                raise ValueError('Unsafe overlay destination')
            path.write_bytes(overlay[name])
        (candidate / 'hermes-agent/relay_candidate_probe.py').write_bytes(overlay[PROBE])
        runtime_env = {**env, 'HERMES_HOME': str(candidate), 'HERMES_RUNTIME_DIR': str(candidate / 'tools'),
                       'XDG_CACHE_HOME': str(stage / 'cache'), 'UV_CACHE_DIR': str(stage / 'uv-cache'),
                       'UV_PYTHON_INSTALL_DIR': str(stage / 'uv-python'), 'TMPDIR': str(stage)}
        print('stage_step=dependencies', flush=True)
        execute(['bash', 'setup-hermes.sh', '--runtime-only'], env=runtime_env, cwd=candidate / 'hermes-agent', timeout=1200, output=log)
        launcher = candidate / 'hermes-agent/.hermes/bin/hermes'
        if not launcher.is_file() or not os.access(launcher, os.X_OK):
            raise ValueError('Candidate launcher missing')
        # Messaging platforms are lazy extras and are not in the default
        # Hermes [all] closure. Install the locked Telegram extra here, in
        # the candidate's private dependency store, before importing adapter.
        print('stage_step=telegram_dependency', flush=True)
        execute([str(launcher), '--run-module', 'pm.cli', 'install', '--extra', 'telegram'],
                env=runtime_env, cwd=candidate / 'hermes-agent', timeout=600, output=log)
        # The candidate's own isolated installation home already contains the
        # selected dependency generation. Production-home borrowing is a
        # separate compatibility check, not assumed by this preflight.
        probe_env = {**runtime_env, 'HERMES_TELEGRAM_RELAY_URL': origin,
                     'RELAY_SECRET_FILE': str(home / '.config/hermes-telegram-relay/relay-secret')}
        print('stage_step=adapter_probe', flush=True)
        execute([str(launcher), '--run-module', 'relay_candidate_probe'], env=probe_env,
                cwd=candidate / 'hermes-agent', timeout=120, output=log)
    execute(['systemctl', '--user', 'is-active', '--quiet', 'hermes-gateway.service'], env=env)
    manifest = {'target': target, 'base': BASE, 'run_id': run_id, 'probe': 'actual-adapter-getme-no-polling'}
    (stage / 'manifest.json').write_text(json.dumps(manifest) + '\n', encoding='ascii')
    print('candidate_staged=yes')
    print('candidate_adapter_getme=yes')
    print('original_gateway_still_active=yes')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, UnicodeError, tarfile.TarError, subprocess.SubprocessError):
        print('Candidate staging failed safely; live gateway was not stopped. Details suppressed.', file=sys.stderr)
        raise SystemExit(1) from None
