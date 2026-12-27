"""Persistent scheduler. Specs: 'every:300' (seconds, min 60) or 'daily:08:30' (server local time)."""
from __future__ import annotations

import threading
import time


def next_run(spec: str, after: float) -> float:
    kind, _, value = spec.partition(":")
    if kind == "every":
        seconds = int(value)
        if seconds < 60:
            raise ValueError("minimum interval is 60 seconds")
        return after + seconds
    if kind == "daily":
        hour, minute = (int(x) for x in value.split(":"))
        if not (0 <= hour < 24 and 0 <= minute < 60):
            raise ValueError("bad time")
        t = time.localtime(after)
        candidate = time.mktime((t.tm_year, t.tm_mon, t.tm_mday, hour, minute, 0, 0, 0, -1))
        return candidate if candidate > after else candidate + 86400
    raise ValueError("spec must be every:<seconds> or daily:HH:MM")


class Scheduler:
    def __init__(self, db, actions: dict, notify=lambda m: None):
        self.db, self.actions, self.notify = db, actions, notify
        self._stop = threading.Event()

    def add(self, name: str, spec: str, action: str, arg: str = "") -> int:
        if action not in self.actions:
            raise ValueError(f"actions: {', '.join(self.actions)}")
        cur = self.db.execute("INSERT INTO schedules(name,spec,action,arg,next_run) VALUES(?,?,?,?,?)",
                              (name, spec, action, arg, next_run(spec, time.time())))
        return cur.lastrowid

    def list(self) -> list[dict]:
        return self.db.query("SELECT * FROM schedules ORDER BY id")

    def remove(self, schedule_id: int) -> bool:
        return self.db.execute("DELETE FROM schedules WHERE id=?", (schedule_id,)).rowcount == 1

    def tick(self, now: float | None = None) -> int:
        now = now or time.time()
        due = self.db.query("SELECT * FROM schedules WHERE enabled=1 AND next_run<=?", (now,))
        for job in due:  # reschedule first so a crash cannot cause a tight loop
            self.db.execute("UPDATE schedules SET next_run=? WHERE id=?", (next_run(job["spec"], now), job["id"]))
            try:
                self.actions[job["action"]](job["arg"])
                self.db.execute("UPDATE schedules SET failures=0, last_error=NULL WHERE id=?", (job["id"],))
            except Exception as exc:
                failures = job["failures"] + 1
                self.db.execute("UPDATE schedules SET failures=?, last_error=?, enabled=? WHERE id=?",
                                (failures, str(exc)[:500], 0 if failures >= 5 else 1, job["id"]))
                self.notify(f"⚠️ schedule '{job['name']}' failed ({failures}/5): {exc}")
        return len(due)

    def start(self) -> None:
        def loop():
            while not self._stop.wait(10):
                self.tick()
        threading.Thread(target=loop, daemon=True).start()

    def stop(self) -> None:
        self._stop.set()
