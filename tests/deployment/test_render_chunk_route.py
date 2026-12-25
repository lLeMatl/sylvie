import copy
import sys
from pathlib import Path
import unittest
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'deploy/autodeploy'))
import render_chunk_route as route

TOKEN = 'a' * 64
BASE = {'model': {'provider': 'custom', 'default': 'kitani/qwen-27b', 'base_url': route.OLD, 'api_key': TOKEN},
        'fallback_providers': [{'provider': 'custom', 'model': 'puta', 'base_url': 'https://ahura.site/v1', 'key_env': 'OLD_API_KEY'}],
        'extra': {'keep': ['unchanged']}}

class ChunkRouteTests(unittest.TestCase):
    def test_only_url_changes(self):
        raw = yaml.safe_dump(BASE).encode()
        result = route.render(raw, TOKEN)
        expected = copy.deepcopy(BASE)
        expected['model']['base_url'] = route.NEW
        self.assertEqual(yaml.safe_load(result), expected)
        self.assertEqual(result.replace(route.NEW.encode(), route.OLD.encode()), raw.replace(route.OLD.encode(), ('"'+route.OLD+'"').encode()))

    def test_refuses_unexpected_model_fallback_and_duplicates(self):
        for part, value in (('base_url', 'https://other.invalid'), ('api_key', 'b'*64), ('default', 'other')):
            bad = copy.deepcopy(BASE); bad['model'][part] = value
            with self.assertRaises(ValueError): route.render(yaml.safe_dump(bad).encode(), TOKEN)
        bad = copy.deepcopy(BASE); bad['fallback_providers'] = []
        with self.assertRaises(ValueError): route.render(yaml.safe_dump(bad).encode(), TOKEN)
        with self.assertRaises(ValueError): route.render(yaml.safe_dump(BASE).encode() + b'model: {}\n', TOKEN)

if __name__ == '__main__': unittest.main()
