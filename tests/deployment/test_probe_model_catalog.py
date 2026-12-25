import importlib.util
from pathlib import Path
import sys
import unittest

root = Path(__file__).resolve().parents[2] / 'deploy/autodeploy'
sys.path.insert(0, str(root))
spec = importlib.util.spec_from_file_location('probe_model_catalog', root / 'probe_model_catalog.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class CatalogTests(unittest.TestCase):
    def test_returns_only_fixed_categories(self):
        result = mod.classify_catalog({'data': [{'id': 'puta'}, {'id': 'some/gpt-4.1'}, {'id': 'gemini-fast'}]})
        self.assertEqual(result['catalog_models'], 3)
        self.assertEqual(result['catalog_puta'], 'yes')
        self.assertEqual(result['catalog_gpt'], 'yes')
        self.assertEqual(result['catalog_gemini'], 'yes')
        self.assertEqual(result['catalog_claude'], 'no')
        self.assertNotIn('some/gpt-4.1', repr(result))
    def test_refuses_invalid_catalog(self):
        with self.assertRaises(ValueError): mod.classify_catalog({'error': 'no'})

if __name__ == '__main__': unittest.main()
