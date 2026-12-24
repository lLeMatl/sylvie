import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/transaction_files.py'
spec = importlib.util.spec_from_file_location('transaction_files', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class TransactionFileTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.target1 = self.root / 'one'
        self.target2 = self.root / 'two'
        self.target1.write_bytes(b'original one')
        self.target2.write_bytes(b'original two')
        self.target1.chmod(0o600)
        self.target2.chmod(0o644)
        self.base = self.root / 'transactions'
        self.base.mkdir(mode=0o700)
        self.tx = self.base / 'transaction'
        mod.prepare(self.tx, [(self.target1, b'new one'), (self.target2, b'new two')])

    def tearDown(self): self.tmp.cleanup()

    def test_install_restore_is_idempotent_and_preserves_modes(self):
        mod.install(self.tx)
        self.assertEqual(self.target1.read_bytes(), b'new one')
        self.assertEqual(self.target2.read_bytes(), b'new two')
        mod.restore(self.tx)
        mod.restore(self.tx)
        self.assertEqual(self.target1.read_bytes(), b'original one')
        self.assertEqual(self.target2.read_bytes(), b'original two')
        self.assertEqual(self.target1.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.target2.stat().st_mode & 0o777, 0o644)

    def test_partial_install_can_be_recovered(self):
        real_replace = mod._replace
        def fail_second(path, *args):
            if path == self.target2:
                raise OSError('simulated crash')
            return real_replace(path, *args)
        with patch.object(mod, '_replace', side_effect=fail_second), self.assertRaises(OSError):
            mod.install(self.tx)
        self.assertEqual(self.target1.read_bytes(), b'new one')
        mod.restore(self.tx)
        self.assertEqual(self.target1.read_bytes(), b'original one')
        self.assertEqual(self.target2.read_bytes(), b'original two')

    def test_conflict_refuses_recovery_before_any_changes(self):
        mod.install(self.tx)
        self.target2.write_bytes(b'operator change')
        with self.assertRaises(ValueError): mod.restore(self.tx)
        self.assertEqual(self.target1.read_bytes(), b'new one')
        self.assertEqual(self.target2.read_bytes(), b'operator change')

    def test_install_refuses_changed_target_without_partial_publication(self):
        self.target2.write_bytes(b'operator change')
        with self.assertRaises(ValueError): mod.install(self.tx)
        self.assertEqual(self.target1.read_bytes(), b'original one')

    def test_symlink_hardlink_and_unsafe_backup_are_rejected(self):
        self.target1.unlink()
        self.target1.symlink_to(self.target2)
        with self.assertRaises(ValueError): mod.install(self.tx)
        self.target1.unlink()
        os.link(self.target2, self.target1)
        with self.assertRaises(ValueError): mod.install(self.tx)
        (self.tx / '0.old').chmod(0o644)
        with self.assertRaises(ValueError): mod.restore(self.tx)


if __name__ == '__main__': unittest.main()
