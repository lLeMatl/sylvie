import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'deploy/autodeploy'))
import configure_chunk_route as change
import render_chunk_route as renderer

TOKEN = 'a'*64
CONFIG = ('''model:
  default: kitani/qwen-27b
  provider: custom
  base_url: http://127.0.0.1:18517/v1
  api_key: "''' + TOKEN + '''"
fallback_providers:
  - provider: custom
    model: puta
    base_url: https://ahura.site/v1
    key_env: OLD_API_KEY
''').encode()

class ChunkRouteChangeTests(unittest.TestCase):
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
        self.env = patch.dict(os.environ, {'HOME':str(self.home)})
        self.env.start()
        self.argv = patch.object(sys, 'argv', ['configure_chunk_route.py','123'])
        self.argv.start()
    def tearDown(self):
        self.argv.stop(); self.env.stop(); self.tmp.cleanup()
    def test_switch_with_private_preimage(self):
        with patch.object(change, 'check_services'): change.main()
        self.assertIn(renderer.NEW.encode(), self.config.read_bytes())
        txn = self.home/'.config/hermes-model-relay/switches/123/transaction'
        self.assertEqual((txn/'0.old').read_bytes(), CONFIG)
        self.assertEqual((txn/'0.old').stat().st_mode & 0o777, 0o600)
    def test_post_install_failure_restores_old_config(self):
        with patch.object(change, 'check_services', side_effect=[None, ValueError('health')]):
            with self.assertRaises(ValueError): change.main()
        self.assertEqual(self.config.read_bytes(), CONFIG)
    def test_bad_route_leaves_config_untouched(self):
        bad = CONFIG.replace(b'kitani/qwen-27b', b'other')
        self.config.write_bytes(bad)
        with patch.object(change, 'check_services'):
            with self.assertRaises(ValueError): change.main()
        self.assertEqual(self.config.read_bytes(), bad)

if __name__ == '__main__': unittest.main()
