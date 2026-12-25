#!/usr/bin/env python3
"""Check model-scoped timeout resolution in an isolated gateway-like process."""
from types import SimpleNamespace
try:
    from agent import chat_completion_helpers as h
    from hermes_cli.timeouts import get_provider_stale_timeout
    primary=SimpleNamespace(provider='custom',model='kitani/qwen-27b',base_url='http://127.0.0.1:18518/v1')
    fallback=SimpleNamespace(provider='custom',model='puta',base_url='https://ahura.site/v1')
    good=(h.waits_like_local(primary.base_url,primary.provider)
          and h._stream_stale_timeout_is_explicit(primary)
          and get_provider_stale_timeout(primary.provider,primary.model)==60
          and h._cloud_stale_timeout_for(primary,{'model':primary.model,'messages':[]})==60
          and get_provider_stale_timeout(fallback.provider,fallback.model) is None)
    print('idle_probe='+('pass' if good else 'mismatch'),flush=True)
    raise SystemExit(0 if good else 1)
except Exception:
    print('idle_probe=failed',flush=True)
    raise SystemExit(1) from None
