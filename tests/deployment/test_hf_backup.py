import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

MODULE_PATH = Path(__file__).resolve().parents[2] / "deploy/ubuntu24/hf_backup.py"
spec = importlib.util.spec_from_file_location("hf_backup", MODULE_PATH)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class Api:
    def __init__(self, private=True):
        self.private = private
        self.uploads = []

    def repo_info(self, **kwargs):
        return types.SimpleNamespace(private=self.private)

    def upload_file(self, **kwargs):
        self.uploads.append((kwargs["path_in_repo"], Path(kwargs["path_or_fileobj"]).read_bytes()))


class BackupTests(unittest.TestCase):
    def test_secret_file_requires_private_mode_and_rejects_symlink(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "secret"
            p.write_text("test-value\n")
            p.chmod(0o600)
            self.assertEqual(mod.private_file(p), "test-value")
            link = Path(tmp) / "link"
            link.symlink_to(p)
            with self.assertRaises(mod.ConfigurationError):
                mod.private_file(link)
            p.chmod(0o644)
            with self.assertRaises(mod.ConfigurationError):
                mod.private_file(p)

    def test_public_repository_never_backed_up(self):
        api = Api(private=False)
        with patch.object(mod.subprocess, "run") as run:
            with self.assertRaises(mod.ConfigurationError):
                mod.backup(api, "name/repo", "test-token", "test-password")
            run.assert_not_called()
        self.assertEqual(api.uploads, [])

    def test_backup_uploads_only_verified_encrypted_file(self):
        api = Api()
        def fake_run(cmd, **kwargs):
            Path(cmd[cmd.index("--output") + 1]).write_bytes(b"private data")
        def fake_gpg(action, source, destination, passphrase):
            data = Path(source).read_bytes()
            Path(destination).write_bytes(b"encrypted:" + data if action == "encrypt" else data.removeprefix(b"encrypted:"))
        with patch.object(mod.subprocess, "run", side_effect=fake_run), patch.object(mod, "gpg", side_effect=fake_gpg):
            mod.backup(api, "name/repo", "test-token", "test-password")
        self.assertEqual(len(api.uploads), 1)
        self.assertRegex(api.uploads[0][0], r"^snapshots/hermes-\d{8}T\d{6}Z-[0-9a-f]{12}\.zip\.gpg$")
        self.assertEqual(api.uploads[0][1], b"encrypted:private data")

    def test_corrupt_decryption_is_not_uploaded(self):
        api = Api()
        def fake_run(cmd, **kwargs):
            Path(cmd[cmd.index("--output") + 1]).write_bytes(b"original")
        def fake_gpg(action, source, destination, passphrase):
            Path(destination).write_bytes(b"wrong")
        with patch.object(mod.subprocess, "run", side_effect=fake_run), patch.object(mod, "gpg", side_effect=fake_gpg):
            with self.assertRaises(RuntimeError):
                mod.backup(api, "name/repo", "test-token", "test-password")
        self.assertEqual(api.uploads, [])

    def test_failed_hermes_backup_is_not_uploaded(self):
        api = Api()
        with patch.object(mod.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "hermes")), patch.object(mod, "gpg") as encrypt:
            with self.assertRaises(subprocess.CalledProcessError):
                mod.backup(api, "name/repo", "test-token", "test-password")
            encrypt.assert_not_called()
        self.assertEqual(api.uploads, [])

    def test_backup_checks_repository_privacy_again_before_upload(self):
        api = Api()
        checks = iter([True, False])
        api.repo_info = lambda **kwargs: types.SimpleNamespace(private=next(checks))
        def fake_run(cmd, **kwargs):
            Path(cmd[cmd.index("--output") + 1]).write_bytes(b"data")
        def fake_gpg(action, source, destination, passphrase):
            Path(destination).write_bytes(Path(source).read_bytes())
        with patch.object(mod.subprocess, "run", side_effect=fake_run), patch.object(mod, "gpg", side_effect=fake_gpg):
            with self.assertRaises(mod.ConfigurationError):
                mod.backup(api, "name/repo", "test-token", "test-password")
        self.assertEqual(api.uploads, [])

    def test_download_does_not_overwrite_or_accept_untrusted_path(self):
        api = Api()
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "archive.zip"
            target.write_text("existing")
            with self.assertRaises(mod.ConfigurationError):
                mod.download(api, "name/repo", "token", "password", "../../file", target)
            with self.assertRaises(mod.ConfigurationError):
                mod.download(api, "name/repo", "token", "password", "snapshots/hermes-20260101T000000Z-123456789abc.zip.gpg", target)
            self.assertEqual(target.read_text(), "existing")

    def test_download_decrypts_to_new_private_file(self):
        api = Api()
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "restore.zip"
            encrypted = Path(tmp) / "encrypted"
            encrypted.write_bytes(b"encrypted")
            hf = types.SimpleNamespace(hf_hub_download=lambda **kwargs: str(encrypted))
            def fake_gpg(action, source, destination, passphrase):
                Path(destination).write_bytes(b"restored")
            with patch.dict(sys.modules, {"huggingface_hub": hf}), patch.object(mod, "gpg", side_effect=fake_gpg):
                mod.download(api, "name/repo", "token", "password", "snapshots/hermes-20260101T000000Z-123456789abc.zip.gpg", target)
            self.assertEqual(target.read_bytes(), b"restored")
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)

    def test_failed_decryption_removes_partial_restore(self):
        api = Api()
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "restore.zip"
            hf = types.SimpleNamespace(hf_hub_download=lambda **kwargs: str(Path(tmp) / "encrypted"))
            with patch.dict(sys.modules, {"huggingface_hub": hf}), patch.object(mod, "gpg", side_effect=RuntimeError("bad key")):
                with self.assertRaises(RuntimeError):
                    mod.download(api, "name/repo", "token", "password", "snapshots/hermes-20260101T000000Z-123456789abc.zip.gpg", target)
            self.assertFalse(target.exists())

    def test_gpg_uses_stdin_not_command_line_for_secret(self):
        with patch.object(mod.subprocess, "run") as run:
            mod.gpg("encrypt", "input", "output", "sensitive-password")
            args, kwargs = run.call_args
            self.assertNotIn("sensitive-password", " ".join(args[0]))
            self.assertEqual(kwargs["input"], b"sensitive-password\n")
            self.assertIn("--passphrase-fd", args[0])


if __name__ == "__main__":
    unittest.main()
