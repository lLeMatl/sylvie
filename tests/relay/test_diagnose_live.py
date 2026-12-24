import contextlib
import importlib.util
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('diagnose_live', Path(__file__).with_name('diagnose_live.py'))
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


class DiagnosticsTests(unittest.TestCase):
    def test_sanitized_failure_never_discloses_credentials_or_bot_details(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            token, secret = '123456:fake_example_token', 'z' * 48
            (root / 'bot').write_text(token)
            (root / 'secret').write_text(secret)
            env = {'BOT_TOKEN_FILE': str(root / 'bot'), 'RELAY_SECRET_FILE': str(root / 'secret'),
                   'RELAY_URL': 'https://hermes-telegram-relay.example.workers.dev'}
            results = [(200, {'ok': True}), (200, {'ok': True}), (200, {'ok': True}), (401, {'ok': False}), (401, {'ok': False}),
                       (502, {'ok': False, 'description': 'Telegram upstream unavailable'}),
                       (502, {'ok': False}), (502, {'ok': False}),
                       (502, {'ok': False}), (401, {'ok': False, 'description': token})]
            out = io.StringIO()
            with patch.dict(os.environ, env), patch.object(mod.urllib.request, 'build_opener'), \
                    patch.object(mod, 'fetch', side_effect=results), contextlib.redirect_stdout(out):
                with self.assertRaises(SystemExit):
                    mod.main()
            self.assertIn('authenticated_ready_reason=upstream_transport', out.getvalue())
            self.assertIn('direct_getme_http=401', out.getvalue())
            self.assertNotIn(token, out.getvalue())
            self.assertNotIn(secret, out.getvalue())

    def test_external_origin_is_rejected_before_any_network_call(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'bot').write_text('123:fake_token')
            (root / 'secret').write_text('x' * 40)
            env = {'BOT_TOKEN_FILE': str(root / 'bot'), 'RELAY_SECRET_FILE': str(root / 'secret'),
                   'RELAY_URL': 'https://untrusted.example'}
            with patch.dict(os.environ, env), patch.object(mod, 'fetch') as fetch:
                with self.assertRaises(ValueError):
                    mod.main()
                fetch.assert_not_called()


if __name__ == '__main__': unittest.main()
