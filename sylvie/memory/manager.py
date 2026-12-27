"""Layered memory on SQLite + FTS5, with optional API embeddings (hybrid retrieval).

Layers: working, short_term, long_term, semantic, episodic, procedural, project, personality.
Projects are isolated; only the 'global' project is visible from every project.
"""
from __future__ import annotations

import hashlib
import json
import re
import time

from ..database.db import Database
from ..fastpath import cosine, normalize, py_terms as terms  # re-exported for older callers
from ..security.injection import scan
from ..security.redact import redact

LAYERS = ("working", "short_term", "long_term", "semantic", "episodic", "procedural", "project", "personality")


class MemoryManager:
    def __init__(self, db: Database, router=None):
        self.db, self.router = db, router

    def remember(self, content: str, layer: str = "long_term", project: str = "global", source: str = "user",
                 source_type: str = "text", confidence: float = 0.6, validation: str = "unverified",
                 importance: float = 0.5) -> tuple[int, bool]:
        """Store knowledge. Returns (id, created). Duplicates are detected by content hash."""
        if layer not in LAYERS:
            raise ValueError(f"unknown memory layer {layer}")
        content = redact(content.strip())
        if not content:
            raise ValueError("empty content")
        digest = hashlib.sha256(" ".join(normalize(content).split()).encode()).hexdigest()
        flags = ",".join(scan(content))
        if flags:
            confidence, validation = min(confidence, 0.2), "suspicious"
        with self.db.lock():
            old = self.db.one("SELECT id FROM memory WHERE project=? AND hash=? AND superseded=0", (project, digest))
            if old:
                self.db.execute("UPDATE memory SET reviewed=?, importance=MIN(1, importance+0.05) WHERE id=?",
                                (time.time(), old["id"]))
                return old["id"], False
            prior = self.db.one("SELECT MAX(version) v FROM memory WHERE project=? AND source=?", (project, source))
            now = time.time()
            cur = self.db.execute(
                "INSERT INTO memory(project,layer,content,norm,hash,source,source_type,version,confidence,"
                "validation,importance,created,reviewed,flags) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (project, layer, content, normalize(content), digest, source, source_type,
                 (prior["v"] or 0) + 1, confidence, validation, importance, now, now, flags))
            return cur.lastrowid, True

    def sync_source(self, chunks: list[str], source: str, project: str, **meta) -> dict:
        """Incremental re-learning: only changed chunks are added; vanished chunks are superseded."""
        previous = {r["id"] for r in self.db.query(
            "SELECT id FROM memory WHERE project=? AND source=? AND superseded=0", (project, source))}
        seen, added, fresh = set(), 0, []
        for chunk in chunks:
            if not chunk.strip():
                continue
            mem_id, created = self.remember(chunk, project=project, source=source, **meta)
            seen.add(mem_id)
            if created:
                added += 1
                fresh.append(mem_id)
        for stale in previous - seen:
            self.db.execute("UPDATE memory SET superseded=1 WHERE id=?", (stale,))
        ordered = sorted(seen)
        for a, b in zip(ordered, ordered[1:]):
            self.db.execute("INSERT OR IGNORE INTO memory_links VALUES(?,?,'same_source_next')", (a, b))
        self.index_embeddings(fresh)
        return {"added": added, "unchanged": len(seen) - added, "superseded": len(previous - seen)}

    def index_embeddings(self, ids: list[int]) -> None:
        if not self.router or not ids:
            return
        for start in range(0, len(ids), 32):
            batch = ids[start:start + 32]
            marks = ",".join("?" * len(batch))
            rows = self.db.query(f"SELECT id, content FROM memory WHERE id IN ({marks})", tuple(batch))
            vectors = self.router.embed([r["content"][:6000] for r in rows])
            if vectors is None:
                return
            for row, vec in zip(rows, vectors):
                self.db.execute("UPDATE memory SET embedding=? WHERE id=?", (json.dumps(vec), row["id"]))

    def search(self, query: str, project: str = "global", limit: int = 6, layers: tuple | None = None) -> list[dict]:
        where = "m.superseded=0 AND m.project IN (?, 'global')"
        params: list = [project]
        if layers:
            where += f" AND m.layer IN ({','.join('?' * len(layers))})"
            params += list(layers)
        scores: dict[int, float] = {}
        rows_by_id: dict[int, dict] = {}
        words = list(dict.fromkeys(terms(query)))[:24]
        if words:
            match = " OR ".join(f'"{w}"*' for w in words)
            rows = self.db.query(
                f"SELECT m.* FROM memory_fts f JOIN memory m ON m.id=f.rowid WHERE memory_fts MATCH ? AND {where} "
                "ORDER BY bm25(memory_fts) LIMIT 50", (match, *params))
            for rank, row in enumerate(rows):
                scores[row["id"]] = 1 / (20 + rank)
                rows_by_id[row["id"]] = row
        vector = self.router.embed([query]) if self.router else None
        if vector:  # reciprocal-rank fusion of semantic and lexical results
            rows = self.db.query(f"SELECT m.* FROM memory m WHERE {where} AND embedding IS NOT NULL", tuple(params))
            ranked = sorted(rows, key=lambda r: cosine(vector[0], json.loads(r["embedding"])), reverse=True)[:50]
            for rank, row in enumerate(ranked):
                scores[row["id"]] = scores.get(row["id"], 0) + 1 / (20 + rank)
                rows_by_id[row["id"]] = row
        for mem_id, row in rows_by_id.items():
            scores[mem_id] *= 0.6 + 0.2 * row["importance"] + 0.4 * row["confidence"]
        best = sorted(scores, key=scores.get, reverse=True)[:limit]
        for mem_id in best:
            self.db.execute("UPDATE memory SET hits=hits+1 WHERE id=?", (mem_id,))
        return [{k: v for k, v in {**rows_by_id[i], "score": round(scores[i], 5)}.items()
                 if k not in ("embedding", "norm")} for i in best]

    def forget(self, mem_id: int, project: str | None = None) -> bool:
        sql, params = "DELETE FROM memory WHERE id=?", [mem_id]
        if project:
            sql, params = sql + " AND project=?", [mem_id, project]
        return self.db.execute(sql, tuple(params)).rowcount > 0

    def add_message(self, conversation: str, role: str, content: str) -> None:
        self.db.execute("INSERT INTO messages(conversation,role,content,ts) VALUES(?,?,?,?)",
                        (conversation, role, redact(content), time.time()))

    def history(self, conversation: str, limit: int = 12) -> list[dict]:
        rows = self.db.query("SELECT role, content FROM messages WHERE conversation=? ORDER BY id DESC LIMIT ?",
                             (conversation, limit))
        return rows[::-1]

    def stats(self) -> dict:
        return {r["layer"]: r["n"] for r in
                self.db.query("SELECT layer, COUNT(*) n FROM memory WHERE superseded=0 GROUP BY layer")}
