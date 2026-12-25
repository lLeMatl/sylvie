import importlib.util
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy'
sys.path.insert(0, str(ROOT))
spec = importlib.util.spec_from_file_location('enable_gateway_streaming', ROOT / 'enable_gateway_streaming.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class StreamingConfigTests(unittest.TestCase):
    def test_only_appends_safe_setting_without_reformatting(self):
        original = b'# original comment\nmodel:\n  default: puta\nother: "sensitive"'
        result = mod.rendered(original)
        self.assertTrue(result.startswith(original + b'\n'))
        self.assertIn(b'streaming:\n  enabled: true\n', result)

    def test_rejects_existing_setting_and_yaml_document_end(self):
        for raw in (b'streaming:\n  enabled: false\n', b'a: 1\n...\n',
                    b'display:\n  platforms:\n    telegram:\n      streaming: false\n'):
            with self.subTest(raw=raw), self.assertRaises((ValueError, mod.yaml.YAMLError)):
                mod.rendered(raw)

    def test_recovery_restores_configuration_without_touching_database(self):
        events = []
        with patch.object(mod.gateway, 'marker', side_effect=[False, False, True]), \
             patch.object(mod.gateway, 'request_unit', side_effect=lambda action: events.append(action)), \
             patch.object(mod.gateway, 'wait_state', side_effect=lambda state, _: events.append(state)), \
             patch.object(mod.files, 'restore', side_effect=lambda _: events.append('restore')), \
             patch.object(mod.gateway, 'mark', side_effect=lambda *_: events.append('mark')):
            self.assertEqual(mod.recover(Path('/fixture')), 'restored')
        self.assertEqual(events, ['stop', 'inactive', 'restore', 'start', 'active', 'mark'])

if __name__ == '__main__': unittest.main()
