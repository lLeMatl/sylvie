"""Project Manager: goals, repository, decisions and isolated knowledge per project."""
from __future__ import annotations

import json
import re
import time


class ProjectManager:
    def __init__(self, db):
        self.db = db

    def create(self, name: str, goal: str = "", repo: str = "") -> dict:
        if not re.fullmatch(r"[\w-]{1,48}", name):
            raise ValueError("project name: letters, digits, - and _ only")
        self.db.execute("INSERT OR IGNORE INTO projects(name,goal,repo,status,created) VALUES(?,?,?,?,?)",
                        (name, goal, repo, "active", time.time()))
        return self.get(name)

    def get(self, name: str) -> dict | None:
        row = self.db.one("SELECT * FROM projects WHERE name=?", (name,))
        if row:
            row["notes"] = json.loads(row["notes"])
            row["tasks"] = self.db.query("SELECT id,status FROM tasks WHERE project=? ORDER BY created DESC LIMIT 10", (name,))
        return row

    def note(self, name: str, kind: str, text: str) -> None:
        project = self.get(name)
        if not project:
            raise KeyError(name)
        notes = project["notes"] + [{"ts": time.time(), "kind": kind, "text": text}]
        self.db.execute("UPDATE projects SET notes=? WHERE name=?", (json.dumps(notes, ensure_ascii=False), name))

    def list(self) -> list[dict]:
        return self.db.query("SELECT name, goal, repo, status FROM projects ORDER BY name")
