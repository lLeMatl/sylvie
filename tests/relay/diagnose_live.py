#!/usr/bin/env python3
"""Sanitized, read-only connectivity diagnosis; never logs secrets or responses."""
import json
import os
from pathlib import Path
import re
import ssl
import sys
import urllib.error
import urllib.request
from urllib.parse import urlsplit


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(opener, url, headers=None):
    try:
        request = urllib.request.Request(url, headers=headers or {}, method='GET')
        with opener.open(request, timeout=25) as response:
            raw = response.read(262144)
            status = response.status
    except urllib.error.HTTPError as error:
        status = error.code
        try:
            raw = error.read(262144)
        except OSError:
            raw = b''
    except (OSError, ValueError, urllib.error.URLError):
        return 0, None
    try:
        data = json.loads(raw)
        return status, data if isinstance(data, dict) else None
    except (ValueError, UnicodeError):
        return status, None


def main():
    token = Path(os.environ['BOT_TOKEN_FILE']).read_text(encoding='ascii')
    secret = Path(os.environ['RELAY_SECRET_FILE']).read_text(encoding='ascii')
    origin = os.environ['RELAY_URL'].rstrip('/')
    parts = urlsplit(origin)
    if (not re.fullmatch(r'[0-9]+:[A-Za-z0-9_-]+', token)
            or not re.fullmatch(r'[A-Za-z0-9_-]{32,128}', secret)
            or parts.scheme != 'https' or parts.username or parts.password or parts.port not in (None, 443)
            or parts.path or parts.query or parts.fragment
            or not parts.hostname or not re.fullmatch(r'hermes-telegram-relay\.[a-z0-9-]+\.workers\.dev', parts.hostname)):
        raise ValueError('Invalid diagnostic inputs')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(),
                                          urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    bearer = {'Authorization': 'Bearer ' + secret}
    health_status, health = fetch(opener, origin + '/health')
    unauth_status, _ = fetch(opener, origin + '/ready')
    ready_status, ready = fetch(opener, origin + '/ready', bearer)
    relay_status, relay = fetch(opener, origin + '/bot0%3Arelay/getMe', bearer)
    direct_status, direct = fetch(opener, 'https://api.telegram.org/bot' + token + '/getMe')
    ready_description = (ready or {}).get('description')
    ready_reason = {'Telegram unavailable': 'upstream_rejected',
                    'Telegram upstream unavailable': 'upstream_transport'}.get(ready_description, 'other')
    relay_ok = bool(relay and relay.get('ok') is True)
    direct_ok = bool(direct and direct.get('ok') is True)
    health_ok = bool(health and health.get('ok') is True and health_status == 200)
    for key, value in (
        ('worker_health_http', health_status), ('unauthenticated_ready_http', unauth_status),
        ('authenticated_ready_http', ready_status), ('authenticated_ready_reason', ready_reason),
        ('relay_getme_http', relay_status), ('relay_getme_ok', 'yes' if relay_ok else 'no'),
        ('direct_getme_http', direct_status), ('direct_getme_ok', 'yes' if direct_ok else 'no'),
    ):
        print(f'::notice title=Telegram diagnostic::{key}={value}')
    if not (health_ok and unauth_status == 401 and ready_status == 200 and relay_ok and direct_ok):
        raise SystemExit(1)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('::error::Telegram diagnostics could not be completed; no credential values are shown.')
        raise SystemExit(1) from None
