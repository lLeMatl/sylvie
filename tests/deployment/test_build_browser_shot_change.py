import ast
import base64
import hashlib
from pathlib import Path
import subprocess
import sys
import unittest

ROOT=Path(__file__).resolve().parents[2]

class BrowserShotBootstrapTests(unittest.TestCase):
    def test_pinned_preimage_and_candidate_embedded(self):
        script=subprocess.run([sys.executable,str(ROOT/'deploy/autodeploy/build_browser_shot_change.py')],
                              check=True,capture_output=True,text=True).stdout
        ast.parse(script)
        assignment=next(line for line in script.splitlines() if line.startswith('payload = '))
        payload=ast.literal_eval(assignment.removeprefix('payload = '))
        self.assertEqual(hashlib.sha256(base64.b64decode(payload['old.py'])).hexdigest(),
                         '5166e4e6981c1160349a2ae5304597741ddd3e2a75a1d265bd3391e5bb1c8ae6')
        self.assertEqual(base64.b64decode(payload['new.py']), (ROOT/'hermes-agent/tools/browser_use_shot.py').read_bytes())

if __name__=='__main__': unittest.main()
