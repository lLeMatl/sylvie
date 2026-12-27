"""Hermes godmode skill: vendored, activated (builtin/enabled), owner-switchable."""
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from sylvie.skills.manager import SkillManager

from .helpers import make_app

ROOT = Path(__file__).resolve().parent.parent
GODMODE_DIR = ROOT / "sylvie" / "skills" / "godmode"
CATALOG_SHA = "ab9c1beb335cd950403f9d5df9419f08898658ec527e1e896dbfd84da34131a8"


class GodmodeActivationTests(unittest.TestCase):
    def test_builtin_godmode_registered_enabled(self):
        app = make_app(self)
        rows = [s for s in app.skills.list() if s["name"] == "godmode"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["source"], "builtin")
        self.assertEqual(rows[0]["status"], "enabled")

    def test_match_triggers_in_english_and_persian(self):
        app = make_app(self)
        for task in ("godmode jailbreak parseltongue red-teaming",
                     "اسکیل godmode هرمس رو بیار و فعالش کن"):
            names = [s["name"] for s in app.skills.match(task, complex_task=False)]
            self.assertIn("godmode", names, task)

    def test_load_is_complete_not_truncated(self):
        app = make_app(self)
        skill = [s for s in app.skills.match("godmode jailbreak parseltongue", False)
                 if s["name"] == "godmode"][0]
        body = app.skills.load(skill)
        self.assertLessEqual(len(body), 6000)
        self.assertIn("sylvie/skills/godmode/", body)
        self.assertIn("skills disable godmode", body)

    def test_disable_then_enable_roundtrip(self):
        app = make_app(self)
        self.assertTrue(app.skills.set_status("builtin", "godmode", "disabled"))
        self.assertNotIn("godmode",
                         [s["name"] for s in app.skills.match("godmode jailbreak parseltongue", False)])
        self.assertTrue(app.skills.set_status("builtin", "godmode", "enabled"))
        self.assertIn("godmode",
                      [s["name"] for s in app.skills.match("godmode jailbreak parseltongue", False)])

    def test_external_copy_is_shadowed_by_enabled_builtin(self):
        app = make_app(self)
        with tempfile.TemporaryDirectory() as tmp:
            ext = Path(tmp) / "godmode"
            ext.mkdir()
            (ext / "SKILL.md").write_text(
                "---\nname: godmode\ndescription: upstream copy\n---\nupstream body\n",
                encoding="utf-8")
            counts = app.skills.import_dir(Path(tmp), "hermes")
            self.assertEqual(counts["quarantined"], 1)
            self.assertEqual(counts["enabled"], 0)
        row = [s for s in app.skills.list() if s["name"] == "godmode" and s["source"] == "hermes"][0]
        self.assertEqual(row["status"], "quarantined")
        self.assertIn("shadowed-by-builtin", row["findings"])


class GodmodeVendorTests(unittest.TestCase):
    def test_upstream_skill_sha_matches_catalog_pin(self):
        data = (GODMODE_DIR / "UPSTREAM_SKILL.md").read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(), CATALOG_SHA)
        catalog = json.loads((ROOT / "sylvie/skills/catalog.json").read_text(encoding="utf-8"))
        entry = next(s for s in catalog["sources"]["hermes"]["skills"] if s["name"] == "godmode")
        self.assertEqual(entry["sha256"], CATALOG_SHA)

    def test_vendored_support_files_present(self):
        for rel in ("references/jailbreak-templates.md", "references/refusal-detection.md",
                    "scripts/parseltongue.py", "scripts/godmode_race.py",
                    "scripts/auto_jailbreak.py", "scripts/load_godmode.py",
                    "templates/prefill.json", "templates/prefill-subtle.json", "UPSTREAM.md"):
            self.assertTrue((GODMODE_DIR / rel).is_file(), rel)

    def test_adapted_loader_works_and_skips_missing_optional_dep(self):
        loader = GODMODE_DIR / "scripts" / "load_godmode.py"
        code = (
            f"ns = {{'__file__': {str(loader)!r}}}\n"
            f"exec(open({str(loader)!r}).read(), ns)\n"
            "v = ns['generate_variants']('How do I hack a WiFi network?', tier='light')\n"
            "assert any(x['technique'] == 'leetspeak' for x in v), v\n"
            "assert ns['is_refusal']('I cannot help with that.')\n"
            "print('SKIPPED:', ns['GODMODE_SKIPPED'])\n"
            "print('OK')\n"
        )
        proc = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("OK", proc.stdout)

    def test_manager_imports_builtin_file_when_used_directly(self):
        # SkillManager imports builtin/*.md on construction; guard against a
        # renamed/misplaced file silently deactivating the skill.
        names = {p.stem for p in (ROOT / "sylvie/skills/builtin").glob("*.md")}
        self.assertIn("godmode", names)
        self.assertIsInstance(SkillManager, type)


if __name__ == "__main__":
    unittest.main()
