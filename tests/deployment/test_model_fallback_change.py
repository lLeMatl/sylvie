import importlib.util
from pathlib import Path
import sys
import unittest

root = Path(__file__).resolve().parents[2] / 'deploy/autodeploy'
sys.path.insert(0, str(root))
spec = importlib.util.spec_from_file_location('configure_model_fallback', root / 'configure_model_fallback.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

SECRET = 'a' * 64
CONFIG = b'''# preserve exactly\nmodel:\n  provider: custom\n  default: puta\n  base_url: https://ahura.site/v1\n  api_key: ${OLD_SECRET}\nstreaming:\n  enabled: true\n'''


class FallbackChangeTests(unittest.TestCase):
    def test_render_preserves_existing_configuration(self):
        out = mod.render(CONFIG, SECRET)
        self.assertTrue(out.startswith(CONFIG))
        data = mod.load_config(out)
        self.assertEqual(data['model'], mod.load_config(CONFIG)['model'])
        self.assertEqual(data['streaming'], {'enabled': True})
        self.assertEqual(data['fallback_providers'], [{'provider': 'custom', 'model': mod.MODEL,
                                                       'base_url': mod.ORIGIN, 'api_key': SECRET}])

    def test_existing_fallback_and_unknown_route_are_never_overwritten(self):
        with self.assertRaises(ValueError):
            mod.render(CONFIG + b'fallback_providers: []\n', SECRET)
        with self.assertRaises(ValueError):
            mod.render(CONFIG.replace(b'https://ahura.site/v1', b'https://other.example/v1'), SECRET)
        with self.assertRaises(ValueError):
            mod.render(CONFIG.replace(b'default: puta', b'default: other'), SECRET)

    def test_invalid_secret_and_duplicate_yaml_fail_closed(self):
        with self.assertRaises(ValueError):
            mod.render(CONFIG, 'invalid')
        with self.assertRaises(ValueError):
            mod.render(CONFIG + b'model: {}\n', SECRET)


if __name__ == '__main__':
    unittest.main()
