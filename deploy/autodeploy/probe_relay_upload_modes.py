#!/usr/bin/env python3
"""Probe bounded synthetic uploads over different HTTP/1.1 write strategies."""
import http.client
import json
from pathlib import Path
import socket
import time

HOST = 'hermes-model-relay.altiora-ir.workers.dev'


def test(mode, size, secret):
    contents = '\n'.join('Record %04d: account group delta has seven blue objects and three green objects, status verified.' % i for i in range(1300))[:size]
    data = json.dumps({'model': 'infercom/gpt-oss-120b', 'messages': [{'role': 'user', 'content': contents + '\nReturn the number 113 only.'}], 'max_tokens': 64, 'stream': True}).encode()
    connection = http.client.HTTPSConnection(HOST, timeout=45)
    if mode.startswith('mss'):
        mss = int(mode[3:])
        def connect(address, timeout, source_address=None):
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_MAXSEG, mss)
            sock.settimeout(timeout)
            try:
                sock.connect(address)
            except BaseException:
                sock.close()
                raise
            return sock
        connection._create_connection = connect
    started = time.monotonic()
    phase = 'connect'
    status = 'unknown'
    try:
        connection.putrequest('POST', '/v1/chat/completions')
        connection.putheader('User-Agent', 'Hermes-Model-Relay/1.0')
        connection.putheader('Content-Type', 'application/json')
        connection.putheader('Authorization', 'Bearer ' + secret)
        connection.putheader('Accept', 'text/event-stream')
        if mode == 'chunked':
            connection.putheader('Transfer-Encoding', 'chunked')
        else:
            connection.putheader('Content-Length', str(len(data)))
        connection.endheaders()
        phase = 'upload'
        if mode == 'normal' or mode.startswith('mss'):
            connection.send(data)
        else:
            for i in range(0, len(data), 4096):
                chunk = data[i:i + 4096]
                if mode == 'chunked':
                    connection.send(('%x\r\n' % len(chunk)).encode() + chunk + b'\r\n')
                else:
                    connection.send(chunk)
                time.sleep(0.025)
            if mode == 'chunked':
                connection.send(b'0\r\n\r\n')
        phase = 'response'
        response = connection.getresponse()
        if response.status == 200:
            phase = 'body'
            body = response.read(65536)
            status = 'pass' if b'[DONE]' in body else 'incomplete'
        else:
            status = 'http' + str(response.status) if response.status in (400, 401, 403, 413, 429, 500, 502, 503, 504) else 'httpother'
    except (socket.timeout, TimeoutError):
        status = 'timeout_' + phase
    except http.client.RemoteDisconnected:
        status = 'disconnected_' + phase
    except (OSError, http.client.HTTPException):
        status = 'error_' + phase
    finally:
        connection.close()
    elapsed = min(120000, round((time.monotonic() - started) * 1000))
    print('upload_' + mode + '_' + str(size) + '=' + status + '_ms' + str(elapsed), flush=True)


def main():
    secret = (Path.home() / '.config/hermes-model-relay/client-secret').read_text().strip()
    if not 32 <= len(secret) <= 1024 or '\n' in secret:
        print('upload_probe=failed')
        return
    for size in (50000, 120000):
        for mode in ('mss1200', 'mss536'):
            test(mode, size, secret)
    print('upload_probe=complete')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, UnicodeError):
        print('upload_probe=failed')
