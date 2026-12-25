import importlib.util
from pathlib import Path
import sys
import unittest

root = Path(__file__).resolve().parents[2] / 'deploy/autodeploy'
sys.path.insert(0, str(root))
spec = importlib.util.spec_from_file_location('probe_model_comparison', root / 'probe_model_comparison.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

class ModelComparisonTests(unittest.TestCase):
    def test_exact_synthetic_task(self):
        self.assertTrue(mod.evaluate('{"n":143,"t":"سلام"}'))
        self.assertFalse(mod.evaluate('{"n":143,"t":"سلام","extra":0}'))
        self.assertFalse(mod.evaluate('not-json'))
        self.assertFalse(mod.evaluate('{"n":42,"t":"سلام"}'))

if __name__ == '__main__': unittest.main()
