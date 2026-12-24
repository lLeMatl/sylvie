#!/usr/bin/env python3
"""Probe the isolated model relay without provider requests or secret output."""
import json
import os
from pathlib import Path
import re
import stat
import time
import urllib.error
import urllib.request

ORIGIN = 'https://hermes-model-relay.altiora-ir.workers.dev'


def load_secret(path):
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
            or info.st_nlink != 1 or path.resolve() != path or info.st_size != 64):
        raise ValueError('Unsafe relay secret')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as f:
        value = f.read(65).decode('ascii')
    if not re.fullmatch(r'[a-f0-9]{64}', value):
        raise ValueError('Invalid relay secret')
    return value


def main():
    print('model_relay_stage=secret', flush=True)
    token = load_secret(Path.home() / '.config/hermes-model-relay/client-secret')
    # Refuse redirects, especially on authenticated requests.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    started = time.monotonic()
    print('model_relay_stage=health', flush=True)
    with opener.open(urllib.request.Request(ORIGIN + '/health', headers={'User-Agent': 'Hermes-Model-Relay/1.0'}), timeout=15) as response:
        if response.status != 200 or json.loads(response.read(4097)).get('ok') is not True:
            raise ValueError('Health failed')
    print('model_relay_health=ok', flush=True)
    print('model_relay_health_ms=' + str(round((time.monotonic() - started) * 1000)), flush=True)
    print('model_relay_stage=auth', flush=True)
    request = urllib.request.Request(ORIGIN + '/v1/models', headers={'Authorization': 'Bearer ' + token, 'User-Agent': 'Hermes-Model-Relay/1.0'})
    with opener.open(request, timeout=15) as response:
        raw = response.read(32769)
        if len(raw) > 32768:
            raise ValueError('Response too large')
        data = json.loads(raw)
        if response.status != 200 or data.get('object') != 'list' or not isinstance(data.get('data'), list):
            raise ValueError('Invalid models response')
        print('model_relay_authenticated=ok', flush=True)
        print('model_relay_configured_models=' + str(len(data['data'])), flush=True)


if __name__ == '__main__':
    try:
        main()
    except urllib.error.HTTPError as error:
        print('model_relay_http=' + (str(error.code) if error.code in (400, 401, 403, 404, 429, 500, 502, 503, 504) else 'other'), flush=True)
        print('model_relay_probe=failed', flush=True)
        raise SystemExit(1) from None
    except (OSError, ValueError, TypeError, AttributeError, UnicodeError, urllib.error.URLError) as error:
        kind = type(error).__name__
        print('model_relay_error=' + (kind if kind in ('URLError', 'TimeoutError', 'ValueError', 'FileNotFoundError', 'PermissionError') else 'other'), flush=True)
        print('model_relay_probe=failed', flush=True)
        raise SystemExit(1) from None
