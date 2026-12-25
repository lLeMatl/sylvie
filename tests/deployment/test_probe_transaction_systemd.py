import importlib.util
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

root = Path(__file__).resolve().parents[2] / 'deploy/autodeploy'
sys.path.insert(0, str(root))
spec = importlib.util.spec_from_file_location('probe_transaction_systemd', root / 'probe_transaction_systemd.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class SystemdProbeTests(unittest.TestCase):
    def test_active_uses_command_returncode(self):
        with patch.object(mod.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0)):
            self.assertTrue(mod.active('fixture'))
        with patch.object(mod.subprocess, 'run', return_value=subprocess.CompletedProcess([], 3)):
            self.assertFalse(mod.active('fixture'))

    def test_only_unique_sandbox_units_are_addressable(self):
        for unit in ('hermes-relay-sandbox-123-before.service', 'hermes-relay-sandbox-123-after-watchdog.timer'):
            mod.ensure_unit(unit)
        for unit in ('hermes-gateway.service', 'hermes-relay-sandbox-0-before.service',
                     'hermes-relay-sandbox-123-before-other.service', '../hermes-gateway.service'):
            with self.subTest(unit=unit), self.assertRaises(ValueError):
                mod.ensure_unit(unit)


if __name__ == '__main__': unittest.main()
