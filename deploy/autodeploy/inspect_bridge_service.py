#!/usr/bin/env python3
"""Report only fixed categories about bridge service and port."""
import os
import socket
import subprocess

uid = os.getuid()
runtime = '/run/user/' + str(uid)
env = dict(os.environ, XDG_RUNTIME_DIR=runtime, DBUS_SESSION_BUS_ADDRESS='unix:path=' + runtime + '/bus')
for field in ('LoadState', 'ActiveState', 'SubState', 'UnitFileState'):
    try:
        cp = subprocess.run(['systemctl', '--user', 'show', 'hermes-model-compression.service', '-p', field, '--value'], env=env, capture_output=True, timeout=15)
        value = cp.stdout.decode('ascii').strip()
        allowed = {'loaded', 'not-found', 'inactive', 'active', 'failed', 'activating', 'deactivating', 'running', 'dead', 'stop-sigterm', 'stop-sigkill', 'enabled', 'disabled', 'static', 'not-found', ''}
        print('service_' + field.lower() + '=' + (value if value in allowed and value else 'other'))
    except (OSError, ValueError, UnicodeError, subprocess.SubprocessError):
        print('service_' + field.lower() + '=error')
try:
    with socket.create_connection(('127.0.0.1', 18517), timeout=2):
        print('service_port=open')
except OSError:
    print('service_port=closed')
