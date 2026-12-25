import ast
import base64
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]

class ChunkStageBuildTests(unittest.TestCase):
    def test_stage_is_parallel_and_targets_new_port(self):
        output = subprocess.run([sys.executable, str(ROOT/'deploy/autodeploy/build_chunk_stage.py')],
                                check=True, text=True, capture_output=True).stdout
        ast.parse(output)
        assignment = next(line for line in output.splitlines() if line.startswith('payload = '))
        payload = ast.literal_eval(assignment.removeprefix('payload = '))
        bridge = base64.b64decode(payload['bridge'])
        probe = base64.b64decode(payload['probe'])
        self.assertIn(b'PORT = 18518', bridge)
        self.assertIn(b'127.0.0.1:18518', probe)
        self.assertIn('hermes-model-chunk.service', output)
        self.assertNotIn('hermes-model-compression.service', output)
        self.assertIn("HERMES_TEST_MODEL='kitani27'", output)

if __name__ == '__main__': unittest.main()
