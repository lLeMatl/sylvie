import contextlib
import importlib.util
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('vps_relay_probe', ROOT / 'deploy/autodeploy/diagnose_vps_relay.py')
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


class VpsProbeTests(unittest.TestCase):
    def test_outputs_only_statuses_not_secret_or_response(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            directory = root / '.config/hermes-telegram-relay'
            directory.mkdir(parents=True)
            secret = 'z' * 48
            path = directory / 'relay-secret'
            path.write_text(secret)
            path.chmod(0o600)
            fake = [(200, {'ok': True}), (401, {'ok': False}),
                    (502, {'ok': False, 'description': secret}), (403, {'ok': False})]
            out = io.StringIO()
            argv = ['probe', 'https://hermes-telegram-relay.example.workers.dev']
            with patch.dict(os.environ, {'HOME': str(root)}), patch.object(mod.sys, 'argv', argv), \
                    patch.object(mod.urllib.request, 'build_opener'), patch.object(mod, 'fetch', side_effect=fake), \
                    contextlib.redirect_stdout(out):
                mod.main()
            self.assertIn('vps_authenticated_ready_http=502', out.getvalue())
            self.assertIn('vps_relay_getme_ok=0', out.getvalue())
            self.assertNotIn(secret, out.getvalue())

    def test_refuses_external_origin_before_reading_secrets(self):
        with patch.object(mod.sys, 'argv', ['probe', 'https://other.example']):
            with self.assertRaises(ValueError):
                mod.main()


if __name__ == '__main__': unittest.main()
