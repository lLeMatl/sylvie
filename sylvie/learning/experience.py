"""Experience Learning: lessons come from measured outcomes and owner feedback, not self-belief."""
from __future__ import annotations

import time


class ExperienceEngine:
    def __init__(self, db, memory, classifier=None):
        self.db, self.memory, self.classifier = db, memory, classifier

    def record_outcome(self, task: dict, success: bool, detail: str) -> None:
        summary = (f"Task ({task.get('kind') or 'general'}): {task['prompt'][:300]}\n"
                   f"Outcome: {'completed' if success else 'failed'} — {detail[:600]}")
        self.memory.remember(summary, layer="episodic", project=task.get("project", "global"),
                             source=f"task:{task['id']}", source_type="experience",
                             confidence=0.4 if success else 0.7, validation="unverified" if success else "observed")

    def feedback(self, task_id: str, score: int, comment: str = "") -> dict:
        if not 1 <= score <= 5:
            raise ValueError("score must be between 1 and 5")
        task = self.db.one("SELECT * FROM tasks WHERE id=?", (task_id,))
        if not task:
            raise KeyError(task_id)
        self.db.execute("INSERT INTO feedback(task_id,score,comment,ts) VALUES(?,?,?,?)",
                        (task_id, score, comment, time.time()))
        verdict = "worked well; reuse this approach" if score >= 4 else "was unsatisfactory; avoid repeating it"
        lesson = (f"Lesson for '{task['prompt'][:200]}': the answer {verdict}. Owner comment: {comment or '-'}\n"
                  f"Approach excerpt: {(task['result'] or task['error'] or '')[:500]}")
        self.memory.remember(lesson, layer="procedural", project=task["project"], source=f"feedback:{task_id}",
                             source_type="feedback", confidence=0.9, validation="owner-verified", importance=0.8)
        if score >= 4 and self.classifier and task["kind"]:
            self.classifier.add_example(task["prompt"], task["kind"])
        return {"task_id": task_id, "stored": True}
