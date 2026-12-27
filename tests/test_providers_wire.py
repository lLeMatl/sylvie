"""Wire-format contract against a LOCAL stub server. This is not proof of a live provider account."""
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from sylvie.core.http import HttpClient, HttpError
from sylvie.providers.anthropic import Anthropic
from sylvie.providers.openai_compatible import OpenAICompatible


class Stub(BaseHTTPRequestHandler):
    seen: list = []

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        Stub.seen.append((self.path, dict(self.headers), body))
        if body.get("model") == "limited":
            self.send_response(429)
            self.send_header("retry-after", "7")
            self.end_headers()
            return
        if body.get("stream"):
            out = b'data: {"choices":[{"delta":{"content":"He"}}]}\n\ndata: {"choices":[{"delta":{"content":"llo"}}]}\n\ndata: [DONE]\n\n'
        elif self.path.endswith("/messages"):
            out = json.dumps({"content": [{"type": "text", "text": "claude"}], "usage": {"input_tokens": 3}}).encode()
        else:
            out = json.dumps({"choices": [{"message": {"content": "gpt"}}], "usage": {"prompt_tokens": 2}}).encode()
        self.send_response(200)
        self.send_header("content-length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)


class WireTests(unittest.TestCase):
    def setUp(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Stub)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.url, self.http = f"http://127.0.0.1:{server.server_address[1]}", HttpClient(timeout=5)
        Stub.seen = []

    def test_openai_compatible_chat_and_stream(self):
        p = OpenAICompatible("deepseek", self.url + "/v1", ["k1"], "m", self.http)
        self.assertEqual(p.chat([{"role": "user", "content": "q"}]).text, "gpt")
        self.assertEqual("".join(p.stream([{"role": "user", "content": "q"}])), "Hello")
        self.assertEqual(Stub.seen[0][0], "/v1/chat/completions")

    def test_anthropic_system_prompt_is_separated(self):
        p = Anthropic("k", "m", self.http, self.url)
        result = p.chat([{"role": "system", "content": "S"}, {"role": "user", "content": "q"}])
        self.assertEqual((result.text, result.input_tokens), ("claude", 3))
        self.assertEqual(Stub.seen[0][2]["system"], "S")

    def test_rate_limit_rotates_key(self):
        p = OpenAICompatible("openai", self.url, ["k1", "k2"], "limited", self.http)
        with self.assertRaises(HttpError) as ctx:
            p.chat([])
        self.assertEqual((ctx.exception.status, ctx.exception.retry_after, p.key), (429, 7.0, "k2"))
