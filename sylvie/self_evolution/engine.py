"""Self-Evolution: measure → detect → propose → sandbox test → compare → policy gate → deploy → rollback.

Hard rules enforced in code:
* a proposal can never modify tests, benchmarks or the evolution engine itself (rejected);
* changes to security, permissions, auth, config, database or execution need owner approval;
* only skill/persona text may auto-deploy; everything else needs approval;
* every deploy keeps a backup and is rolled back automatically if post-deploy tests fail.
"""
from __future__ import annotations

import json
import re
import secrets
import shutil
import sys
import tempfile
import time
from pathlib import Path

from ..evaluation.benchmarks import compare
from ..permissions.engine import Level

PROJECT_ROOT = Path(__file__).resolve().parents[2]
FORBIDDEN = ("tests/", "sylvie/evaluation/", "sylvie/self_evolution/", ".github/")
SENSITIVE = ("sylvie/security/", "sylvie/permissions/", "sylvie/api/", "sylvie/config/settings.py",
             "sylvie/database/", "sylvie/execution/", "sylvie/telegram/", "sylvie/core/", "gateway/", "deploy/")
LOW_RISK = ("sylvie/skills/builtin/", "docs/")


class ProposalRejected(ValueError):
    pass


def classify(paths: list[str]) -> str:
    for p in paths:
        parts = Path(p).parts
        if not p or p.startswith("/") or ".." in parts or "\\" in p:
            raise ProposalRejected(f"unsafe path: {p!r}")
        if p.startswith(FORBIDDEN):
            raise ProposalRejected(f"proposals may never change {p}")
    if any(p.startswith(SENSITIVE) for p in paths):
        return "sensitive"
    return "low" if all(p.startswith(LOW_RISK) and p.endswith(".md") for p in paths) else "normal"


class EvolutionEngine:
    def __init__(self, app, root: Path = PROJECT_ROOT):
        self.app, self.root = app, Path(root)

    def detect_weaknesses(self) -> list[dict]:
        db, out = self.app.db, []
        failed = db.query("SELECT error, COUNT(*) n FROM tasks WHERE status='failed' GROUP BY substr(error,1,40) "
                          "HAVING n>=2 ORDER BY n DESC LIMIT 3")
        out += [{"title": f"recurring task failure ×{r['n']}: {r['error'][:120]}"} for r in failed]
        low = db.one("SELECT COUNT(*) n FROM feedback WHERE score<=2 AND ts>?", (time.time() - 7 * 86400,))["n"]
        if low:
            out.append({"title": f"{low} low-rated answers in the last week"})
        for row in self.app.metrics.summary():
            if row["name"] == "tool.latency" and row["avg"] > 10:
                out.append({"title": f"slow tool {row['label']}: {row['avg']}s average"})
            if row["name"] == "llm.failure" and row["n"] >= 10:
                out.append({"title": f"unreliable provider {row['label']}: {row['n']} failures"})
        return out

    def propose_with_model(self, weakness: str, files: list[str]) -> str:
        sources = "\n\n".join(f"=== {f}\n{(self.root / f).read_text(encoding='utf-8')}" for f in files)
        classify(files)
        reply = self.app.router.chat([
            {"role": "system", "content": "Improve the code. Reply ONLY with JSON {\"title\": str, \"changes\": "
             "{\"relative/path\": \"full new file content\"}}. Do not touch tests."},
            {"role": "user", "content": f"Weakness: {weakness}\n\n{sources}"}], "coding", 8000).text
        data = json.loads(re.search(r"\{.*\}", reply, re.S).group(0))
        return self.submit(data["title"], data["changes"])

    def submit(self, title: str, changes: dict[str, str]) -> str:
        if not changes:
            raise ProposalRejected("empty proposal")
        classify(list(changes))
        proposal_id = "p-" + secrets.token_hex(4)
        self.app.db.execute("INSERT INTO proposals(id,title,changes,status,created) VALUES(?,?,?,?,?)",
                            (proposal_id, title, json.dumps(changes), "proposed", time.time()))
        return proposal_id

    def _get(self, proposal_id: str) -> dict:
        row = self.app.db.one("SELECT * FROM proposals WHERE id=?", (proposal_id,))
        if not row:
            raise KeyError(proposal_id)
        row["changes"], row["report"] = json.loads(row["changes"]), json.loads(row["report"])
        return row

    def _check(self, tree: Path) -> dict:
        """Run unit tests and benchmarks of a source tree inside the sandbox."""
        python = "python3" if self.app.sandbox.bwrap else sys.executable
        tests = self.app.sandbox.run([python, "-m", "unittest", "discover", "-s", "tests", "-t", ".", "-q"], tree, 240, 1024)
        bench = self.app.sandbox.run([python, "-m", "sylvie.evaluation.benchmarks"], tree, 120, 1024)
        scores = json.loads(bench.stdout) if bench.code == 0 else {}
        return {"tests_passed": tests.code == 0, "test_output": tests.stderr[-1500:], "scores": scores,
                "isolation": tests.isolation}

    def evaluate(self, proposal_id: str) -> dict:
        proposal = self._get(proposal_id)
        risk = classify(list(proposal["changes"]))
        ignore = shutil.ignore_patterns("data", ".git", "__pycache__", "node_modules", ".env")
        with tempfile.TemporaryDirectory() as tmp:
            base, candidate = Path(tmp) / "base", Path(tmp) / "candidate"
            shutil.copytree(self.root, base, ignore=ignore)
            shutil.copytree(base, candidate)
            for rel, content in proposal["changes"].items():
                target = candidate / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content, encoding="utf-8")
            baseline, result = self._check(base), self._check(candidate)
        regressions = compare(baseline["scores"], result["scores"]) if result["scores"] else ["benchmarks crashed"]
        passed = result["tests_passed"] and not regressions
        report = {"risk": risk, "baseline": baseline["scores"], "candidate": result["scores"],
                  "tests_passed": result["tests_passed"], "regressions": regressions,
                  "isolation": result["isolation"], "test_output": result["test_output"]}
        self.app.db.execute("UPDATE proposals SET status=?, report=? WHERE id=?",
                            ("validated" if passed else "rejected", json.dumps(report), proposal_id))
        return report

    def deploy(self, proposal_id: str, user: str = "system", role: str = "operator") -> str:
        proposal = self._get(proposal_id)
        if proposal["status"] != "validated":
            raise ProposalRejected("only validated proposals can be deployed")
        if classify(list(proposal["changes"])) != "low":
            self.app.permissions.require(user, role, Level.ADMIN, "evolution.deploy",
                                         f"{proposal_id}: {proposal['title']} {sorted(proposal['changes'])}")
        release = "r-" + secrets.token_hex(4)
        backup_dir = self.app.settings.data_dir / "releases" / release
        backup_dir.mkdir(parents=True)
        created = []
        for rel, content in proposal["changes"].items():
            target = self.root / rel
            if target.exists():
                (backup_dir / rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(target, backup_dir / rel)
            else:
                created.append(rel)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8")
        (backup_dir / "created.json").write_text(json.dumps(created))
        self.app.db.execute("INSERT INTO releases VALUES(?,?,?,?,?)",
                            (release, proposal_id, str(backup_dir), "active", time.time()))
        self.app.audit.record(user, "evolution.deploy", f"{release} from {proposal_id}")
        if not self._check(self.root)["tests_passed"]:
            self.rollback(release)
            raise ProposalRejected("post-deploy tests failed; rolled back automatically")
        self.app.db.execute("UPDATE proposals SET status='deployed' WHERE id=?", (proposal_id,))
        return release

    def rollback(self, release: str) -> None:
        row = self.app.db.one("SELECT * FROM releases WHERE id=? AND status='active'", (release,))
        if not row:
            raise KeyError(release)
        backup_dir = Path(row["backup_dir"])
        for rel in json.loads((backup_dir / "created.json").read_text()):
            (self.root / rel).unlink(missing_ok=True)
        for file in backup_dir.rglob("*"):
            if file.is_file() and file.name != "created.json":
                shutil.copy2(file, self.root / file.relative_to(backup_dir))
        self.app.db.execute("UPDATE releases SET status='rolled_back' WHERE id=?", (release,))
        self.app.audit.record("system", "evolution.rollback", release)
