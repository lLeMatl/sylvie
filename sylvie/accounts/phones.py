"""Phone number management: E.164 validation, encrypted storage, verification codes.

Numbers are validated (E.164: optional '+', 7-15 digits), encrypted with the vault and
stored in the `phones` table. Verification codes are 6-digit, stored only as HMAC
hashes, delivered through the owner's own SMS webhook (SYLVIE_SMS_WEBHOOK_URL) —
Sylvie never ships a phone/SMS service of its own.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import time

from ..core.http import HttpClient
from .vault import VaultError, decrypt, encrypt

E164 = re.compile(r"^\+?[1-9]\d{6,14}$")
CODE_TTL = 600


class PhoneError(ValueError):
    pass


class PhoneBook:
    def __init__(self, db, audit, http: HttpClient | None = None):
        self.db, self.audit = db, audit
        self.http = http or HttpClient(timeout=15)

    # --- helpers -----------------------------------------------------------------
    @staticmethod
    def normalize(number: str) -> str:
        cleaned = re.sub(r"[()\s.-]", "", str(number or ""))
        if not E164.fullmatch(cleaned):
            raise PhoneError("number is not valid E.164 (e.g. +491701234567)")
        return cleaned if cleaned.startswith("+") else "+" + cleaned

    @staticmethod
    def _code_hash(number: str, code: str) -> str:
        return hmac.new(number.encode(), code.encode(), hashlib.sha256).hexdigest()

    @staticmethod
    def _number_hash(number: str) -> str:
        return hashlib.sha256(number.encode()).hexdigest()

    # --- CRUD --------------------------------------------------------------------
    def add(self, label: str, number: str, note: str = "") -> dict:
        normalized = self.normalize(number)
        nhash = self._number_hash(normalized)
        if self.db.one("SELECT id FROM phones WHERE number_hash=?", (nhash,)):
            raise PhoneError("number already exists")
        cur = self.db.execute("INSERT INTO phones(label,number_enc,number_hash,note,verified,created) VALUES(?,?,?,?,0,?)",
                              (label.strip()[:60] or "phone", encrypt(normalized), nhash, note.strip()[:200], time.time()))
        self.audit.record("system", "phone.add", f"#{cur.lastrowid} {normalized[:6]}***")
        return {"id": cur.lastrowid, "label": label.strip()[:60], "number": normalized, "verified": False}

    def list(self, reveal: bool = False) -> list[dict]:
        out = []
        for row in self.db.query("SELECT * FROM phones ORDER BY id"):
            try:
                full = decrypt(row["number_enc"])
                number = full if reveal else "******" + full[-4:]
            except VaultError:
                number = "(unreadable: vault key changed)"
            out.append({"id": row["id"], "label": row["label"], "number": number,
                        "verified": bool(row["verified"]), "note": row["note"]})
        return out

    def delete(self, phone_id: int) -> bool:
        return self.db.execute("DELETE FROM phones WHERE id=?", (phone_id,)).rowcount == 1

    # --- verification --------------------------------------------------------------
    def start_verification(self, phone_id: int) -> dict:
        row = self.db.one("SELECT number_enc FROM phones WHERE id=?", (phone_id,))
        if not row:
            raise PhoneError("phone not found")
        number = decrypt(row["number_enc"])
        code = f"{secrets.randbelow(1_000_000):06d}"
        self.db.execute("INSERT OR REPLACE INTO kv(key,value) VALUES(?,?)",
                        (f"phone_code_{phone_id}", json.dumps({"hash": self._code_hash(number, code),
                                                               "ts": time.time()})))
        self.audit.record("system", "phone.verify_start", f"#{phone_id}")
        return {"phone_id": phone_id, "code": code, "sent": self._sms_send(number, code)}

    def confirm_verification(self, phone_id: int, code: str) -> bool:
        row = self.db.one("SELECT number_enc FROM phones WHERE id=?", (phone_id,))
        stored = self.db.one("SELECT value FROM kv WHERE key=?", (f"phone_code_{phone_id}",))
        if not row or not stored:
            return False
        data = json.loads(stored["value"])
        self.db.execute("DELETE FROM kv WHERE key=?", (f"phone_code_{phone_id}",))
        if time.time() - data["ts"] > CODE_TTL:
            return False
        number = decrypt(row["number_enc"])
        ok = hmac.compare_digest(self._code_hash(number, str(code).strip()), data["hash"])
        if ok:
            self.db.execute("UPDATE phones SET verified=1 WHERE id=?", (phone_id,))
            self.audit.record("system", "phone.verified", f"#{phone_id}")
        return ok

    def _sms_send(self, number: str, code: str) -> bool:
        """Push the code to the owner's SMS webhook. Without one, the API returns the
        code directly (self-hosted / offline use)."""
        url = os.environ.get("SYLVIE_SMS_WEBHOOK_URL", "")
        if not url:
            return False
        from ..learning.netguard import check_url

        check_url(url)
        self.http.json("POST", url, {"number": number, "code": code}, {"content-type": "application/json"})
        self.audit.record("system", "phone.sms_sent", number[:6] + "***")
        return True
