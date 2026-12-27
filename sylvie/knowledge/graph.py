"""Knowledge Graph: entities and relations from memory, with contradiction detection.

Lightweight by design (no NLP model): entities are recognized by patterns that work
across Persian and English, edges link entities that co-occur in one memory, and
contradictions are found between memories that talk about the same subject with
different numbers or opposing negation. Every finding carries its evidence, so the
owner (or the QA agent) can judge it — the engine never silently deletes knowledge.
"""
from __future__ import annotations

import re
import time

from ..database.db import Database
from ..fastpath import terms

URL_RE = re.compile(r"https?://[^\s\"'<>]+")
EMAIL_RE = re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b")
NUM_UNIT_RE = re.compile(r"(?<![\w.])(\d+(?:[.,]\d+)?)\s*(ms|s|sec|seconds|min|minutes|h|hours|d|days|mb|gb|kb|%"
                         r"|دقیقه|ثانیه|ساعت|روز|گیگ|مگ)?(?![\w.])", re.I)
CAP_SEQ_RE = re.compile(r"\b([A-Z][\w'-]+(?:\s+[A-Z][\w'-]+)+)\b")
ORG_RE = re.compile(r"\b([A-Z][\w'-]*(?:\s+[A-Z][\w'-]+){0,3}\s+(?:Inc|LLC|Ltd|GmbH|Corp|Company))\b")
NEGATION = ("not", "no", "never", "cannot", "isn't", "don't", "doesn't", "without",
            "نیست", "نبود", "هرگز", "نه", "بدون", "نمی")
ASSERTION_RE = re.compile(r"(?i)(?:is|are|equals|=|برابر|مساوی|هست)\s*(\d+(?:[.,]\d+)?)")
MAX_ENTITIES_PER_MEMORY = 24


def extract_entities(text: str) -> list[tuple[str, str, str]]:
    """(norm, label, kind) triples; norm is the dedup key within a project."""
    found: list[tuple[str, str, str]] = []
    seen: set[str] = set()

    def add(norm: str, label: str, kind: str) -> None:
        norm = norm.strip().lower()
        if norm and len(norm) > 1 and norm not in seen and len(found) < MAX_ENTITIES_PER_MEMORY:
            seen.add(norm)
            found.append((norm, label.strip(), kind))

    for url in URL_RE.findall(text)[:5]:
        add(url, url, "url")
    for mail in EMAIL_RE.findall(text)[:5]:
        add(mail, mail, "email")
    for org in ORG_RE.findall(text)[:6]:
        add(org, org, "organization")
    for seq in CAP_SEQ_RE.findall(text)[:8]:
        add(seq, seq, "person" if len(seq.split()) <= 3 else "concept")
    for num, unit in NUM_UNIT_RE.findall(text)[:12]:
        add(f"{num}{unit.lower()}", f"{num} {unit}".strip(), "quantity")
    for word in terms(text)[:14]:
        if len(word) >= 4 and not word[0].isdigit():
            add(word, word, "concept")
    return found


def negation_count(text: str) -> int:
    lower = text.lower()
    return sum(lower.count(word) for word in NEGATION)


def numeric_claims(text: str) -> dict[str, float]:
    """subject term -> asserted number, from simple 'subject is N' patterns.

    The subject is the head term right before the assertion ("... timeout is 30"),
    which keeps 'the payments service timeout' and 'the API timeout' comparable.
    """
    claims: dict[str, float] = {}
    for match in re.finditer(r"(?i)([\w\u0600-\u06FF][^\n.]{0,40}?)\s*(?:\bis\b|\bare\b|equals|=|برابر|مساوی|هست)\s*"
                             r"(\d+(?:[.,]\d+)?)", text):
        heads = terms(match.group(1))
        if not heads:
            continue
        subject = heads[-1]
        value = float(match.group(2).replace(",", "."))
        claims.setdefault(subject, value)
    return claims


class KnowledgeGraph:
    def __init__(self, db: Database):
        self.db = db

    # --- construction -----------------------------------------------------------
    def sync_memory(self, mem: dict) -> None:
        """Add one memory row's entities and co-occurrence edges to the graph."""
        project, content, source = mem["project"], mem["content"], mem.get("source", "")
        now = time.time()
        entities = extract_entities(content)
        ids: dict[str, int] = {}
        for norm, label, kind in entities:
            row = self.db.one("SELECT id FROM kg_nodes WHERE project=? AND norm=?", (project, norm))
            if row:
                self.db.execute("UPDATE kg_nodes SET mentions=mentions+1, last_seen=? WHERE id=?",
                                (now, row["id"]))
                ids[norm] = row["id"]
            else:
                ids[norm] = self.db.execute(
                    "INSERT INTO kg_nodes(project,norm,label,kind,mentions,first_seen,last_seen) "
                    "VALUES(?,?,?,?,1,?,?)", (project, norm, label[:200], kind, now, now)).lastrowid
        for i, (norm_a, *_a) in enumerate(entities):
            for norm_b, *_b in entities[i + 1:]:
                a, b = ids[norm_a], ids[norm_b]
                if a == b:
                    continue
                src, dst = sorted((a, b))
                self.db.execute(
                    "INSERT INTO kg_edges(src,dst,relation,project,weight,source,updated) "
                    "VALUES(?,?,?,?,?,?,?) ON CONFLICT(src,dst,relation) DO UPDATE SET "
                    "weight=weight+1, updated=excluded.updated", (src, dst, "co_occurs", project, 1, source[:200], now))

    def sync_all(self, project: str = "global", limit: int = 200) -> int:
        """(Re)build graph data for recent memories that are not yet linked. Idempotent."""
        rows = self.db.query(
            "SELECT m.* FROM memory m WHERE m.superseded=0 AND m.project IN (?, 'global') AND NOT EXISTS "
            "(SELECT 1 FROM kg_edges e WHERE e.source='mem:' || m.id) ORDER BY m.id DESC LIMIT ?",
            (project, limit))
        for row in rows:
            self.sync_memory({**row, "source": f"mem:{row['id']}"})
        return len(rows)

    # --- queries ----------------------------------------------------------------
    def stats(self, project: str = "global") -> dict:
        nodes = self.db.one("SELECT COUNT(*) n, SUM(mentions) m FROM kg_nodes WHERE project IN (?, 'global')",
                            (project,))
        edges = self.db.one("SELECT COUNT(*) n, SUM(weight) w FROM kg_edges WHERE project IN (?, 'global')",
                            (project,))
        open_contra = self.db.one("SELECT COUNT(*) n FROM contradictions WHERE project IN (?, 'global') "
                                  "AND status='open'", (project,))
        by_kind = self.db.query("SELECT kind, COUNT(*) n FROM kg_nodes WHERE project IN (?, 'global') "
                                "GROUP BY kind ORDER BY n DESC", (project,))
        return {"nodes": nodes["n"] or 0, "edges": edges["n"] or 0,
                "mentions": nodes["m"] or 0, "edges_weight": edges["w"] or 0,
                "open_contradictions": open_contra["n"],
                "by_kind": {r["kind"]: r["n"] for r in by_kind}}

    def neighbors(self, label: str, project: str = "global", depth: int = 1) -> dict:
        node = self.db.one("SELECT * FROM kg_nodes WHERE project IN (?, 'global') AND norm=? ORDER BY "
                           "mentions DESC LIMIT 1", (project, label.strip().lower()))
        if not node:
            return {"node": None, "neighbors": []}
        seen, frontier, out = {node["id"]}, [node["id"]], []
        for _ in range(max(1, depth)):
            nxt: list[int] = []
            marks = ",".join("?" * len(frontier))
            rows = self.db.query(
                f"SELECT e.*, n.label, n.kind FROM kg_edges e JOIN kg_nodes n ON n.id=e.dst "
                f"WHERE e.src IN ({marks}) AND e.project IN (?, 'global') "
                "UNION ALL SELECT e.*, n.label, n.kind FROM kg_edges e JOIN kg_nodes n ON n.id=e.src "
                f"WHERE e.dst IN ({marks}) AND e.project IN (?, 'global') ORDER BY weight DESC LIMIT 60",
                (*frontier, project, *frontier, project))
            for row in rows:
                other = row["dst"] if row["src"] in seen else row["src"]
                if other in seen:
                    continue
                seen.add(other)
                out.append({"label": row["label"], "kind": row["kind"], "relation": row["relation"],
                            "weight": row["weight"]})
                nxt.append(other)
            frontier = nxt
        return {"node": {"label": node["label"], "kind": node["kind"], "mentions": node["mentions"]},
                "neighbors": out[:40]}

    def top_entities(self, project: str = "global", limit: int = 15) -> list[dict]:
        return self.db.query("SELECT label, kind, mentions FROM kg_nodes WHERE project IN (?, 'global') "
                             "ORDER BY mentions DESC, last_seen DESC LIMIT ?", (project, limit))

    # --- contradictions ----------------------------------------------------------
    def check_contradictions(self, mem_id: int) -> list[dict]:
        """Compare one new memory against its project's other memories."""
        mem = self.db.one("SELECT * FROM memory WHERE id=?", (mem_id,))
        if not mem:
            return []
        found = []
        my_terms = set(terms(mem["content"]))
        claims = numeric_claims(mem["content"])
        negs = negation_count(mem["content"])
        candidates = self.db.query(
            "SELECT * FROM memory WHERE superseded=0 AND project=? AND id<>? AND layer=? LIMIT 120",
            (mem["project"], mem_id, mem["layer"]))
        for other in candidates:
            overlap = my_terms & set(terms(other["content"]))
            if len(overlap) < 2:
                continue
            their_claims = numeric_claims(other["content"])
            for subject, value in claims.items():
                if subject in their_claims and abs(their_claims[subject] - value) > 1e-9:
                    found.append({"a_mem": mem_id, "b_mem": other["id"], "reason":
                                  f"numeric conflict about '{subject}': {value:g} vs {their_claims[subject]:g} "
                                  f"(shared: {', '.join(sorted(overlap)[:4])})"})
            neg_delta = (negs > 0) != (negation_count(other["content"]) > 0)
            if neg_delta and not claims and not their_claims:
                found.append({"a_mem": mem_id, "b_mem": other["id"], "reason":
                              f"one statement negates the other (shared: {', '.join(sorted(overlap)[:4])})"})
        recorded = []
        for item in found:
            exists = self.db.one("SELECT id FROM contradictions WHERE project=? AND a_mem=? AND b_mem=? AND reason=?",
                                 (mem["project"], item["a_mem"], item["b_mem"], item["reason"]))
            if exists:
                continue
            cid = self.db.execute("INSERT INTO contradictions(project,a_mem,b_mem,reason,created) VALUES(?,?,?,?,?)",
                                  (mem["project"], item["a_mem"], item["b_mem"], item["reason"], time.time())).lastrowid
            recorded.append({"id": cid, **item})
        return recorded

    def open(self, project: str = "global") -> list[dict]:
        return self.db.query("SELECT * FROM contradictions WHERE project IN (?, 'global') AND status='open' "
                             "ORDER BY created DESC LIMIT 50", (project,))

    def resolve(self, contradiction_id: int, status: str, user: str = "owner") -> bool:
        if status not in ("resolved_true", "resolved_false", "merged", "ignored"):
            raise ValueError("bad status")
        cur = self.db.execute("UPDATE contradictions SET status=? WHERE id=?", (status, contradiction_id))
        return cur.rowcount == 1
