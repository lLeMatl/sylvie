import os
import shutil
import unittest

from sylvie.intelligence.news import NewsMonitor, parse_feed
from sylvie.permissions.engine import ApprovalRequired
from sylvie.self_evolution.engine import PROJECT_ROOT, EvolutionEngine, ProposalRejected
from sylvie.storage import backup

from .helpers import make_app

# A tiny target tree, so the evolution engine can be tested without running itself recursively.
CALC = "def add(a, b):\n    return a - b\n"
FIXED = "def add(a, b):\n    return a + b\n"
TEST = "import unittest\nfrom sylvie.calc import add\n\nclass T(unittest.TestCase):\n    def test(self):\n        self.assertEqual(add(2, 2), 4)\n"


class EvolutionTests(unittest.TestCase):
    def setUp(self):
        self.app = make_app(self)
        root = self.app.settings.data_dir / "tree"
        (root / "sylvie/evaluation").mkdir(parents=True)
        (root / "tests").mkdir()
        (root / "sylvie/__init__.py").write_text("")
        (root / "sylvie/evaluation/__init__.py").write_text("")
        (root / "sylvie/evaluation/benchmarks.py").write_text('print(\'{"score": 1.0}\')\n')
        (root / "sylvie/calc.py").write_text(CALC)
        (root / "tests/__init__.py").write_text("")
        (root / "tests/test_calc.py").write_text(TEST)
        self.root, self.engine = root, EvolutionEngine(self.app, root)

    def test_cannot_touch_tests_or_escape(self):
        for path in ("tests/test_calc.py", "sylvie/self_evolution/engine.py", "../x", "/etc/passwd"):
            with self.assertRaises(ProposalRejected, msg=path):
                self.engine.submit("x", {path: ""})

    def test_validate_approve_deploy_rollback(self):
        """Phase 6 acceptance: fix a weakness in sandbox, compare, deploy by policy, roll back."""
        pid = self.engine.submit("fix add", {"sylvie/calc.py": FIXED})
        report = self.engine.evaluate(pid)
        self.assertTrue(report["tests_passed"], report["test_output"])
        with self.assertRaises(ApprovalRequired) as ctx:
            self.engine.deploy(pid, "boss", "owner")
        self.assertEqual((self.root / "sylvie/calc.py").read_text(), CALC)
        self.app.permissions.decide_request(ctx.exception.approval_id, True, "boss", "owner")
        release = self.engine.deploy(pid, "boss", "owner")
        self.assertEqual((self.root / "sylvie/calc.py").read_text(), FIXED)
        self.engine.rollback(release)
        self.assertEqual((self.root / "sylvie/calc.py").read_text(), CALC)

    def test_broken_change_is_rejected(self):
        pid = self.engine.submit("break", {"sylvie/calc.py": "def add(a, b):\n    return 0\n"})
        self.assertFalse(self.engine.evaluate(pid)["tests_passed"])
        with self.assertRaises(ProposalRejected):
            self.engine.deploy(pid)

    def test_project_root_points_at_repository(self):
        self.assertTrue((PROJECT_ROOT / "sylvie" / "__init__.py").exists())


class OpsTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("openssl"), "openssl missing")
    def test_encrypted_backup_and_restore(self):
        app = make_app(self)
        os.environ["SYLVIE_BACKUP_PASSPHRASE"] = "correct horse battery staple"
        self.addCleanup(os.environ.pop, "SYLVIE_BACKUP_PASSPHRASE")
        app.memory.remember("backup me please")
        archive = backup.create(app.db, app.settings.data_dir)
        self.assertNotIn(b"SQLite format", archive.read_bytes())
        out = backup.restore(archive, app.settings.data_dir / "restored")
        self.assertTrue((out / "sylvie.db").stat().st_size > 0)

    def test_news_dedup_and_corroboration(self):
        app = make_app(self)
        feed = "<rss><channel><item><title>Central bank raises interest rate</title><link>x</link></item></channel></rss>"
        self.assertEqual(parse_feed(feed)[0]["link"], "x")

        class Web:
            def fetch(self, url):
                return feed, "application/rss+xml"

        monitor = NewsMonitor(app.db, Web(), ["https://a.example/f", "https://b.example/f"])
        self.assertEqual(len(monitor.poll()), 1)
        self.assertIn("چند منبع", monitor.digest())
        self.assertEqual(monitor.poll(), [])
