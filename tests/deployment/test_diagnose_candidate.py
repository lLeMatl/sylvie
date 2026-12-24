import importlib.util
from pathlib import Path
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/diagnose_candidate.py'
spec = importlib.util.spec_from_file_location('diagnose_candidate', SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class CandidateDiagnosticsTests(unittest.TestCase):
    def test_fixed_booleans_do_not_include_log_contents(self):
        result = module.classify('Traceback (most recent call last)\nModuleNotFoundError: private_secret\n')
        self.assertTrue(result['traceback'])
        self.assertTrue(result['module_missing'])
        self.assertFalse(result['probe_failed'])
        self.assertNotIn('private_secret', str(result))


if __name__ == '__main__': unittest.main()
