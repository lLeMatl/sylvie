#!/usr/bin/env python3
"""Inspect fixed gateway model/runtime properties without printing values or data."""
import os
from pathlib import Path
import re
import subprocess
import sys

import yaml


def emit(name, value):
    print(name + '=' + str(value), flush=True)


def main():
    home = Path.home().resolve()
    os.environ['XDG_RUNTIME_DIR'] = '/run/user/' + str(os.getuid())
    os.environ['DBUS_SESSION_BUS_ADDRESS'] = 'unix:path=' + os.environ['XDG_RUNTIME_DIR'] + '/bus'
    result = subprocess.run(['systemctl', '--user', 'show', 'hermes-gateway.service', '-p', 'MainPID', '-p', 'ActiveState'],
                            capture_output=True, timeout=10, check=True)
    props = dict(line.split('=', 1) for line in result.stdout.decode('utf-8').splitlines() if '=' in line)
    state, pid = props.get('ActiveState', ''), props.get('MainPID', '')
    emit('runtime_service', state if state in ('active', 'inactive', 'failed', 'activating') else 'other')
    if not pid.isdigit() or pid == '0':
        raise ValueError('Missing main process')
    proc = Path('/proc') / pid
    argv = proc.joinpath('cmdline').read_bytes().split(b'\0')
    argv = [os.fsdecode(x) for x in argv if x]
    first = Path(argv[0]).name if argv else ''
    emit('runtime_command', 'python' if first.startswith('python') else 'hermes' if 'hermes' in first else 'shell' if first in ('bash', 'sh') else 'other')
    emit('runtime_argv0_absolute', 'yes' if argv and Path(argv[0]).is_absolute() else 'no')
    emit('runtime_argv0_venv', 'yes' if argv and ('/.venv/' in argv[0] or '/venv/' in argv[0]) else 'no')
    emit('runtime_executable_origin', 'system' if argv[0].startswith(('/usr/', '/bin/')) else 'home' if Path(argv[0]).is_relative_to(home) else 'other')
    emit('runtime_entry', 'module' if '-m' in argv[1:3] else 'script' if any(a.endswith('.py') for a in argv[1:4]) else 'other')
    maps = proc.joinpath('maps').read_bytes()
    emit('runtime_maps_env', 'yes' if re.search(rb'/lib/python[0-9.]+/site-packages/', maps) else 'no')
    emit('runtime_cwd_home', 'yes' if Path(os.readlink(proc / 'cwd')).is_relative_to(home) else 'no')
    environ = proc.joinpath('environ').read_bytes().split(b'\0')
    names = {part.split(b'=', 1)[0] for part in environ if b'=' in part}
    emit('runtime_virtual_env', 'yes' if b'VIRTUAL_ENV' in names else 'no')
    emit('runtime_pythonpath', 'yes' if b'PYTHONPATH' in names else 'no')
    cfg = yaml.safe_load((home / '.hermes/config.yaml').read_text(encoding='utf-8'))
    if not isinstance(cfg, dict) or not isinstance(cfg.get('model'), dict):
        raise ValueError('Unexpected model config')
    model = cfg['model']
    current_url = str(model.get('base_url') or model.get('api_base') or '').rstrip('/')
    current_model = str(model.get('default') or model.get('name') or model.get('model') or '')
    emit('runtime_route', 'ahura' if current_url == 'https://ahura.site/v1' else 'relay' if current_url == 'https://hermes-model-relay.altiora-ir.workers.dev/v1' else 'other')
    emit('runtime_model', 'puta' if current_model == 'puta' else 'kitani' if current_model == 'kitani/qwen-35b' else 'other')
    key = model.get('api_key')
    emit('runtime_key_reference', 'yes' if isinstance(key, str) and re.fullmatch(r'\$(?:\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*)', key) else 'no')
    emit('runtime_provider', str(model.get('provider')) if model.get('provider') in ('custom', 'auto', 'openai') else 'other')
    emit('runtime_model_keys', str(len(model)))
    emit('runtime_fallback', 'present' if any(k in cfg for k in ('fallback', 'fallbacks', 'fallback_models')) else 'absent')
    emit('runtime_streaming', 'on' if isinstance(cfg.get('streaming'), dict) and cfg['streaming'].get('enabled') is True else 'other')
    print('runtime_inspection=complete', flush=True)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, UnicodeError, subprocess.SubprocessError, yaml.YAMLError):
        print('runtime_inspection=failed', flush=True)
        raise SystemExit(1) from None
