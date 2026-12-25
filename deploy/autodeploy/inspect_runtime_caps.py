#!/usr/bin/env python3
"""Inspect gateway-equivalent browser availability and model idle deadline."""
from types import SimpleNamespace
import os
from pathlib import Path
import re

try:
    from agent import chat_completion_helpers as h
    from hermes_cli.timeouts import get_provider_default_stale_timeout
    from browser.launcher import _resolve_executable
    from tools.browser_use_cli import _find_cli
    agent = SimpleNamespace(provider='custom', model='kitani/qwen-27b', base_url='http://127.0.0.1:18518/v1')
    local=h.waits_like_local(agent.base_url, agent.provider)
    explicit=h._stream_stale_timeout_is_explicit(agent)
    if not explicit and local and get_provider_default_stale_timeout(agent.provider, local=True) is None:
        timeout=h._local_stream_stale_timeout_default()
        mode='local'
    else:
        timeout=h._cloud_stale_timeout_for(agent, {'model':agent.model,'messages':[]})
        mode='explicit' if explicit else 'default'
    if not isinstance(timeout,(float,int)) or not 0 < timeout <= 36000: raise ValueError('Invalid timeout')
    print('caps_stream_timeout_seconds='+str(round(timeout)))
    print('caps_stream_timeout_kind='+mode)
    print('caps_browser_chromium='+('yes' if _resolve_executable() else 'no'))
    print('caps_browser_harness='+('yes' if _find_cli() else 'no'))
    import yaml
    config=yaml.safe_load((Path.home()/'.hermes/config.yaml').read_bytes()) or {}
    def kind(value): return 'absent' if value is None else 'mapping' if isinstance(value,dict) else 'other'
    providers=config.get('providers')
    custom=providers.get('custom') if isinstance(providers,dict) else None
    models=custom.get('models') if isinstance(custom,dict) else None
    model=models.get(agent.model) if isinstance(models,dict) else None
    for key,value in (('providers',providers),('custom',custom),('models',models),('model',model)):
        print('caps_config_'+key+'='+kind(value))
    print('caps_config_stale='+('yes' if isinstance(model,dict) and 'stale_timeout_seconds' in model else 'no'))
    path=Path.home()/'.hermes/logs/agent.log'
    with path.open('rb') as stream:
        stream.seek(0,2); stream.seek(max(0,stream.tell()-4_000_000))
        lines=stream.read().decode('utf-8','replace').splitlines()
    times=[]
    for line in lines:
        if 'kitani/qwen-27b' not in line.lower(): continue
        match=re.search(r'\bAPI call #\d+:.*?\blatency=([0-9]+(?:\.[0-9]+)?)s\b',line,re.I)
        if match:
            seconds=float(match.group(1))
            if 0 <= seconds <= 3600: times.append(seconds)
    times=times[-100:]
    print('caps_kitani_calls='+str(len(times)))
    if times:
        ordered=sorted(times)
        print('caps_kitani_median_seconds='+str(round(ordered[len(ordered)//2])))
        print('caps_kitani_max_seconds='+str(round(max(times))))
    print('caps_inspection=complete')
except Exception:
    print('caps_inspection=failed')
    raise SystemExit(1) from None
