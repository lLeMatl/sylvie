import importlib.util
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/probe_copied_config.py'
spec = importlib.util.spec_from_file_location('probe_copied_config', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class CopiedConfigTests(unittest.TestCase):
    def test_render_replaces_only_one_literal_token(self):
        raw = b'# comment\nOTHER=private\nexport TELEGRAM_BOT_TOKEN="123:some-token"\nLAST=value'
        result = mod.render_env(raw, 'https://hermes-telegram-relay.example.workers.dev', 's' * 48)
        self.assertIn(b'OTHER=private\n', result)
        self.assertIn(b'TELEGRAM_BOT_TOKEN=0:relay\n', result)
        self.assertNotIn(b'123:some-token', result)
        self.assertIn(b'LAST=value\nHERMES_TELEGRAM_RELAY_URL=', result)

    def test_rejects_ambiguous_or_external_configuration(self):
        for raw in (b'', b'TELEGRAM_BOT_TOKEN=0:relay\n', b'TELEGRAM_BOT_TOKEN=${TOKEN}\n',
                    b'TELEGRAM_BOT_TOKEN=1:one\nTELEGRAM_BOT_TOKEN=2:two\n',
                    b'TELEGRAM_BOT_TOKEN=1:one\nHERMES_MANAGED_DIR=/etc/foo\n',
                    b'TELEGRAM_BOT_TOKEN=1:one\nHERMES_TELEGRAM_RELAY_SECRET=old\n'):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                mod.render_env(raw, 'https://hermes-telegram-relay.example.workers.dev', 's' * 48)

    def test_private_file_refuses_symlink_and_public_mode(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = root / 'input'
            data.write_bytes(b'sensitive')
            data.chmod(0o600)
            self.assertEqual(mod.private_file(data), b'sensitive')
            link = root / 'link'
            link.symlink_to(data)
            with self.assertRaises(ValueError): mod.private_file(link)
            data.chmod(0o644)
            with self.assertRaises(ValueError): mod.private_file(data)


if __name__ == '__main__': unittest.main()
