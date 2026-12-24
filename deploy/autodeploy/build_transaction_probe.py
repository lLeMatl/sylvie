#!/usr/bin/env python3
"""Emit a self-contained, secret-free temporary systemd transaction probe."""
import base64
from pathlib import Path

root = Path(__file__).resolve().parent
names = ('probe_transaction_systemd.py', 'transaction_files.py', 'transaction_control.py')
payload = {name: base64.b64encode((root / name).read_bytes()).decode('ascii') for name in names}
print('import base64, os, pathlib, re, subprocess, sys, tempfile')
print('payload = ' + repr(payload))
print('''
os.umask(0o077)
# SSH and systemd may have different private /tmp namespaces. Shared memory
# is used only for synthetic, non-secret files and is visible to both.
with tempfile.TemporaryDirectory(prefix='hermes-relay-sandbox-', dir='/dev/shm') as name:
    root = pathlib.Path(name)
    for filename, value in payload.items():
        (root / filename).write_bytes(base64.b64decode(value))
    try:
        result = subprocess.run([sys.executable, str(root / 'probe_transaction_systemd.py'), *sys.argv[1:]],
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=120)
    except subprocess.SubprocessError:
        print('sandbox_transaction_probe=failed')
        raise SystemExit(1)
    allowed = {b'sandbox_before_start_recovery=success', b'sandbox_after_start_fenced=success',
               b'original_gateway_still_active=yes', b'sandbox_transaction_probe=failed'}
    lines = result.stdout.splitlines()
    if any(line not in allowed and not re.fullmatch(rb'(?:(?:controller|watchdog)_)?sandbox_error=[a-z_]+|(?:watchdog_(?:loadstate|activestate|result|execmainstatus|timer|wait|command|stack|trace|step)|fixture_(?:active|activestate|substate|result))=[a-z0-9_-]{1,40}', line) for line in lines):
        print('sandbox_transaction_probe=failed')
        raise SystemExit(1)
    for line in lines:
        print(line.decode('ascii'))
    raise SystemExit(result.returncode)
''')
