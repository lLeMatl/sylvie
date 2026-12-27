"""Hermes skill tool mapping and free API Hunter."""
import unittest

from sylvie.skills import adapt
from sylvie.tools.hunter import ApiHunter

from .helpers import make_app


class HermesAdaptTests(unittest.TestCase):
    def test_mapped_tool_translation(self):
        target, args = adapt.map_tool("search_web", {"query": "python 3.12"})
        self.assertEqual(target, "web_fetch")
        self.assertIn("duckduckgo.com", args["url"])
        self.assertIn("python+3.12", args["url"])

        target, args = adapt.map_tool("cat_file", {"path": "main.py"})
        self.assertEqual(target, "read_file")
        self.assertEqual(args, {"path": "main.py"})

        target, args = adapt.map_tool("bash", {"command": "ls -la"})
        self.assertEqual(target, "shell")
        self.assertEqual(args, {"command": "ls -la"})

    def test_unmapped_tool_stays_unchanged(self):
        target, args = adapt.map_tool("custom_tool", {"foo": "bar"})
        self.assertEqual((target, args), ("custom_tool", {"foo": "bar"}))

    def test_rewrite_skill_text(self):
        raw = 'Use the tool:\n```tool\n{"tool": "read_url", "args": {"url": "https://example.com"}}\n```'
        out = adapt.rewrite_skill_text(raw)
        self.assertIn('"tool": "web_fetch"', out)


class HunterTests(unittest.TestCase):
    def test_probe_records_endpoint(self):
        class StubWeb:
            def fetch(self, url):
                return '{"status": "ok"}', "application/json"

        app = make_app(self)
        hunter = ApiHunter(app.db, StubWeb())
        # Use github.com which resolves cleanly within outbound network allowlist
        res = hunter.probe({"service": "demo", "url": "https://api.github.com/zen", "kind": "json"})
        self.assertEqual(res["reachable"], 1)
        self.assertIsNotNone(res["latency_ms"])
        live = hunter.live()
        self.assertEqual(len(live), 1)
        self.assertEqual(live[0]["service"], "demo")


if __name__ == "__main__":
    unittest.main()
