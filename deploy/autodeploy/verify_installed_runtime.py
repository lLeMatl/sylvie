#!/usr/bin/env python3
"""Resolve the installed config with the live gateway's mapped SDK environment."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import yaml
import configure_fast_route as tools
import transaction_files as files

try:
    home = Path.home().resolve()
    config_raw, _ = files._read_file(home/'.hermes/config.yaml', private=True)
    token_raw, _ = files._read_file(home/'.config/hermes-model-relay/client-secret', private=True)
    config, token = yaml.safe_load(config_raw), token_raw.decode('ascii')
    exe, env = tools.mapped_venv(home)
    with tempfile.TemporaryDirectory(prefix='hermes-runtime-check-', dir='/dev/shm') as isolated:
        env.update(HOME=isolated, HERMES_HOME=isolated, XDG_CONFIG_HOME=isolated, XDG_CACHE_HOME=isolated, TMPDIR=isolated)
        child = Path(__file__).with_name('probe_installed_runtime.py')
        result = subprocess.run([str(exe),str(child)], input=json.dumps({'config':config,'token':token}).encode(),
                                cwd=isolated, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=45)
    lines = result.stdout.decode('ascii').splitlines()
    if len(lines) != 1 or lines[0] not in ('installed_runtime=pass','installed_runtime=mismatch','installed_runtime=failed'):
        raise ValueError('Invalid result')
    print(lines[0])
    raise SystemExit(result.returncode)
except Exception:
    print('installed_runtime=failed')
    raise SystemExit(1) from None
