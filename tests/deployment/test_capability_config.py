import copy
from pathlib import Path
import sys
import unittest
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/'deploy/autodeploy'))
import render_capability_config as render

TOKEN = 'a' * 64
BASE = {'model': {'default': 'kitani/qwen-27b', 'provider': 'custom',
                  'base_url': 'http://127.0.0.1:18518/v1', 'api_key': TOKEN},
        'providers': {'custom': {'models': {'kitani/qwen-27b': {'stale_timeout_seconds': 60}}}},
        'other': {'remain': ['unchanged']}}


class CapabilityConfigTests(unittest.TestCase):
    def test_only_adds_telegram_selection_and_approval_policy(self):
        raw = b'# preserve original\n' + yaml.safe_dump(BASE).encode()
        output = render.render(raw, TOKEN)
        self.assertTrue(output.startswith(raw))
        expected = copy.deepcopy(BASE)
        expected['platform_toolsets'] = {'telegram': render.TELEGRAM_TOOLSETS}
        expected['approvals'] = render.APPROVALS
        self.assertEqual(yaml.safe_load(output), expected)
        for name in render.SENSITIVE_TOOLS:
            self.assertEqual(expected['approvals']['tools'][name], 'ask')

    def test_refuses_existing_sensitive_configuration_and_wrong_primary(self):
        for mutation in ('platform', 'approvals', 'disabled', 'skills', 'provider', 'model',
                         'origin', 'token', 'duplicate', 'terminator'):
            value = copy.deepcopy(BASE)
            token = TOKEN
            if mutation == 'platform': value['platform_toolsets'] = {'telegram': []}
            if mutation == 'approvals': value['approvals'] = {'mode': 'off'}
            if mutation == 'disabled': value['agent'] = {'disabled_toolsets': ['terminal']}
            if mutation == 'skills': value['skills'] = {'disabled': ['untrusted-skill']}
            if mutation == 'provider': value['model']['provider'] = 'other'
            if mutation == 'model': value['model']['default'] = 'other'
            if mutation == 'origin': value['model']['base_url'] = 'http://127.0.0.1:18517/v1'
            if mutation == 'token': token = 'b' * 64
            raw = yaml.safe_dump(value).encode()
            if mutation == 'duplicate': raw += b'model: {}\n'
            if mutation == 'terminator': raw += b'...\n'
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                render.render(raw, token)


if __name__ == '__main__':
    unittest.main()
