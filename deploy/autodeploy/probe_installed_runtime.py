#!/usr/bin/env python3
"""Check runtime provider selection using a private config supplied on stdin."""
import json
import sys

try:
    data = json.loads(sys.stdin.read(2_000_000))
    config, token = data['config'], data['token']
    from hermes_cli.runtime_provider import frozen_runtime_config, resolve_runtime_with_fallback, _get_model_config
    with frozen_runtime_config(config):
        model = _get_model_config().get('default')
        runtime, fallback = resolve_runtime_with_fallback(config, target_model=model)
    correct = (model == 'kitani/qwen-27b' and runtime.get('provider') == 'custom' and
               str(runtime.get('base_url') or '').rstrip('/') == 'http://127.0.0.1:18518/v1' and
               runtime.get('api_key') == token and fallback is None)
    print('installed_runtime=' + ('pass' if correct else 'mismatch'))
except Exception:
    print('installed_runtime=failed')
    raise SystemExit(1) from None
