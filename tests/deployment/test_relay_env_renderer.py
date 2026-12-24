import importlib.util
from pathlib import Path
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/relay_env_renderer.py'
spec = importlib.util.spec_from_file_location('relay_env_renderer', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

ORIGIN = 'https://hermes-telegram-relay.example.workers.dev'
SECRET = 'x' * 48


class RelayEnvRendererTests(unittest.TestCase):
    def test_multiline_text_and_other_bytes_are_preserved(self):
        raw = (b'# header\r\nOTHER="before\nTELEGRAM_BOT_TOKEN=1:fake\nafter"\r\n'
               b'export TELEGRAM_BOT_TOKEN="2:real-token"\r\nEND=value')
        result = mod.render(raw, ORIGIN, SECRET)
        self.assertIn(b'OTHER="before\nTELEGRAM_BOT_TOKEN=1:fake\nafter"\r\n', result)
        self.assertIn(b'TELEGRAM_BOT_TOKEN=0:relay\n', result)
        self.assertNotIn(b'2:real-token', result)
        self.assertIn(b'END=value\nHERMES_TELEGRAM_RELAY_URL=', result)

    def test_rejects_ambiguous_malformed_and_untrusted_values(self):
        for raw in (b'', b'TELEGRAM_BOT_TOKEN=0:relay\n', b'TELEGRAM_BOT_TOKEN=${TOKEN}\n',
                    b'TELEGRAM_BOT_TOKEN=1:one\nTELEGRAM_BOT_TOKEN=2:two\n',
                    b'TELEGRAM_BOT_TOKEN=1:one\nHERMES_CONFIG_BACKEND=remote\n',
                    b'TELEGRAM_BOT_TOKEN=1:one\nMALFORMED="unterminated\n'):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                mod.render(raw, ORIGIN, SECRET)
        with self.assertRaises(ValueError): mod.render(b'TELEGRAM_BOT_TOKEN=1:a\n', 'https://evil.example', SECRET)
        with self.assertRaises(ValueError): mod.render(b'TELEGRAM_BOT_TOKEN=1:a\n', ORIGIN, 'short')


if __name__ == '__main__': unittest.main()
