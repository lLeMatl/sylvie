"""Lightweight metrics and health (no external services)."""
from __future__ import annotations

import os
import shutil
import time


class Metrics:
    def __init__(self, db):
        self.db = db

    def record(self, name: str, value: float, label: str = "") -> None:
        self.db.execute("INSERT INTO metrics VALUES(?,?,?,?)", (time.time(), name, value, label))

    def total(self, name: str, window: float) -> float:
        row = self.db.one("SELECT COALESCE(SUM(value),0) s FROM metrics WHERE name=? AND ts>?",
                          (name, time.time() - window))
        return row["s"]

    def summary(self, window: float = 86400) -> list[dict]:
        return self.db.query("SELECT name, label, COUNT(*) n, ROUND(AVG(value),4) avg, ROUND(SUM(value),4) total "
                             "FROM metrics WHERE ts>? GROUP BY name, label ORDER BY name", (time.time() - window,))

    def prune(self, keep_days: int = 30) -> int:
        return self.db.execute("DELETE FROM metrics WHERE ts<?", (time.time() - keep_days * 86400,)).rowcount


class Health:
    def __init__(self, db, data_dir, router, sandbox):
        self.db, self.data_dir, self.router, self.sandbox = db, data_dir, router, sandbox

    def snapshot(self) -> dict:
        info = {}
        try:
            with open("/proc/meminfo") as fh:
                for line in fh:
                    key, value = line.split(":")
                    info[key] = int(value.split()[0])
            with open("/proc/self/status") as fh:
                rss = next(int(l.split()[1]) for l in fh if l.startswith("VmRSS"))
        except (OSError, StopIteration, ValueError):
            rss = 0
        disk = shutil.disk_usage(self.data_dir)
        return {
            "status": "ok" if self.db.one("SELECT 1 x")["x"] == 1 else "degraded",
            "load": [round(x, 2) for x in os.getloadavg()], "cpus": os.cpu_count(),
            "ram_total_mb": info.get("MemTotal", 0) // 1024, "ram_available_mb": info.get("MemAvailable", 0) // 1024,
            "process_rss_mb": round(rss / 1024, 1), "disk_free_gb": round(disk.free / 1e9, 1),
            "providers": self.router.status(), "sandbox": self.sandbox.mode,
        }

    def problems(self) -> list[str]:
        s, out = self.snapshot(), []
        if s["ram_total_mb"] and s["ram_available_mb"] < 250:
            out.append(f"low memory: {s['ram_available_mb']} MB available")
        if s["disk_free_gb"] < 1:
            out.append(f"low disk: {s['disk_free_gb']} GB free")
        if s["providers"] and not any(p["healthy"] for p in s["providers"]):
            out.append("all model providers are failing")
        return out
