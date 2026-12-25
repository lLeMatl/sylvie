#!/usr/bin/env python3
"""Loopback-only, authenticated gzip bridge to the fixed Hermes model relay.

The bridge holds no provider keys and never logs requests or responses. It does
not truncate conversation data: requests that cannot fit the bounded wire size
fail closed so the caller can use another route. Start under a user service.
"""
from __future__ import annotations

import gzip
import hmac
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import socket
import stat
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import BoundedSemaphore

UPSTREAM = 'hermes-model-relay.altiora-ir.workers.dev'
PORT = 18517
MAX_BODY = 2_000_000
# Observed 50 KB uploads from the Iran VPS stall; bound each compressed upload.
# This is intentionally conservative, not a guarantee against future network changes.
MAX_WIRE = 24_000
CHUNK_SIZE = 16_000
MAX_CHUNKS = 64
SEMAPHORE = BoundedSemaphore(16)


def read_secret(path: Path) -> str:
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
            or info.st_nlink != 1 or path.resolve() != path or info.st_size != 64):
        raise ValueError('Unsafe secret')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as source:
        token = source.read(65).decode('ascii')
    if not re.fullmatch(r'[a-f0-9]{64}', token):
        raise ValueError('Invalid secret')
    return token


def upstream_connection():
    return http.client.HTTPSConnection(UPSTREAM, timeout=180)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 32

    def __init__(self, address, handler, secret):
        if address[0] != '127.0.0.1':
            raise ValueError('Loopback required')
        self.secret = secret
        super().__init__(address, handler)


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.0'

    def log_message(self, _format, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(30)

    def fail(self, status, message):
        body = json.dumps({'error': {'message': message, 'type': 'relay_error'}}).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.forward('GET')

    def do_POST(self):
        self.forward('POST')

    def forward(self, method):
        self.close_connection = True
        if not SEMAPHORE.acquire(blocking=False):
            self.fail(503, 'Relay busy')
            return
        try:
            self._forward(method)
        except (OSError, ValueError, http.client.HTTPException):
            # Never emit request data, credentials, or exception details.
            # Once upstream headers were sent, close instead of sending twice.
            if not getattr(self, '_headers_sent_to_client', False):
                try:
                    self.fail(502, 'Relay unavailable')
                except OSError:
                    pass
        finally:
            SEMAPHORE.release()

    def _forward(self, method):
        if len(self.headers.get_all('Authorization', [])) != 1 or not hmac.compare_digest(
                self.headers.get('Authorization', ''), 'Bearer ' + self.server.secret):
            self.fail(401, 'Unauthorized')
            return
        if (method, self.path) not in (('GET', '/v1/models'), ('POST', '/v1/chat/completions')):
            self.fail(404, 'Not found')
            return
        if self.headers.get('Transfer-Encoding') or self.headers.get('Content-Encoding'):
            self.fail(415, 'Encoded requests unsupported')
            return
        payload = None
        headers = {'Authorization': 'Bearer ' + self.server.secret, 'User-Agent': 'Hermes-Model-Relay/1.0',
                   'Accept': 'application/json, text/event-stream'}
        if method == 'POST':
            if len(self.headers.get_all('Content-Length', [])) != 1 or not re.fullmatch(r'[0-9]{1,8}', self.headers.get('Content-Length', '')):
                self.fail(400, 'Invalid length')
                return
            length = int(self.headers['Content-Length'])
            if not 0 < length <= MAX_BODY:
                self.fail(413, 'Request too large')
                return
            if not self.headers.get('Content-Type', '').lower().startswith('application/json'):
                self.fail(415, 'JSON required')
                return
            data = self.rfile.read(length)
            if len(data) != length:
                self.fail(400, 'Incomplete request')
                return
            payload = gzip.compress(data, compresslevel=6, mtime=0)
            if len(payload) > CHUNK_SIZE * MAX_CHUNKS:
                self.fail(503, 'Compressed relay request exceeds upload limit')
                return
            headers.update({'Content-Type': 'application/json', 'X-Hermes-Compression': 'gzip'})
        path = self.path
        if payload is not None and len(payload) > MAX_WIRE:
            upload_id = secrets.token_hex(16)
            count = (len(payload) + CHUNK_SIZE - 1) // CHUNK_SIZE
            deadline = time.monotonic() + 90
            for index in range(count):
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    self.fail(503, 'Relay upload timed out')
                    return
                part = payload[index * CHUNK_SIZE:(index + 1) * CHUNK_SIZE]
                connection = upstream_connection()
                connection.timeout = min(12, remaining)
                try:
                    connection.request('POST', f'/v1/uploads/{upload_id}/chunk/{index}', part,
                                       {'Authorization': headers['Authorization'], 'Content-Type': 'application/octet-stream',
                                        'User-Agent': headers['User-Agent']})
                    result = connection.getresponse()
                    result.read(4096)
                    if result.status != 204:
                        self.fail(503, 'Relay upload failed')
                        return
                finally:
                    connection.close()
            path = f'/v1/uploads/{upload_id}/commit'
            payload = json.dumps({'count': count, 'size': len(payload)}, separators=(',', ':')).encode()
            headers.pop('X-Hermes-Compression')
        connection = upstream_connection()
        try:
            connection.request(method, path, payload, headers)
            response = connection.getresponse()
            content_type = response.getheader('Content-Type', '').lower()
            if not (content_type.startswith('application/json') or content_type.startswith('text/event-stream')):
                self.fail(502, 'Invalid relay response')
                return
            self.send_response(response.status)
            self.send_header('Content-Type', content_type)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Connection', 'close')
            retry_after = response.getheader('Retry-After')
            if retry_after and re.fullmatch(r'[0-9]{1,5}', retry_after):
                self.send_header('Retry-After', retry_after)
            self.end_headers()
            self._headers_sent_to_client = True
            while True:
                chunk = response.read1(16384)
                if not chunk:
                    break
                self.wfile.write(chunk)
                self.wfile.flush()
        finally:
            connection.close()


def main():
    secret = read_secret(Path.home() / '.config/hermes-model-relay/client-secret')
    server = Server(('127.0.0.1', PORT), Handler, secret)
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
