import importlib.util
from pathlib import Path
import sys
import unittest

root = Path(__file__).resolve().parents[2] / 'deploy/autodeploy'
sys.path.insert(0, str(root))
spec = importlib.util.spec_from_file_location('probe_model_tasks', root / 'probe_model_tasks.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class ModelTasksTests(unittest.TestCase):
    def test_tasks_are_strictly_checked(self):
        self.assertTrue(mod.evaluate('json', '{"n":143,"t":"سلام"}', []))
        self.assertFalse(mod.evaluate('json', '{"n":143,"t":"سلام","extra":1}', []))
        self.assertTrue(mod.evaluate('math', '۱۱۳', []))
        self.assertFalse(mod.evaluate('math', '۱۱۳ واحد', []))
        self.assertTrue(mod.evaluate('tool', '', [{'name':'weather','arguments':'{"city":"تهران"}'}]))
        self.assertFalse(mod.evaluate('tool', '', [{'name':'weather','arguments':'{"city":"مشهد"}'}]))
        self.assertFalse(mod.evaluate('tool', '', [{'name':'weather','arguments':'not-json'}]))


if __name__ == '__main__':
    unittest.main()
