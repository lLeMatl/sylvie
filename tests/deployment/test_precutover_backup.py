import contextlib
import importlib.util
import io
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/precutover_backup.py'
spec = importlib.util.spec_from_file_location('precutover_backup', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class PrecutoverBackupTests(unittest.TestCase):
    def run_backup(self, missing_state=False, free=10 * 1024**3):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            launcher = home / 'sylvie/hermes-agent/.hermes/bin/hermes'
            launcher.parent.mkdir(parents=True)
            launcher.write_text('launcher')
            launcher.chmod(0o700)
            hermes_home = home / '.hermes'
            hermes_home.mkdir()
            (hermes_home / 'state.db').write_bytes(b'state')
            (home / '.local/share').mkdir(parents=True)
            seen = []
            def fake(args, **kwargs):
                seen.append(args)
                if args[0] == 'du':
                    return subprocess.CompletedProcess(args, 0, b'1000\t/path\n', b'')
                if args[0] == str(launcher):
                    path = Path(args[args.index('--output') + 1])
                    with zipfile.ZipFile(path, 'w') as z:
                        z.writestr('.env', 'private-token')
                        z.writestr('config.yaml', 'private-config')
                        if not missing_state:
                            z.writestr('state.db', 'private-state')
                    path.chmod(0o600)
                return subprocess.CompletedProcess(args, 0, b'', b'')
            out = io.StringIO()
            mask = os.umask(0o077)
            try:
                with patch.object(mod.Path, 'home', return_value=home), patch.object(mod.sys, 'argv', ['backup', '123']), \
                     patch.object(mod, 'command', side_effect=fake), \
                     patch.object(mod.shutil, 'disk_usage', return_value=type('Usage', (), {'free': free})()), \
                     contextlib.redirect_stdout(out):
                    if missing_state or free < 4 * 1024**3:
                        with self.assertRaises(ValueError): mod.main()
                    else:
                        mod.main()
            finally:
                os.umask(mask)
            archive = home / '.local/share/hermes-relay-backups/pre-cutover-123.zip'
            return seen, out.getvalue(), archive.exists()

    def test_full_private_backup_verified_without_service_stop(self):
        seen, output, exists = self.run_backup()
        self.assertTrue(exists)
        self.assertIn('backup_archive=verified', output)
        self.assertIn('original_gateway_still_active=yes', output)
        self.assertNotIn('private-token', output)
        self.assertFalse(any('stop' in command for command in seen))
        self.assertTrue(any('--keep' in command and command[command.index('--keep') + 1] == '0' for command in seen))

    def test_incomplete_archive_retained_and_low_space_refused(self):
        _, output, exists = self.run_backup(missing_state=True)
        self.assertTrue(exists)
        self.assertNotIn('backup_archive=verified', output)
        seen, _, exists = self.run_backup(free=100)
        self.assertFalse(exists)
        self.assertFalse(any('backup' in command for command in seen))


if __name__ == '__main__': unittest.main()
