import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/'deploy/autodeploy'))
import configure_capability_config as change

TOKEN = 'a' * 64
CONFIG = ('''model:
  default: kitani/qwen-27b
  provider: custom
  base_url: http://127.0.0.1:18518/v1
  api_key: "''' + TOKEN + '''"
providers:
  custom:
    models:
      kitani/qwen-27b:
        stale_timeout_seconds: 60
''').encode()


class CapabilityChangeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        relay = self.home/'.config/hermes-model-relay'
        (relay/'switches').mkdir(parents=True, mode=0o700)
        relay.chmod(0o700)
        (relay/'client-secret').write_text(TOKEN)
        (relay/'client-secret').chmod(0o600)
        (self.home/'.hermes').mkdir(mode=0o700)
        self.config = self.home/'.hermes/config.yaml'
        self.config.write_bytes(CONFIG)
        self.config.chmod(0o600)
        self.env = patch.dict(os.environ, {'HOME': str(self.home)})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def test_preflight_does_not_write(self):
        with patch.object(sys, 'argv', ['x', '123', 'preflight']), \
             patch.object(change.bridge, 'check_services'), patch.object(change, 'probe'):
            change.main()
        self.assertEqual(self.config.read_bytes(), CONFIG)
        self.assertFalse((self.home/'.config/hermes-model-relay/switches/123').exists())

    def test_install_retains_private_preimage(self):
        with patch.object(sys, 'argv', ['x', '123', 'install']), \
             patch.object(change.bridge, 'check_services'), patch.object(change, 'probe'):
            change.main()
        self.assertIn(b'platform_toolsets:', self.config.read_bytes())
        txn = self.home/'.config/hermes-model-relay/switches/123/transaction'
        self.assertEqual((txn/'0.old').read_bytes(), CONFIG)
        self.assertEqual((txn/'0.old').stat().st_mode & 0o777, 0o600)

    def test_failure_after_install_restores_preimage(self):
        with patch.object(sys, 'argv', ['x', '123', 'install']), patch.object(change, 'probe'), \
             patch.object(change.bridge, 'check_services', side_effect=[None, None, ValueError('failure')]):
            with self.assertRaises(ValueError):
                change.main()
        self.assertEqual(self.config.read_bytes(), CONFIG)

    def test_preflight_failure_never_writes(self):
        with patch.object(sys, 'argv', ['x', '123', 'install']), \
             patch.object(change.bridge, 'check_services'), patch.object(change, 'probe', side_effect=ValueError('failure')):
            with self.assertRaises(ValueError):
                change.main()
        self.assertEqual(self.config.read_bytes(), CONFIG)


if __name__ == '__main__':
    unittest.main()
