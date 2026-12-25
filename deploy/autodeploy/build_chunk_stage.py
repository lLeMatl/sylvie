#!/usr/bin/env python3
"""Stage a second bridge on 18518 without stopping the running bridge/gateway."""
import base64
import contextlib
import io
from pathlib import Path
import runpy

root = Path(__file__).resolve().parent
output = io.StringIO()
with contextlib.redirect_stdout(output):
    namespace = runpy.run_path(str(root / 'build_bridge_stage.py'))
script = output.getvalue()
payload = namespace['payload']
for name, old, new in (
    ('bridge', b'PORT = 18517', b'PORT = 18518'),
    ('probe', b'127.0.0.1:18517', b'127.0.0.1:18518'),
):
    data = base64.b64decode(payload[name])
    if data.count(old) != 1:
        raise ValueError('Unexpected stage input')
    replacement = base64.b64encode(data.replace(old, new)).decode('ascii')
    if script.count(payload[name]) != 1:
        raise ValueError('Unexpected stage payload')
    script = script.replace(payload[name], replacement)
for old, new in (
    ('hermes-model-compression.service', 'hermes-model-chunk.service'),
    ("'127.0.0.1', 18517", "'127.0.0.1', 18518"),
    ('hermes-model-relay/compression', 'hermes-model-relay/chunked'),
    ("HERMES_TEST_LOCAL_BRIDGE='1'", "HERMES_TEST_LOCAL_BRIDGE='1', HERMES_TEST_MODEL='kitani27'"),
):
    if old not in script:
        raise ValueError('Unexpected stage layout')
    script = script.replace(old, new)
print(script, end='')
