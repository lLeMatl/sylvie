import importlib.util
import os
from pathlib import Path
import tempfile
import unittest

path = Path(__file__).resolve().parents[2] / 'cloudflare/model-relay/probe_from_vps.py'
spec = importlib.util.spec_from_file_location('model_relay_probe', path)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class SecretTests(unittest.TestCase):
    def test_only_private_regular_secret_is_accepted(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'secret'
            path.write_text('a' * 64, encoding='ascii')
            path.chmod(0o600)
            self.assertEqual(mod.load_secret(path), 'a' * 64)
            path.chmod(0o644)
            with self.assertRaises(ValueError):
                mod.load_secret(path)
            path.chmod(0o600)
            link = Path(root) / 'link'
            link.symlink_to(path)
            with self.assertRaises(ValueError):
                mod.load_secret(link)
            path.write_text('x' * 64, encoding='ascii')
            with self.assertRaises(ValueError):
                mod.load_secret(path)


if __name__ == '__main__':
    unittest.main()
