#!/usr/bin/env python3
"""Synthetic request size/transport probe. Outputs fixed result categories only."""
import json
import socket
import time
import urllib.error
import urllib.request

ORIGIN = 'https://hermes-model-relay.altiora-ir.workers.dev'

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def main():
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    for size in (20000, 50000, 120000):
        for path in ('health', 'v1/chat/completions'):
            data = json.dumps({'model': 'infercom/gpt-oss-120b', 'messages': [{'role': 'user', 'content': 'x' * size}], 'stream': True}).encode()
            request = urllib.request.Request(ORIGIN + '/' + path, data=data, method='POST', headers={
                'Content-Type': 'application/json', 'User-Agent': 'Hermes-Model-Relay/1.0',
            })
            start = time.monotonic()
            try:
                with opener.open(request, timeout=35) as response:
                    code = response.status
                result = 'http' + str(code) if code in (200, 401, 403, 413, 429, 500, 502, 503) else 'other'
            except urllib.error.HTTPError as error:
                result = 'http' + str(error.code) if error.code in (200, 401, 403, 413, 429, 500, 502, 503) else 'other'
            except (socket.timeout, TimeoutError):
                result = 'timeout'
            except urllib.error.URLError:
                result = 'network'
            except OSError as error:
                result = 'disconnected' if type(error).__name__ == 'RemoteDisconnected' else 'io'
            elapsed = min(60000, round((time.monotonic() - start) * 1000))
            print('transport_' + ('health' if path == 'health' else 'chat') + '_' + str(size) + '=' + result + '_ms' + str(elapsed), flush=True)


if __name__ == '__main__':
    main()
