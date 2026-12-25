import gzip
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

PATH = Path(__file__).resolve().parents[2] / 'cloudflare/model-relay/local_proxy.py'
spec = importlib.util.spec_from_file_location('model_local_proxy', PATH)
proxy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(proxy)
SECRET = 'a' * 64


class Response:
    status = 200
    def __init__(self):
        self.body = io.BytesIO(b'data: {"choices":[]}\n\ndata: [DONE]\n\n')
    def getheader(self, name, default=None):
        return 'text/event-stream' if name.lower() == 'content-type' else default
    def read1(self, size):
        return self.body.read(size)


class Upstream:
    def __init__(self):
        self.requested = None
        self.closed = False
    def request(self, method, path, data, headers):
        self.requested = (method, path, data, headers)
    def getresponse(self):
        return Response()
    def close(self):
        self.closed = True


class LocalProxyTest(unittest.TestCase):
    def setUp(self):
        self.upstream = Upstream()
        self.patch = patch.object(proxy, 'upstream_connection', return_value=self.upstream)
        self.patch.start()
        self.server = proxy.Server(('127.0.0.1', 0), proxy.Handler, SECRET)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = self.server.server_port

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        self.patch.stop()

    def request(self, method, path, body=None, headers=None):
        connection = http.client.HTTPConnection('127.0.0.1', self.url, timeout=3)
        connection.request(method, path, body, headers or {})
        response = connection.getresponse()
        status, raw = response.status, response.read()
        connection.close()
        return status, raw

    def test_stream_and_compresses_without_changing_json(self):
        body = json.dumps({'model': 'infercom/gpt-oss-120b', 'messages': [{'role': 'user', 'content': 'hello '*10000}], 'stream': True}).encode()
        status, response = self.request('POST', '/v1/chat/completions', body, {'Authorization': 'Bearer ' + SECRET, 'Content-Type': 'application/json'})
        self.assertEqual(status, 200)
        self.assertIn(b'[DONE]', response)
        method, path, data, headers = self.upstream.requested
        self.assertEqual((method, path), ('POST', '/v1/chat/completions'))
        self.assertEqual(headers['X-Hermes-Compression'], 'gzip')
        self.assertEqual(gzip.decompress(data), body)
        self.assertTrue(self.upstream.closed)

    def test_auth_and_fixed_path_before_upstream(self):
        self.assertEqual(self.request('GET', '/v1/models')[0], 401)
        self.assertEqual(self.request('GET', '/v1/models?bad=1', headers={'Authorization': 'Bearer ' + SECRET})[0], 404)
        self.assertIsNone(self.upstream.requested)

    def test_oversized_compressed_input_is_chunked_without_truncating(self):
        class UploadResponse(Response):
            def __init__(self, status):
                super().__init__()
                self.status = status
            def read(self, size):
                return b''
        class UploadUpstream(Upstream):
            requests = []
            def request(self, method, path, data, headers):
                self.requested = (method, path, data, headers)
                self.requests.append(self.requested)
            def getresponse(self):
                return UploadResponse(200 if self.requested[1].endswith('/commit') else 204)
        self.patch.stop()
        self.patch = patch.object(proxy, 'upstream_connection', side_effect=UploadUpstream)
        self.patch.start()
        data = json.dumps({'random': os.urandom(30000).hex()}).encode()
        status, _ = self.request('POST', '/v1/chat/completions', data, {'Authorization': 'Bearer ' + SECRET, 'Content-Type': 'application/json'})
        self.assertEqual(status, 200)
        requests = UploadUpstream.requests
        self.assertGreater(len(requests), 2)
        parts = [item[2] for item in requests[:-1]]
        self.assertTrue(all(len(part) <= proxy.CHUNK_SIZE for part in parts))
        self.assertEqual(gzip.decompress(b''.join(parts)), data)
        self.assertEqual(json.loads(requests[-1][2]), {'count': len(parts), 'size': sum(map(len, parts))})

    def test_secret_private_file_only(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / 'secret'
            path.write_text(SECRET)
            path.chmod(0o600)
            self.assertEqual(proxy.read_secret(path), SECRET)
            path.chmod(0o644)
            with self.assertRaises(ValueError):
                proxy.read_secret(path)

    def test_not_bind_non_loopback(self):
        with self.assertRaises(ValueError):
            proxy.Server(('0.0.0.0', 0), proxy.Handler, SECRET)


if __name__ == '__main__':
    unittest.main()
