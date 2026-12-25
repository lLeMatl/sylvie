import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'deploy/autodeploy'))
import configure_fast_route as change
import render_fast_route as renderer

TOKEN = 'a' * 64
CONFIG = ('''model:
  default: puta
  provider: custom
  base_url: https://ahura.site/v1
  api_key: "$AI_API_KEY"
streaming:
  enabled: true
fallback_providers:
  - provider: custom
    model: infercom/gpt-oss-120b
    base_url: https://hermes-model-relay.altiora-ir.workers.dev/v1
    api_key: "''' + TOKEN + '''"
''').encode()

class FastRouteChangeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        relay = self.home / '.config/hermes-model-relay'
        relay.mkdir(parents=True, mode=0o700)
        (relay/'client-secret').write_text(TOKEN)
        (relay/'client-secret').chmod(0o600)
        (self.home/'.hermes').mkdir(mode=0o700)
        self.config = self.home/'.hermes/config.yaml'
        self.config.write_bytes(CONFIG)
        self.config.chmod(0o600)
        self.env = patch.dict(os.environ, {'HOME': str(self.home)}, clear=False)
        self.env.start()
        os.environ.pop('HERMES_FAST_ROUTE_PREFLIGHT_ONLY', None)
        self.argv = patch.object(sys, 'argv', ['configure_fast_route.py', '123'])
        self.argv.start()
        self.services = patch.object(change, 'check_services')
        self.services.start()
        self.probe = patch.object(change, 'probe')
        self.probe.start()

    def tearDown(self):
        self.probe.stop(); self.services.stop(); self.argv.stop(); self.env.stop()
        self.tmp.cleanup()

    def test_installs_and_saves_private_preimages(self):
        change.main()
        parsed = renderer.parse(self.config.read_bytes())
        self.assertEqual(parsed['model']['default'], renderer.NEW_MODEL)
        self.assertEqual(parsed['fallback_providers'][0]['key_env'], 'AI_API_KEY')
        txn = self.home/'.config/hermes-model-relay/switches/123/transaction'
        self.assertEqual((txn/'0.old').read_bytes(), CONFIG)
        self.assertEqual((txn/'0.old').stat().st_mode & 0o777, 0o600)

    def test_preflight_does_not_change_config(self):
        os.environ['HERMES_FAST_ROUTE_PREFLIGHT_ONLY'] = '1'
        change.main()
        self.assertEqual(self.config.read_bytes(), CONFIG)
        self.assertFalse((self.home/'.config/hermes-model-relay/switches/123').exists())

    def test_fails_before_change_if_probe_fails(self):
        self.probe.stop()
        with patch.object(change, 'probe', side_effect=ValueError('probe')):
            with self.assertRaises(ValueError): change.main()
        self.probe.start()
        self.assertEqual(self.config.read_bytes(), CONFIG)

    def test_rolls_back_if_postinstall_health_fails(self):
        self.services.stop()
        with patch.object(change, 'check_services', side_effect=[None, None, ValueError('health')]):
            with self.assertRaises(ValueError): change.main()
        self.services.start()
        self.assertEqual(self.config.read_bytes(), CONFIG)

if __name__ == '__main__': unittest.main()
