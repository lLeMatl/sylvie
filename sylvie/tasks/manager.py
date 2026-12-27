"""Persistent task queue: queued → planning → running → completed/failed/cancelled/waiting_for_input."""
from __future__ import annotations

import queue
import secrets
import threading
import time

from ..permissions.engine import ApprovalRequired

ACTIVE = ("queued", "planning", "running", "testing")
FINAL = ("completed", "failed", "cancelled")


class TaskManager:
    def __init__(self, db, handler, experience=None, metrics=None, workers: int = 2):
        self.db, self.handler, self.experience, self.metrics = db, handler, experience, metrics
        self.workers = workers
        self.queue: queue.Queue[str] = queue.Queue()
        self.cancels: dict[str, threading.Event] = {}
        self.listeners: list = []
        self.threads: list[threading.Thread] = []
        self._stop = threading.Event()

    def submit(self, prompt: str, user: str, role: str, project: str = "global") -> str:
        if not prompt.strip():
            raise ValueError("empty task")
        task_id = "t-" + secrets.token_hex(5)
        now = time.time()
        self.db.execute("INSERT INTO tasks(id,project,user,role,prompt,status,created,updated) VALUES(?,?,?,?,?,?,?,?)",
                        (task_id, project, user, role, prompt, "queued", now, now))
        self.queue.put(task_id)
        return task_id

    def get(self, task_id: str) -> dict | None:
        task = self.db.one("SELECT * FROM tasks WHERE id=?", (task_id,))
        if task:
            task["events"] = self.db.query("SELECT ts, message FROM task_events WHERE task_id=? ORDER BY id", (task_id,))
        return task

    def list(self, limit: int = 20, user: str | None = None) -> list[dict]:
        where, params = (" WHERE user=?", (user, limit)) if user else ("", (limit,))
        return self.db.query(f"SELECT id,status,kind,project,substr(prompt,1,120) prompt,created FROM tasks{where} "
                             "ORDER BY created DESC LIMIT ?", params)

    def progress(self, task_id: str, message: str) -> None:
        self.db.execute("INSERT INTO task_events(task_id,ts,message) VALUES(?,?,?)", (task_id, time.time(), message))

    def _set(self, task_id: str, status: str, **fields) -> None:
        sets = ", ".join(f"{k}=?" for k in ("status", "updated", *fields))
        self.db.execute(f"UPDATE tasks SET {sets} WHERE id=?", (status, time.time(), *fields.values(), task_id))

    def cancel(self, task_id: str) -> bool:
        task = self.get(task_id)
        if not task or task["status"] in FINAL:
            return False
        self.cancels.setdefault(task_id, threading.Event()).set()  # kills sandbox process groups
        self._set(task_id, "cancelled")
        return True

    def resume(self, task_id: str) -> bool:
        task = self.get(task_id)
        if not task or task["status"] not in ("waiting_for_input", "failed", "cancelled"):
            return False
        self.cancels.pop(task_id, None)
        self._set(task_id, "queued", error=None, attempts=0)
        self.queue.put(task_id)
        return True

    def recover(self) -> int:
        """After a crash/restart, re-queue interrupted tasks (max 3 attempts, no endless loops)."""
        rows = self.db.query(f"SELECT id, attempts FROM tasks WHERE status IN ({','.join('?' * len(ACTIVE))}) "
                             "ORDER BY created", ACTIVE)
        for row in rows:
            if row["attempts"] >= 3:
                self._set(row["id"], "failed", error="gave up after 3 interrupted attempts")
            else:
                self._set(row["id"], "queued")
                self.queue.put(row["id"])
        return len(rows)

    def run_one(self, task_id: str) -> None:
        with self.db.lock():  # atomic claim: never run a task twice
            claimed = self.db.execute("UPDATE tasks SET status='planning', attempts=attempts+1, updated=? "
                                      "WHERE id=? AND status='queued'", (time.time(), task_id)).rowcount
        if not claimed:
            return
        task = self.get(task_id)
        cancel = self.cancels.setdefault(task_id, threading.Event())
        self._set(task_id, "running")
        try:
            answer, kind = self.handler(task, cancel, lambda m: self.progress(task_id, m))
            if cancel.is_set():
                raise InterruptedError
            self._set(task_id, "completed", result=answer, kind=kind)
        except InterruptedError:
            self._set(task_id, "cancelled")
        except ApprovalRequired as exc:
            self._set(task_id, "waiting_for_input", error=str(exc))
        except Exception as exc:
            self._set(task_id, "failed", error=f"{type(exc).__name__}: {exc}"[:2000])
        final = self.get(task_id)
        self.cancels.pop(task_id, None)
        if self.metrics:
            self.metrics.record(f"task.{final['status']}", 1)
        if self.experience and final["status"] in ("completed", "failed"):
            self.experience.record_outcome(final, final["status"] == "completed", final["result"] or final["error"])
        for listener in self.listeners:
            try:
                listener(final)
            except Exception as exc:
                self.progress(task_id, f"notification failed: {exc}")

    def _worker(self) -> None:
        while not self._stop.is_set():
            try:
                task_id = self.queue.get(timeout=0.5)
            except queue.Empty:
                continue
            try:
                self.run_one(task_id)
            except Exception as exc:  # keep the worker alive; record the fault
                self._set(task_id, "failed", error=f"internal: {exc}")

    def start(self) -> None:
        self.recover()
        self.ensure_workers()

    def ensure_workers(self) -> int:
        """Self-healing: replace dead worker threads."""
        self.threads = [t for t in self.threads if t.is_alive()]
        started = 0
        while len(self.threads) < self.workers and not self._stop.is_set():
            thread = threading.Thread(target=self._worker, daemon=True)
            thread.start()
            self.threads.append(thread)
            started += 1
        return started

    def stop(self) -> None:
        self._stop.set()
        for thread in self.threads:
            thread.join(timeout=3)
