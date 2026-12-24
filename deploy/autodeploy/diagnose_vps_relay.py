#!/usr/bin/env python3
"""Read-only Worker connectivity probe on the VPS; never logs secrets or bodies."""
import json
import os
from pathlib import Path
import re
import ssl
import stat
import sys
import urllib.error
import urllib.request
from urllib.parse import urlsplit


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(opener, url, headers=None):
    try:
        with opener.open(urllib.request.Request(url, headers=headers or {}, method='GET'), timeout=25) as response:
            status, raw = response.status, response.read(262144)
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
    origin = sys.argv[1].rstrip('/')
    parts = urlsplit(origin)
    if (parts.scheme != 'https' or parts.username or parts.password or parts.port not in (None, 443)
            or parts.path or parts.query or parts.fragment or not parts.hostname
            or not re.fullmatch(r'hermes-telegram-relay\.[a-z0-9-]+\.workers\.dev', parts.hostname)):
        raise ValueError('Invalid origin')
    path = Path.home() / '.config/hermes-telegram-relay/relay-secret'
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > 128:
        raise ValueError('Unsafe secret')
    secret = path.read_text(encoding='ascii')
    if not re.fullmatch(r'[A-Za-z0-9_-]{32,128}', secret):
        raise ValueError('Invalid secret')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(),
                                          urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    agent = {'User-Agent': 'python-telegram-bot v22.8 (https://python-telegram-bot.org)', 'Accept': '*/*'}
    bearer = {**agent, 'Authorization': 'Bearer ' + secret}
    health, _ = fetch(opener, origin + '/health', agent)
    unauth, _ = fetch(opener, origin + '/ready', agent)
    ready, _ = fetch(opener, origin + '/ready', bearer)
    relay, data = fetch(opener, origin + '/bot0%3Arelay/getMe', bearer)
    print('vps_health_http=' + str(health))
    print('vps_unauthenticated_ready_http=' + str(unauth))
    print('vps_authenticated_ready_http=' + str(ready))
    print('vps_relay_getme_http=' + str(relay))
    print('vps_relay_getme_ok=' + ('1' if data and data.get('ok') is True else '0'))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('VPS relay probe could not be completed.', file=sys.stderr)
        raise SystemExit(1) from None
