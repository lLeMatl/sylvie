"""Knowledge graph, contradiction mining, and automatic skill creation."""
from pathlib import Path
import unittest

from sylvie.knowledge.graph import KnowledgeGraph, numeric_claims
from sylvie.skills.autogen import AutoSkillFactory

from .helpers import make_app


class KnowledgeGraphTests(unittest.TestCase):
    def setUp(self):
        self.app = make_app(self)
        self.kg = self.app.knowledge

    def test_sync_extracts_nodes_and_co_occurrences(self):
        self.app.memory.remember("PostgreSQL and Redis are used for payments caching", project="p1")
        synced = self.kg.sync_all("p1")
        self.assertEqual(synced, 1)
        stats = self.kg.stats("p1")
        self.assertGreaterEqual(stats["nodes"], 3)
        self.assertGreater(stats["edges"], 0)
        neighbors = self.kg.neighbors("payments", "p1")
        self.assertIsNotNone(neighbors["node"])
        labels = [n["label"] for n in neighbors["neighbors"]]
        self.assertTrue(any(l in labels for l in ("postgresql", "redis", "caching")))

    def test_contradiction_detection_numeric(self):
        self.app.memory.remember("The payments service timeout is 30 seconds")
        mid2, _ = self.app.memory.remember("The payments service timeout is 45 seconds today")
        found = self.kg.check_contradictions(mid2)
        self.assertEqual(len(found), 1)
        self.assertIn("timeout", found[0]["reason"])
        self.assertEqual(len(self.kg.open()), 1)
        # resolving closes it
        self.kg.resolve(found[0]["id"], "resolved_true", "owner")
        self.assertEqual(len(self.kg.open()), 0)

    def test_contradiction_detection_negation(self):
        self.app.memory.remember("PostgreSQL supports horizontal scaling out of the box")
        mid2, _ = self.app.memory.remember("PostgreSQL does not support horizontal scaling out of the box")
        found = self.kg.check_contradictions(mid2)
        self.assertEqual(len(found), 1)
        self.assertIn("negate", found[0]["reason"])

    def test_numeric_claims_parser(self):
        self.assertEqual(numeric_claims("The timeout is 45.5 seconds"), {"timeout": 45.5})
        self.assertEqual(numeric_claims("قیمت برابر 1200 تومان هست"), {"قیمت": 1200.0})


class AutoSkillTests(unittest.TestCase):
    def test_auto_skill_distillation(self):
        import time
        app = make_app(self)
        now = time.time()
        # create 3 rated successful tasks (task_id must be string matching tasks.id)
        for i in range(3):
            tid = f"task-auto-{i}"
            app.db.execute(
                "INSERT INTO tasks(id,prompt,kind,status,result,user,role,project,created,updated) "
                "VALUES(?,?,'summarize','completed',?,'owner','boss','global',?,?)",
                (tid, f"summarize report {i}", f"summary of report {i} with key takeaways", now, now + 1))
            app.db.execute("INSERT INTO feedback(task_id,score,comment,ts) VALUES(?, 5, 'good', ?)",
                           (tid, now + 2))
        factory = AutoSkillFactory(app.db, app.settings.data_dir / "skills", app.skills)
        candidates = factory.candidates()
        self.assertEqual(len(candidates), 1)
        self.assertEqual(candidates[0]["kind"], "summarize")
        created = factory.create("summarize")
        self.assertTrue(Path(created["path"]).is_file())
        body = Path(created["path"]).read_text(encoding="utf-8")
        self.assertIn("summarize", body)
        self.assertIn("Owner review required", body)


if __name__ == "__main__":
    unittest.main()
