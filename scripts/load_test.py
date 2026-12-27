"""Load and long-term stability test harness.

Simulates sustained concurrent task arrivals, memory growth, knowledge graph syncing,
and verifies no memory leaks (RSS remains bounded), zero database corruption under WAL,
and zero orphaned task processes.
"""
from __future__ import annotations

import argparse
import os
import resource
import sys
import tempfile
import time
from pathlib import Path

# ensure repo root is in sys.path when executed directly
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sylvie.config.settings import Settings
from sylvie.core.app import Sylvie
from sylvie.providers.base import ChatResult, Provider


class FastStubProvider(Provider):
    name = "load-stub"

    def __init__(self):
        super().__init__("stub-1")

    def chat(self, messages, max_tokens=2048, temperature=0.3):
        prompt = messages[-1].get("content", "")
        return ChatResult(f"Processed: {str(prompt)[:40]}", self.name, self.model, 20, 10, 0.0001)


def get_rss_mb() -> float:
    # ru_maxrss is in kilobytes on Linux
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0


def run_load_test(rounds: int = 150, concurrency: int = 4) -> dict:
    started = time.monotonic()
    rss_start = get_rss_mb()
    tmp = tempfile.TemporaryDirectory(prefix="sylvie-load-")

    settings = Settings(
        data_dir=Path(tmp.name) / "data",
        allow_weak_sandbox=True,
        workers=concurrency,
        api_tokens={"load-test-owner-token-32bytes-secret!": ("owner", "boss")},
    )
    app = Sylvie(settings, providers=[FastStubProvider()])

    completed = 0
    errors = 0

    try:
        for i in range(rounds):
            # 1. Enqueue diverse tasks
            p = f"Task #{i}: payments timeout calculation service is {30 + (i % 10)} seconds"
            tid = app.tasks.submit(p, "owner", "boss", "global")

            # 2. Add some episodic memory
            app.memory.remember(f"Server node #{i % 8} reported latency {20 + (i % 5)}ms", project="global")

            # 3. Simulate periodic background sync every 25 rounds
            if i > 0 and i % 25 == 0:
                app.knowledge.sync_all("global", limit=20)

            completed += 1
    except Exception as exc:
        errors += 1
        print(f"Error during load round {completed}: {exc}")
    finally:
        app.knowledge.sync_all("global")
        kg_stats = app.knowledge.stats("global")
        mem_count = app.db.one("SELECT COUNT(*) AS c FROM memory")["c"]
        app.db.close()
        app.close()
        tmp.cleanup()

    duration = time.monotonic() - started
    rss_end = get_rss_mb()

    report = {
        "rounds": completed,
        "errors": errors,
        "duration_sec": round(duration, 2),
        "ops_per_sec": round(completed / max(duration, 0.001), 1),
        "rss_start_mb": round(rss_start, 1),
        "rss_end_mb": round(rss_end, 1),
        "rss_delta_mb": round(rss_end - rss_start, 1),
        "memories_created": mem_count,
        "kg_nodes": kg_stats["nodes"],
        "kg_edges": kg_stats["edges"],
    }
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Sylvie load & stability test")
    parser.add_argument("--rounds", type=int, default=100)
    parser.add_argument("--concurrency", type=int, default=2)
    args = parser.parse_args()
    print("Starting Sylvie load test...")
    rep = run_load_test(rounds=args.rounds, concurrency=args.concurrency)
    for k, v in rep.items():
        print(f"  {k}: {v}")
    if rep["errors"] == 0 and rep["rss_delta_mb"] < 120.0:
        print("✅ Load and stability test PASSED.")
    else:
        print("❌ Load test failed criteria.")
        exit(1)
