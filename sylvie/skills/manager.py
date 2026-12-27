"""Dynamic Skill System: register everything, trust nothing until reviewed, load bodies lazily."""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
from pathlib import Path

from ..memory.manager import terms
from ..security.injection import scan

BUILTIN = Path(__file__).parent / "builtin"
CATALOG = Path(__file__).parent / "catalog.json"
DANGEROUS = {
    "pipe-to-shell": r"(curl|wget)[^\n|]*\|\s*(sudo\s+)?(ba)?sh",
    "recursive-delete": r"rm\s+-[a-z]*r[a-z]*f[a-z]*\s+[/~]",
    "secret-access": r"(\.ssh/id_|\.aws/credentials|/etc/shadow)",
    "privilege": r"\bsudo\s+(chmod|chown|su\b|rm)",
}


def parse_frontmatter(text: str) -> dict:
    match = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, re.S)
    meta, key = {}, None
    for line in (match.group(1).splitlines() if match else []):
        top = re.match(r"^([A-Za-z_-]+):\s*(.*)$", line)
        if top:
            key, value = top.group(1), top.group(2).strip()
            meta[key] = "" if value in (">", "|", ">-", "|-") else value.strip("\"'")
        elif key and line.startswith("  ") and key == "description":
            meta[key] = f"{meta[key]} {line.strip()}".strip()
    return meta


class SkillManager:
    def __init__(self, db, audit, data_dir: Path):
        self.db, self.audit, self.data_dir = db, audit, data_dir
        self.import_dir(BUILTIN, "builtin", trusted=True)

    def import_dir(self, root: Path, source: str, version: str = "", trusted: bool = False) -> dict:
        """Register EVERY SKILL.md (or builtin *.md) under root. Nothing is silently skipped."""
        root = Path(root)
        files = sorted(root.glob("*.md") if source == "builtin" else root.rglob("SKILL.md"))
        counts = {"found": len(files), "enabled": 0, "quarantined": 0}
        for file in files:
            text = file.read_text(encoding="utf-8", errors="replace")
            meta = parse_frontmatter(text)
            name = meta.get("name") or (file.stem if source == "builtin" else file.parent.name)
            findings = scan(text) + [k for k, rx in DANGEROUS.items() if re.search(rx, text)]
            digest = hashlib.sha256(text.encode()).hexdigest()
            old = self.db.one("SELECT status, sha256 FROM skills WHERE source=? AND name=?", (source, name))
            if old and old["sha256"] == digest:
                status = old["status"]
            else:  # new or changed content must be (re-)reviewed
                status = "enabled" if trusted else "quarantined"
            if source != "builtin":
                # An enabled builtin with this name (e.g. the vendored Hermes
                # `godmode`) shadows the external copy so it is never loaded
                # twice — and review() cannot enable it later, because the
                # shadow finding keeps it flagged.
                builtin = self.db.one("SELECT status FROM skills WHERE source='builtin' AND name=?", (name,))
                if builtin and builtin["status"] == "enabled":
                    status = "quarantined"
                    if "shadowed-by-builtin" not in findings:
                        findings.append("shadowed-by-builtin")
            counts[status if status in counts else "quarantined"] += 1
            self.db.execute(
                "INSERT INTO skills(name,source,version,description,path,sha256,status,findings) VALUES(?,?,?,?,?,?,?,?) "
                "ON CONFLICT(source,name) DO UPDATE SET version=excluded.version, description=excluded.description, "
                "path=excluded.path, sha256=excluded.sha256, status=excluded.status, findings=excluded.findings",
                (name, source, version or meta.get("version", ""), meta.get("description", "")[:600],
                 str(file.resolve()), digest, status, ",".join(findings)))
        return counts

    def review(self, source: str) -> dict:
        """Enable quarantined skills with no findings; flagged ones stay quarantined for the owner."""
        enabled = self.db.execute("UPDATE skills SET status='enabled' WHERE source=? AND status='quarantined' "
                                  "AND findings=''", (source,)).rowcount
        flagged = self.db.one("SELECT COUNT(*) n FROM skills WHERE source=? AND status='quarantined'", (source,))["n"]
        self.audit.record("system", "skills.review", f"{source}: enabled={enabled} flagged={flagged}")
        return {"enabled": enabled, "needs_owner_review": flagged}

    def set_status(self, source: str, name: str, status: str) -> bool:
        if status not in ("enabled", "disabled", "quarantined"):
            raise ValueError("bad status")
        return self.db.execute("UPDATE skills SET status=? WHERE source=? AND name=?",
                               (status, source, name)).rowcount == 1

    def list(self, status: str | None = None) -> list[dict]:
        sql = "SELECT name, source, description, status, findings, uses FROM skills"
        return self.db.query(sql + (" WHERE status=?" if status else "") + " ORDER BY source, name",
                             (status,) if status else ())

    def match(self, task: str, complex_task: bool, limit: int = 2) -> list[dict]:
        words = set(terms(task))
        scored = []
        for skill in self.db.query("SELECT * FROM skills WHERE status='enabled'"):
            if skill["source"] == "superpowers" and not complex_task:
                continue
            overlap = len(words & set(terms(f"{skill['name']} {skill['description']}")))
            if overlap >= 2:
                scored.append((overlap, skill["name"], skill))
        return [s for *_, s in sorted(scored, key=lambda t: (-t[0], t[1]))[:limit]]

    def load(self, skill: dict) -> str:
        data = Path(skill["path"]).read_text(encoding="utf-8", errors="replace")
        if hashlib.sha256(data.encode()).hexdigest() != skill["sha256"]:
            self.set_status(skill["source"], skill["name"], "quarantined")
            raise PermissionError(f"skill {skill['name']} changed on disk; quarantined")
        self.db.execute("UPDATE skills SET uses=uses+1 WHERE source=? AND name=?", (skill["source"], skill["name"]))
        return data[:6000]

    def sync_external(self) -> dict:
        """Clone the pinned upstream commits listed in catalog.json and verify completeness."""
        catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
        report = {}
        for source, info in catalog["sources"].items():
            target = self.data_dir / "skills" / source
            if not target.exists():
                subprocess.run(["git", "clone", "--filter=blob:none", "--no-checkout", info["repo"], str(target)],
                               check=True, timeout=600)
            subprocess.run(["git", "-C", str(target), "-c", "core.hooksPath=/dev/null", "checkout", "-q",
                            info["commit"]], check=True, timeout=600)
            counts = self.import_dir(target, source, info["commit"][:12])
            counts["expected"] = len(info["skills"])
            counts["complete"] = counts["found"] == counts["expected"]
            counts.update(self.review(source))
            for state in ("enabled", "quarantined"):
                counts[state] = self.db.one("SELECT COUNT(*) n FROM skills WHERE source=? AND status=?", (source, state))["n"]
            report[source] = counts
        return report
