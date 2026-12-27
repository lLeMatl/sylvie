"""Automatic Skill creation: repeated successful task patterns become draft skills.

A draft SKILL.md is generated from the tasks' prompts and results, written under
data_dir/skills/auto/<slug>/SKILL.md and registered with source='auto'. Like every
external skill it lands in quarantine until the owner reviews it — the system never
grants itself trust.
"""
from __future__ import annotations

import re
import secrets
import time
from pathlib import Path

from ..fastpath import terms

MIN_SAMPLES = 3
MIN_SCORE = 3.5


def slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9\u0600-\u06FF]+", "-", "-".join(terms(text)[:4]).lower()).strip("-")
    return (slug or "skill")[:48] + "-" + secrets.token_hex(2)


def _body(kind: str, prompts: list[str], results: list[str]) -> str:
    steps = []
    for prompt, result in zip(prompts, results):
        steps.append(f"- Task «{prompt[:160]}» was solved successfully; approach excerpt:\n"
                     f"  {result[:400].strip()}")
    joined = "\n".join(steps)
    return (f"---\nname: auto-{kind.lower()}\ndescription: Draft skill distilled from {len(prompts)} "
            f"successful '{kind}' tasks. Owner review required before enabling.\nversion: {time.time():.0f}\n"
            f"---\n\n# Reusable approach for {kind} tasks\n\n"
            f"The following past attempts succeeded and their patterns may be reusable:\n\n{joined}\n\n"
            "Generalize carefully: verify against the current request before reusing any step.\n")


class AutoSkillFactory:
    def __init__(self, db, out_dir: Path, importer=None):
        self.db, self.out_dir, self.importer = db, Path(out_dir), importer

    def candidates(self) -> list[dict]:
        """Kinds with enough recent successful, well-rated tasks."""
        return self.db.query(
            "SELECT kind, COUNT(*) n, AVG(f.score) avg_score FROM tasks t "
            "JOIN feedback f ON f.task_id=t.id AND f.score>=3 "
            "WHERE t.status='completed' AND t.kind IS NOT NULL AND t.created>? "
            "GROUP BY t.kind HAVING n>=? AND avg_score>=? ORDER BY n DESC LIMIT 5",
            (time.time() - 30 * 86400, MIN_SAMPLES, MIN_SCORE))

    def create(self, kind: str) -> dict:
        rows = self.db.query(
            "SELECT t.prompt, t.result FROM tasks t JOIN feedback f ON f.task_id=t.id AND f.score>=3 "
            "WHERE t.status='completed' AND t.kind=? AND t.created>? ORDER BY f.score DESC, t.created DESC "
            "LIMIT 5", (kind, time.time() - 30 * 86400))
        if len(rows) < MIN_SAMPLES:
            raise ValueError(f"only {len(rows)} successful samples for '{kind}'; need {MIN_SAMPLES}")
        slug = slugify(kind)
        target = self.out_dir / "auto" / slug / "SKILL.md"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(_body(kind, [r["prompt"] for r in rows], [r["result"] for r in rows]),
                          encoding="utf-8")
        counts = self.importer.import_dir(self.out_dir / "auto", "auto") if self.importer else {}
        return {"skill": slug, "path": str(target), "samples": len(rows), "registered": counts}

    def run(self) -> list[dict]:
        return [self.create(row["kind"]) for row in self.candidates()]
