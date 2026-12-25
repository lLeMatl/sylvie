#!/usr/bin/env python3
"""Compare unauthenticated synthetic uploads to fixed provider endpoints."""
import concurrent.futures
import http.client
import json
import socket
import time

HOSTS = {'infercom': ('api.infercom.ai', '/v1/chat/completions'),
         'kitani': ('api.kitani.ai', '/v1/chat/completions'),
         'ahura': ('ahura.site', '/v1/chat/completions'),
         'relay': ('hermes-model-relay.altiora-ir.workers.dev', '/v1/chat/completions')}


def probe(label, size):
    host, path = HOSTS[label]
    data = json.dumps({'model': 'test', 'messages': [{'role': 'user', 'content': 'x' * size}]}).encode()
    connection = http.client.HTTPSConnection(host, timeout=30)
    start = time.monotonic()
    try:
        connection.request('POST', path, data, {'Content-Type': 'application/json', 'User-Agent': 'Hermes-Model-Relay/1.0'})
        response = connection.getresponse()
        result = 'http' + str(response.status) if response.status in (200, 400, 401, 403, 404, 413, 429, 500, 502, 503, 504) else 'httpother'
    except (socket.timeout, TimeoutError):
        result = 'timeout'
    except http.client.RemoteDisconnected:
        result = 'disconnected'
    except (OSError, http.client.HTTPException):
        result = 'error'
    finally:
        connection.close()
    print('network_' + label + '_' + str(size) + '=' + result + '_ms' + str(min(60000, round((time.monotonic()-start)*1000))), flush=True)


def main():
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
        jobs = [executor.submit(probe, label, size) for label in HOSTS for size in (20000, 50000)]
        for future in jobs:
            future.result()
    print('network_probe=complete')


if __name__ == '__main__':
    main()
