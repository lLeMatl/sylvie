#!/usr/bin/env python3
"""Encrypted Hermes backups to a pre-existing private Hugging Face dataset."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from uuid import uuid4

CONFIG = Path.home() / ".config" / "hermes-vps"
REPO_ROOT = Path(__file__).resolve().parents[2]
AGENT = REPO_ROOT / "hermes-agent"


class ConfigurationError(Exception):
    pass


def private_file(path):
    if path.is_symlink() or not path.is_file():
        raise ConfigurationError(f"Missing regular file: {path}")
    stat = path.stat()
    if stat.st_uid != os.getuid() or stat.st_mode & 0o077:
        raise ConfigurationError(f"File must belong to this user and have mode 600: {path}")
    value = path.read_text(encoding="utf-8").strip()
    if not value or "\n" in value or "\r" in value:
        raise ConfigurationError(f"Expected one nonempty line in {path}")
    return value


def load_settings():
    settings = json.loads((CONFIG / "settings.json").read_text(encoding="utf-8"))
    repo_id = settings.get("dataset_repo", "")
    if not isinstance(repo_id, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*", repo_id):
        raise ConfigurationError("dataset_repo must be a Hugging Face namespace/name")
    return repo_id, private_file(CONFIG / "hf-token"), private_file(CONFIG / "backup-passphrase")


def ensure_private(api, repo_id, token):
    info = api.repo_info(repo_id=repo_id, repo_type="dataset", token=token)
    if info.private is not True:
        raise ConfigurationError("Hugging Face dataset must exist and be private; refusing to continue")


def gpg(action, source, destination, passphrase):
    cmd = ["gpg", "--batch", "--no-tty", "--yes", "--pinentry-mode", "loopback",
           "--passphrase-fd", "0", "--output", str(destination)]
    if action == "encrypt":
        cmd += ["--symmetric", "--cipher-algo", "AES256", str(source)]
    else:
        cmd += ["--decrypt", str(source)]
    subprocess.run(cmd, input=(passphrase + "\n").encode(), check=True)


def digest(path):
    result = hashlib.sha256()
    with open(path, "rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.digest()


def backup(api, repo_id, token, passphrase):
    ensure_private(api, repo_id, token)
    with tempfile.TemporaryDirectory(prefix="hermes-vps-backup-") as tmp:
        zip_path = Path(tmp) / "hermes.zip"
        encrypted = Path(tmp) / "hermes.zip.gpg"
        subprocess.run([str(AGENT / "scripts/run-in-hermes-env"), str(AGENT / "hermes"),
                        "backup", "--output", str(zip_path), "--keep", "0"], check=True, cwd=AGENT)
        if not zip_path.is_file() or zip_path.stat().st_size == 0:
            raise RuntimeError("Hermes did not create a backup archive")
        gpg("encrypt", zip_path, encrypted, passphrase)
        # Check that encryption and decryption preserve the complete archive.
        checked = Path(tmp) / "verified.zip"
        gpg("decrypt", encrypted, checked, passphrase)
        if digest(zip_path) != digest(checked):
            raise RuntimeError("Backup encryption verification failed")
        checked.unlink()
        zip_path.unlink()
        ensure_private(api, repo_id, token)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        remote_path = f"snapshots/hermes-{stamp}-{uuid4().hex[:12]}.zip.gpg"
        api.upload_file(path_or_fileobj=str(encrypted), path_in_repo=remote_path,
                        repo_id=repo_id, repo_type="dataset", token=token)
        print(f"Encrypted backup uploaded: {repo_id}/{remote_path}")


def download(api, repo_id, token, passphrase, remote_path, destination):
    if not re.fullmatch(r"snapshots/hermes-[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}\.zip\.gpg", remote_path):
        raise ConfigurationError("Invalid backup path")
    destination = Path(destination).expanduser().absolute()
    if destination.exists() or destination.is_symlink():
        raise ConfigurationError("Destination already exists")
    ensure_private(api, repo_id, token)
    from huggingface_hub import hf_hub_download
    with tempfile.TemporaryDirectory(prefix="hermes-vps-restore-") as tmp:
        encrypted = hf_hub_download(repo_id=repo_id, repo_type="dataset", filename=remote_path,
                                    token=token, local_dir=tmp)
        # Reserve exclusively and never replace an existing destination.
        fd = os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(fd)
        try:
            gpg("decrypt", encrypted, destination, passphrase)
        except BaseException:
            destination.unlink(missing_ok=True)
            raise
    print(f"Decrypted archive: {destination}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("backup")
    restore = sub.add_parser("download")
    restore.add_argument("remote_path")
    restore.add_argument("destination")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        from huggingface_hub import HfApi
        repo_id, token, passphrase = load_settings()
        api = HfApi()
        if args.command == "backup":
            backup(api, repo_id, token, passphrase)
        else:
            download(api, repo_id, token, passphrase, args.remote_path, args.destination)
    except Exception as exc:
        # API exceptions may contain sensitive request details; don't print them.
        if isinstance(exc, (ConfigurationError, FileNotFoundError)):
            print(f"Backup error: {exc}", file=sys.stderr)
        else:
            print(f"Backup error: {type(exc).__name__}; check configuration and connectivity", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
