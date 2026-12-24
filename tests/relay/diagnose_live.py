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
    curl_agent = {'User-Agent': 'curl/8.5.0', 'Accept': '*/*'}
    ptb_agent = {'User-Agent': 'python-telegram-bot v22.8 (https://python-telegram-bot.org)', 'Accept': '*/*'}
    health_status, health = fetch(opener, origin + '/health')
    health_curl, _ = fetch(opener, origin + '/health', curl_agent)
    health_ptb, health_ptb_body = fetch(opener, origin + '/health', ptb_agent)
    unauth_status, _ = fetch(opener, origin + '/ready')
    unauth_ptb, _ = fetch(opener, origin + '/ready', ptb_agent)
    ready_status, ready = fetch(opener, origin + '/ready', bearer)
    ready_curl, _ = fetch(opener, origin + '/ready', {**bearer, **curl_agent})
    ready_ptb, _ = fetch(opener, origin + '/ready', {**bearer, **ptb_agent})
    relay_status, relay = fetch(opener, origin + '/bot0%3Arelay/getMe', {**bearer, **ptb_agent})
    direct_status, direct = fetch(opener, 'https://api.telegram.org/bot' + token + '/getMe')
    ready_description = (ready or {}).get('description')
    ready_reason = {'Telegram unavailable': 'upstream_rejected',
                    'Telegram upstream unavailable': 'upstream_transport'}.get(ready_description, 'other')
    relay_ok = bool(relay and relay.get('ok') is True)
    direct_ok = bool(direct and direct.get('ok') is True)
    health_ok = bool(health_ptb_body and health_ptb_body.get('ok') is True and health_ptb == 200)
    results = (
        ('worker_health_http', health_status), ('worker_health_curl_http', health_curl),
        ('worker_health_ptb_http', health_ptb), ('unauthenticated_ready_http', unauth_status),
        ('unauthenticated_ready_ptb_http', unauth_ptb),
        ('authenticated_ready_http', ready_status), ('authenticated_ready_curl_http', ready_curl),
        ('authenticated_ready_ptb_http', ready_ptb), ('authenticated_ready_reason', ready_reason),
        ('relay_getme_ptb_http', relay_status), ('relay_getme_ok', 'yes' if relay_ok else 'no'),
        ('direct_getme_http', direct_status), ('direct_getme_ok', 'yes' if direct_ok else 'no'),
        ('proxy_environment', 'yes' if any(os.environ.get(k) for k in ('HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy')) else 'no'),
    )
    print('::notice title=Telegram diagnostic::' + ','.join(f'{key}={value}' for key, value in results))
    if not (health_ok and unauth_ptb == 401 and ready_ptb == 200 and relay_ok and direct_ok):
        raise SystemExit(1)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('::error::Telegram diagnostics could not be completed; no credential values are shown.')
        raise SystemExit(1) from None
