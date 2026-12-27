"""Tamper-evident audit log: HMAC hash chain + append-only triggers."""
from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import time

from ..database.db import Database
from .redact import redact


class AuditLog:
    def __init__(self, db: Database, data_dir):
        self.db = db
        key = os.environ.get("SYLVIE_AUDIT_KEY")
        if not key:
            key_file = data_dir / "audit.key"
            if not key_file.exists():
                fd = os.open(key_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                os.write(fd, secrets.token_hex(32).encode())
                os.close(fd)
            key = key_file.read_text().strip()
        self._key = key.encode()

    def _mac(self, ts: float, actor: str, action: str, detail: str, prev: str) -> str:
        msg = "\x1f".join([repr(ts), actor, action, detail, prev]).encode()
        return hmac.new(self._key, msg, hashlib.sha256).hexdigest()

    def record(self, actor: str, action: str, detail: str = "") -> None:
        detail = redact(detail)[:2000]
        with self.db.lock():
            last = self.db.one("SELECT mac FROM audit ORDER BY id DESC LIMIT 1")
            prev = last["mac"] if last else ""
            ts = time.time()
            self.db.execute("INSERT INTO audit(ts,actor,action,detail,prev,mac) VALUES(?,?,?,?,?,?)",
                            (ts, actor, action, detail, prev, self._mac(ts, actor, action, detail, prev)))

    def verify(self) -> tuple[bool, int]:
        prev, count = "", 0
        for row in self.db.query("SELECT * FROM audit ORDER BY id"):
            expected = self._mac(row["ts"], row["actor"], row["action"], row["detail"], prev)
            if row["prev"] != prev or not hmac.compare_digest(expected, row["mac"]):
                return False, count
            prev, count = row["mac"], count + 1
        return True, count
