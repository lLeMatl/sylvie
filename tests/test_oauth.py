"""OAuth flows: regression tests for the missing `json` import (F821) and for
state expiry.

exchange() used json.loads without importing json, so a successful token
endpoint response raised NameError instead of returning the token payload.
CI lint (ruff F821) found it once the Rust step stopped masking later steps.

begin()/consume_state() documented a 10-minute state expiry (STATE_TTL) but
never enforced it: the stored value had no timestamp, so states stayed
valid forever. Expired, legacy (timestamp-less) and unknown-provider states
are now rejected and removed.
"""
import io
import os
import tempfile
import time
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

from sylvie.accounts.oauth import STATE_TTL, OAuthError, OAuthFlow
from sylvie.database.db import Database


class _FakeResp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class _FakeHttp:
    def __init__(self, payload: bytes):
        self.payload = payload
        self.calls = []

    def open(self, method, url, headers, body):
        self.calls.append((method, url, headers, body))
        return _FakeResp(self.payload)


class OAuthExchangeTests(unittest.TestCase):
    def _flow(self, payload: bytes) -> OAuthFlow:
        env = {"SYLVIE_OAUTH_GOOGLE_CLIENT_ID": "cid", "SYLVIE_OAUTH_GOOGLE_SECRET": "sec"}
        patcher = mock.patch.dict(os.environ, env)
        patcher.start()
        self.addCleanup(patcher.stop)
        return OAuthFlow(db=None, http=_FakeHttp(payload))

    def test_exchange_parses_token_response(self):
        flow = self._flow(b'{"access_token":"tok123","expires_in":3600}')
        data = flow.exchange("google", "the-code", "http://127.0.0.1/cb")
        self.assertEqual(data["access_token"], "tok123")
        self.assertEqual(data["expires_in"], 3600)

    def test_exchange_rejects_response_without_access_token(self):
        flow = self._flow(b'{"error":"invalid_grant"}')
        with self.assertRaises(OAuthError):
            flow.exchange("google", "bad-code", "http://127.0.0.1/cb")

    def test_exchange_requires_client_secret(self):
        flow = OAuthFlow(db=None, http=_FakeHttp(b"{}"))
        with mock.patch.dict(os.environ, {"SYLVIE_OAUTH_GOOGLE_CLIENT_ID": "cid"}, clear=False):
            os.environ.pop("SYLVIE_OAUTH_GOOGLE_SECRET", None)
            with self.assertRaises(OAuthError):
                flow.exchange("google", "code", "http://127.0.0.1/cb")


class OAuthStateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = Database(Path(self.tmp.name) / "oauth.db")
        self.addCleanup(self.db.close)
        patcher = mock.patch.dict(os.environ, {"SYLVIE_OAUTH_GOOGLE_CLIENT_ID": "cid"})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.flow = OAuthFlow(self.db)

    def _begin_state(self) -> str:
        url = self.flow.begin("google", "http://127.0.0.1/cb")
        return urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)["state"][0]

    def test_fresh_state_consumes_once(self):
        state = self._begin_state()
        self.assertEqual(self.flow.consume_state(state), "google")
        self.assertIsNone(self.flow.consume_state(state))  # single-use

    def test_expired_state_is_rejected_and_removed(self):
        self.db.execute("INSERT INTO kv(key,value) VALUES(?,?)",
                        ("oauth_state_stale", f"google:{int(time.time()) - STATE_TTL - 1}"))
        self.assertIsNone(self.flow.consume_state("stale"))
        self.assertIsNone(self.db.one("SELECT value FROM kv WHERE key='oauth_state_stale'"))

    def test_legacy_stateless_row_is_rejected(self):
        # Rows written before timestamps existed carry only the provider name.
        self.db.execute("INSERT INTO kv(key,value) VALUES(?,?)", ("oauth_state_legacy", "google"))
        self.assertIsNone(self.flow.consume_state("legacy"))

    def test_unknown_provider_is_rejected(self):
        self.db.execute("INSERT INTO kv(key,value) VALUES(?,?)",
                        ("oauth_state_forged", f"evilcorp:{int(time.time())}"))
        self.assertIsNone(self.flow.consume_state("forged"))


if __name__ == "__main__":
    unittest.main()
