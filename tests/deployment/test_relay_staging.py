import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy'


class RelayStagingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.env = {**os.environ, 'HOME': str(self.home)}
        (self.home / '.hermes').mkdir()
        self.dotenv = self.home / '.hermes' / '.env'

    def tearDown(self): self.tmp.cleanup()

    def call(self, script, data=None):
        return subprocess.run([sys.executable, str(ROOT / script)], input=data, env=self.env, capture_output=True, text=True)

    def test_read_literal_token_to_stdout_without_diagnostics(self):
        token = '123456:fake_example_token'
        self.dotenv.write_text('export TELEGRAM_BOT_TOKEN="' + token + '"\n')
        self.dotenv.chmod(0o600)
        result = self.call('read_telegram_token.py')
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout, token)
        self.assertNotIn(token, result.stderr)

    def test_rejects_world_readable_duplicate_and_placeholder(self):
        for content, mode in [('TELEGRAM_BOT_TOKEN=123:fake\n', 0o644),
                              ('TELEGRAM_BOT_TOKEN=123:fake\nTELEGRAM_BOT_TOKEN=456:fake\n', 0o600),
                              ('TELEGRAM_BOT_TOKEN=0:relay\n', 0o600)]:
            self.dotenv.write_text(content)
            self.dotenv.chmod(mode)
            result = self.call('read_telegram_token.py')
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, '')
            self.assertNotIn('123:fake', result.stderr)

    def test_private_target_requires_unambiguous_explicit_allowlist(self):
        self.dotenv.write_text('TELEGRAM_HOME_CHANNEL=314159265\nTELEGRAM_ALLOWED_USERS=314159265,271828182\n')
        self.dotenv.chmod(0o600)
        result = self.call('read_telegram_target.py')
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout, '314159265')
        self.assertNotIn('314159265', result.stderr)
        for content in ('TELEGRAM_HOME_CHANNEL=-100123\nTELEGRAM_ALLOWED_USERS=314159265\n',
                        'TELEGRAM_HOME_CHANNEL=271828182\nTELEGRAM_ALLOWED_USERS=314159265\n',
                        'TELEGRAM_ALLOWED_USERS=314159265,271828182\n',
                        'TELEGRAM_ALLOWED_USERS=314159265,@someone\n'):
            self.dotenv.write_text(content)
            result = self.call('read_telegram_target.py')
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, '')
            self.assertNotIn('314159265', result.stderr)

    def test_relay_secret_created_private_and_never_overwritten(self):
        secret = 'x' * 48
        result = self.call('save_staged_relay.py', secret)
        self.assertEqual(result.returncode, 0, result.stderr)
        target = self.home / '.config/hermes-telegram-relay/relay-secret'
        self.assertEqual(target.read_text(), secret)
        self.assertEqual(target.stat().st_mode & 0o777, 0o600)
        self.assertNotIn(secret, result.stdout + result.stderr)
        result = self.call('save_staged_relay.py', 'y' * 48)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(target.read_text(), secret)

    def test_staged_relay_reader_requires_private_owned_file(self):
        self.assertEqual(self.call('save_staged_relay.py', 'z' * 48).returncode, 0)
        target = self.home / '.config/hermes-telegram-relay/relay-secret'
        result = self.call('read_staged_relay.py')
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout, 'z' * 48)
        target.chmod(0o644)
        result = self.call('read_staged_relay.py')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, '')
        self.assertNotIn('z' * 48, result.stderr)

    def test_relay_rejects_symlink_and_insecure_parent(self):
        outside = self.home / 'elsewhere'
        outside.mkdir()
        (self.home / '.config').symlink_to(outside, target_is_directory=True)
        result = self.call('save_staged_relay.py', 'x' * 48)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(list(outside.iterdir()), [])


if __name__ == '__main__': unittest.main()
