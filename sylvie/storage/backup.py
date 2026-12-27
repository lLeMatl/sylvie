"""Encrypted backups via OpenSSL (AES-256, PBKDF2). The passphrase stays outside the server if you wish."""
from __future__ import annotations

import os
import subprocess
import tarfile
import tempfile
import time
from pathlib import Path


def _openssl(args: list[str], passphrase: str) -> None:
    env = {"PATH": os.environ.get("PATH", ""), "SYLVIE_BK": passphrase}
    subprocess.run(["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-iter", "300000", "-md", "sha256",
                    "-pass", "env:SYLVIE_BK", *args], check=True, env=env, capture_output=True)


def _passphrase() -> str:
    value = os.environ.get("SYLVIE_BACKUP_PASSPHRASE", "")
    if len(value) < 16:
        raise ValueError("Set SYLVIE_BACKUP_PASSPHRASE (16+ characters) to make backups")
    return value


def create(db, data_dir: Path) -> Path:
    passphrase = _passphrase()
    target = data_dir / "backups" / f"{time.strftime('%Y%m%d-%H%M%S')}.tar.gz.enc"
    with tempfile.TemporaryDirectory(dir=data_dir) as tmp:
        snapshot = Path(tmp) / "sylvie.db"
        db.backup_to(snapshot)
        archive = Path(tmp) / "bundle.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            tar.add(snapshot, "sylvie.db")
            for name in ("workspace", "files", "models", "audit.key"):
                if (data_dir / name).exists():
                    tar.add(data_dir / name, name)
        _openssl(["-salt", "-in", str(archive), "-out", str(target)], passphrase)
    os.chmod(target, 0o600)
    return target


def restore(backup: Path, destination: Path) -> Path:
    """Restore into an empty directory, so a bad backup can never overwrite live data."""
    passphrase = _passphrase()
    destination.mkdir(parents=True, exist_ok=True)
    if any(destination.iterdir()):
        raise ValueError("restore destination must be empty")
    with tempfile.TemporaryDirectory() as tmp:
        archive = Path(tmp) / "bundle.tar.gz"
        _openssl(["-d", "-in", str(backup), "-out", str(archive)], passphrase)
        with tarfile.open(archive) as tar:
            members = [m for m in tar.getmembers() if (m.isfile() or m.isdir())
                       and not m.name.startswith("/") and ".." not in Path(m.name).parts]
            tar.extractall(destination, members=members)
    return destination


def prune(data_dir: Path, keep: int = 14) -> None:
    for old in sorted((data_dir / "backups").glob("*.enc"))[:-keep]:
        old.unlink()
