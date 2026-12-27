"""OAuth token exchange: regression test for the missing `json` import (F821).

exchange() used json.loads without importing json, so a successful token
endpoint response raised NameError instead of returning the token payload.
CI lint (ruff F821) found it once the Rust step stopped masking later steps.
"""
import io
import os
import unittest
from unittest import mock

from sylvie.accounts.oauth import OAuthError, OAuthFlow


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


if __name__ == "__main__":
    unittest.main()
