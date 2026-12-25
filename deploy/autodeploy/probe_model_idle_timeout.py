#!/usr/bin/env python3
"""Check model-scoped timeout resolution in an isolated gateway-like process."""
from types import SimpleNamespace
try:
    from agent import chat_completion_helpers as h
    from hermes_cli.timeouts import get_provider_stale_timeout
    from hermes_cli.config import load_config_readonly
    from hermes_cli.runtime_provider import frozen_runtime_config, resolve_runtime_with_fallback, _get_model_config
    cfg=load_config_readonly()
    with frozen_runtime_config(cfg):
        selected=_get_model_config().get('default')
        runtime, route_fallback=resolve_runtime_with_fallback(cfg,target_model=selected)
    primary=SimpleNamespace(provider='custom',model='kitani/qwen-27b',base_url='http://127.0.0.1:18518/v1')
    fallback=SimpleNamespace(provider='custom',model='puta',base_url='https://ahura.site/v1')
    good=(selected==primary.model and runtime.get('provider')=='custom'
          and str(runtime.get('base_url') or '').rstrip('/')==primary.base_url
          and runtime.get('api_key')==cfg.get('model',{}).get('api_key') and route_fallback is None
          and h.waits_like_local(primary.base_url,primary.provider)
          and h._stream_stale_timeout_is_explicit(primary)
          and get_provider_stale_timeout(primary.provider,primary.model)==60
          and h._cloud_stale_timeout_for(primary,{'model':primary.model,'messages':[]})==60
          and get_provider_stale_timeout(fallback.provider,fallback.model) is None)
    print('idle_probe='+('pass' if good else 'mismatch'),flush=True)
    raise SystemExit(0 if good else 1)
except Exception:
    print('idle_probe=failed',flush=True)
    raise SystemExit(1) from None
