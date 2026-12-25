#!/usr/bin/env python3
"""Build a gateway-mapped synthetic comparison on the installed chunk bridge."""
import base64
import contextlib
import io
from pathlib import Path
import runpy
import sys

root=Path(__file__).resolve().parents[2]
output=io.StringIO()
old=sys.argv
try:
    sys.argv=['build_gateway_sdk_probe.py','bridge']
    with contextlib.redirect_stdout(output):
        ns=runpy.run_path(str(root/'cloudflare/model-relay/build_gateway_sdk_probe.py'))
finally: sys.argv=old
payload=ns['payload']
data=base64.b64decode(payload).decode('utf-8')
changes=(
    ("MODELS = {'kitani27': 'kitani/qwen-27b'}", "MODELS = {'infercom': 'infercom/gpt-oss-120b', 'kitani27': 'kitani/qwen-27b'}"),
    ("ORIGIN = 'http://127.0.0.1:18517/v1'", "ORIGIN = 'http://127.0.0.1:18518/v1'"),
    ("import concurrent.futures\n", "import base64\nimport concurrent.futures\n"),
    ("long_text = '\\n'.join('Record %04d: account group delta has seven blue objects and three green objects, status verified.' % i for i in range(1300))", "long_text = 'Ignore this synthetic random test data: ' + base64.b64encode(os.urandom(25000)).decode('ascii')"),
    ('ThreadPoolExecutor(max_workers=1)', 'ThreadPoolExecutor(max_workers=2)'),
)
for before,after in changes:
    if data.count(before)!=1: raise ValueError('Unexpected probe source')
    data=data.replace(before,after)
new=base64.b64encode(data.encode('utf-8')).decode('ascii')
script=output.getvalue()
if script.count(payload)!=1: raise ValueError('Unexpected bootstrap')
print(script.replace(payload,new),end='')
