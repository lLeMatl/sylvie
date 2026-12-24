import importlib.util
import os
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/inspect_cutover.py'
spec = importlib.util.spec_from_file_location('inspect_cutover', SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class InspectCutoverTests(unittest.TestCase):
    def test_config_categories_never_return_values(self):
        config = {'telegram': {'enabled': False, 'proxy_url': 'private',
                               'extra': {'base_url': 'sensitive', 'drop_pending_on_cold_boot': True}},
                  'secrets': {'anything': 'private'}}
        result = module.summarize_config(config)
        self.assertTrue(all(value == 'yes' for value in result.values()))
        self.assertNotIn('private', repr(result))
        self.assertTrue(all(value == 'no' for value in module.summarize_config({}).values()))
        with self.assertRaises(ValueError):
            module.summarize_config([])

    def test_environment_counts_without_reporting_values(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = Path(tmp) / '.env'
            env.write_text('export TELEGRAM_BOT_TOKEN=secret-one\nTELEGRAM_BOT_TOKEN=secret-two\n'
                           'HERMES_TELEGRAM_RELAY_URL=https://example.invalid\n# TELEGRAM_PROXY=x\n')
            env.chmod(0o600)
            state, values = module.classify_env(env)
            self.assertEqual(state, 'private')
            self.assertEqual(module.present(values, 'TELEGRAM_BOT_TOKEN'), 'multiple')
            self.assertEqual(module.present(values, 'HERMES_TELEGRAM_RELAY_URL'), 'one')
            self.assertEqual(module.present(values, 'TELEGRAM_PROXY'), 'none')
            env.chmod(0o644)
            self.assertEqual(module.classify_env(env)[0], 'nonprivate')
            link = Path(tmp) / 'link'
            link.symlink_to(env)
            self.assertEqual(module.classify_env(link)[0], 'unsafe')
            self.assertEqual(module.classify_env(Path(tmp) / 'missing')[0], 'absent')


if __name__ == '__main__':
    unittest.main()
