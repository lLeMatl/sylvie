import importlib.util
from pathlib import Path
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/diagnose_provider.py'
spec = importlib.util.spec_from_file_location('diagnose_provider', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class ProviderDiagnosticTests(unittest.TestCase):
    def test_fixed_counts_without_private_log_content(self):
        log = ('model provider error: 401 secret-url\nmodel-context warm-up failed (non-fatal)\n'
               'Provider timeout while calling model\nAgent turn failed; reply sanitized\n'
               'unrelated 403\nTelegram API error: timed out at api.telegram.org\nmodel 429 rate limit error\n')
        counts = mod.classify(log)
        self.assertEqual(counts['auth'], 1)
        self.assertEqual(counts['warmup_nonfatal'], 1)
        self.assertEqual(counts['timeout'], 1)
        self.assertEqual(counts['provider_error_lines'], 4)
        self.assertEqual(counts['agent_turn_failed'], 1)
        self.assertEqual(counts['rate_limit'], 1)
        self.assertEqual(counts['forbidden'], 0)
        self.assertNotIn('secret-url', repr(counts))


if __name__ == '__main__': unittest.main()
