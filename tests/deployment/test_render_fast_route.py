import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('render_fast_route', Path(__file__).resolve().parents[2] / 'deploy/autodeploy/render_fast_route.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
TOKEN = 'a' * 64


def config():
    return ('''# header stays
model:
  default: puta # current model
  provider: custom
  base_url: https://ahura.site/v1
  api_key: "$AI_API_KEY"
  other: 17
streaming:
  enabled: true
fallback_providers:
  - provider: custom
    model: infercom/gpt-oss-120b
    base_url: https://hermes-model-relay.altiora-ir.workers.dev/v1
    api_key: "''' + TOKEN + '''"
''').encode()


class FastRouteTests(unittest.TestCase):
    def test_preserves_non_route_data_and_uses_reference_for_ahura(self):
        output = mod.render(config(), TOKEN)
        parsed = mod.parse(output)
        self.assertTrue(output.startswith(b'# header stays'))
        self.assertIn(b'# current model', output)
        self.assertEqual(parsed['model']['default'], mod.NEW_MODEL)
        self.assertEqual(parsed['model']['base_url'], mod.NEW_ORIGIN)
        self.assertEqual(parsed['model']['other'], 17)
        self.assertTrue(parsed['streaming']['enabled'])
        self.assertEqual(parsed['fallback_providers'], [{'provider':'custom','model':'puta','base_url':mod.OLD_ORIGIN,'key_env':'AI_API_KEY'}])
    def test_rejects_wrong_old_route(self):
        with self.assertRaises(ValueError):
            mod.render(config().replace(b'default: puta', b'default: other'), TOKEN)
    def test_rejects_duplicate_key(self):
        with self.assertRaises(ValueError):
            mod.render(config() + b'model: {}\n', TOKEN)
    def test_rejects_wrong_token_or_existing_extra_fallback(self):
        with self.assertRaises(ValueError): mod.render(config(), 'b'*64)
        with self.assertRaises(ValueError): mod.render(config()+b'fallback_model: other\n', TOKEN)
    def test_rejects_literal_provider_key(self):
        with self.assertRaises(ValueError):
            mod.render(config().replace(b'$AI_API_KEY', b'literal'), TOKEN)

if __name__ == '__main__': unittest.main()
