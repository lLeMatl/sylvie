"""Permission & Approval Engine. Enforced in code — the model cannot grant itself access."""
from __future__ import annotations

import secrets
import time
from enum import Enum

from ..database.db import Database


class Level(str, Enum):
    READ = "read"
    ANALYZE = "analyze"
    EXECUTE = "execute"
    MODIFY = "modify"
    INSTALL = "install"
    PUBLISH = "publish"
    DELETE = "delete"
    ADMIN = "admin"


ROLE_AUTO = {
    "owner": {Level.READ, Level.ANALYZE, Level.EXECUTE, Level.MODIFY},
    "operator": {Level.READ, Level.ANALYZE, Level.EXECUTE},
    "viewer": {Level.READ},
}
# Levels that always require an explicit owner approval, even when the owner asked.
NEEDS_APPROVAL = {Level.INSTALL, Level.PUBLISH, Level.DELETE, Level.ADMIN}


class PermissionDenied(Exception):
    pass


class ApprovalRequired(Exception):
    def __init__(self, approval_id: str, action: str):
        super().__init__(f"Owner approval required for '{action}' (id: {approval_id})")
        self.approval_id = approval_id


class PermissionEngine:
    def __init__(self, db: Database, audit):
        self.db, self.audit = db, audit

    def decide(self, role: str, level: Level) -> str:
        if role not in ROLE_AUTO:
            return "deny"
        if level in ROLE_AUTO[role]:
            return "allow"
        if level in NEEDS_APPROVAL and role in ("owner", "operator"):
            return "ask"
        return "deny"

    def require(self, user: str, role: str, level: Level, action: str, detail: str = "") -> None:
        decision = self.decide(role, level)
        if decision == "ask" and self._consume(action, detail):
            decision = "allow"
        self.audit.record(user, f"permission.{decision}", f"{level.value}:{action} {detail}")
        if decision == "deny":
            raise PermissionDenied(f"Role '{role}' may not perform {level.value}: {action}")
        if decision == "ask":
            raise ApprovalRequired(self.request(user, action, detail), action)

    def request(self, user: str, action: str, detail: str) -> str:
        existing = self.db.one("SELECT id FROM approvals WHERE action=? AND detail=? AND status='pending'",
                               (action, detail))
        if existing:
            return existing["id"]
        approval_id = secrets.token_hex(4)
        self.db.execute("INSERT INTO approvals VALUES(?,?,?,?,?,?,NULL)",
                        (approval_id, action, detail, user, "pending", time.time()))
        return approval_id

    def decide_request(self, approval_id: str, approve: bool, user: str, role: str) -> bool:
        if role != "owner":
            raise PermissionDenied("Only the owner can decide approvals")
        cur = self.db.execute("UPDATE approvals SET status=?, decided_by=? WHERE id=? AND status='pending'",
                              ("approved" if approve else "denied", user, approval_id))
        self.audit.record(user, "approval.decide", f"{approval_id} approve={approve}")
        return cur.rowcount == 1

    def _consume(self, action: str, detail: str) -> bool:
        """An approval is single-use, bound to the exact action+detail and expires after 1 hour."""
        with self.db.lock():
            row = self.db.one("SELECT id FROM approvals WHERE action=? AND detail=? AND status='approved' AND created>?",
                              (action, detail, time.time() - 3600))
            if row:
                self.db.execute("UPDATE approvals SET status='used' WHERE id=?", (row["id"],))
            return bool(row)

    def pending(self) -> list[dict]:
        return self.db.query("SELECT * FROM approvals WHERE status='pending' ORDER BY created")
