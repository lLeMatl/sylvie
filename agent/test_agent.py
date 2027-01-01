#!/usr/bin/env python3
"""Stdlib unit tests for sylvie_agent.py — no network, temp workspace.

Run: python3 agent/test_agent.py
"""

import importlib.util
import os
import sys
import tempfile
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="sylvie-agent-test-"))
os.environ["SYLVIE_AGENT_WORKSPACE"] = str(TMP)
os.environ["SYLVIE_WORKER_URL"] = "https://worker.example.invalid"
os.environ["SYLVIE_AGENT_TOKEN"] = "test-token-not-real"

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("sylvie_agent", HERE / "sylvie_agent.py")
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)

failures = []


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + ((" — " + detail) if detail and not ok else ""))
    if not ok:
        failures.append(name)


# Workspace sanity
check("workspace is tmp", agent.WORKSPACE == TMP.resolve())
(TMP / "hello.txt").write_text("salam donya\nline2", encoding="utf-8")
(TMP / "sub").mkdir(exist_ok=True)
(TMP / "sub" / "note.md").write_text("# note", encoding="utf-8")
(TMP / "blob.bin").write_bytes(b"\x89PNG\r\n\x1a\n\x00\xff")

# Path guard
try:
    agent.resolve_in_workspace("../outside.txt")
    check("traversal refused", False)
except ValueError:
    check("traversal refused", True)
try:
    agent.resolve_in_workspace("/etc/passwd")
    check("absolute escape refused", False)
except ValueError:
    check("absolute escape refused", True)
check("dot resolves to workspace", agent.resolve_in_workspace(".") == agent.WORKSPACE)

# ls
res = agent.execute_job({"kind": "ls", "path": "."})
check("ls ok", res["ok"] and "hello.txt" in res["output"] and "sub/" in res["output"], str(res))
res = agent.execute_job({"kind": "ls", "path": "../.."})
check("ls traversal refused", not res["ok"] and "escapes workspace" in (res["error"] or ""), str(res))

# read
res = agent.execute_job({"kind": "read", "path": "hello.txt"})
check("read text", res["ok"] and res["output"].startswith("salam donya"), str(res))
res = agent.execute_job({"kind": "read", "path": "blob.bin"})
check("read binary refused", not res["ok"] and "binary" in (res["error"] or ""), str(res))
res = agent.execute_job({"kind": "read", "path": "missing.txt"})
check("read missing refused", not res["ok"], str(res))

# big file truncation flag
(TMP / "big.txt").write_text("x" * 30000, encoding="utf-8")
res = agent.execute_job({"kind": "read", "path": "big.txt"})
check("read capped + truncated flag", res["ok"] and len(res["output"]) <= 8000 and res["truncated"], str(len(res.get("output", ""))))

# read base64 (Cycle 21 /vpssend relay)
import base64 as _b64
_orig_blob = (TMP / "blob.bin").read_bytes()
res = agent.execute_job({"kind": "read", "path": "blob.bin", "encoding": "base64"})
check("read b64 roundtrip", res["ok"] and _b64.b64decode(res.get("content_b64", "")) == _orig_blob and res.get("file_name") == "blob.bin", str(res)[:200])
res = agent.execute_job({"kind": "read", "path": "../blob.bin", "encoding": "base64"})
check("read b64 traversal refused", not res["ok"] and "escapes workspace" in (res["error"] or ""), str(res))
_old_cap = agent.B64_CAP
agent.B64_CAP = 4
try:
    res = agent.execute_job({"kind": "read", "path": "hello.txt", "encoding": "base64"})
    check("read b64 cap truncates", res["ok"] and res["truncated"] and len(_b64.b64decode(res.get("content_b64", ""))) == 4, str(res)[:200])
finally:
    agent.B64_CAP = _old_cap

# shot job (Cycle 22): URL validation + environment-tolerant browser path
res = agent.execute_job({"kind": "shot", "url": "javascript:alert(1)"})
check("shot rejects non-http url", not res["ok"] and "http" in (res["error"] or ""), str(res))
res = agent.execute_job({"kind": "shot", "url": "-oProxyCommand=touch hacked https://example.com"})
check("shot rejects flag-like url", not res["ok"], str(res))
res = agent.execute_job({"kind": "shot", "url": "https://example.com"})
_shot_ok = res["ok"] and _b64.b64decode(res.get("content_b64", "")).startswith(b"\x89PNG")
_shot_nobrowser = (not res["ok"]) and "browser" in (res["error"] or "")
check("shot works or explains missing browser", _shot_ok or _shot_nobrowser, str(res)[:200])

res = agent.execute_job({"kind": "shot", "url": "https://example.com", "waitSec": "abc"})
check("shot invalid waitSec handled", not res["ok"] and "invalid literal" in (res["error"] or ""), str(res))

# shot argv variants (Cycle 26): --headless=new first, legacy fallback,
# realistic UA, 12s default virtual-time budget.
_shot_calls = []
_shot_envs = []
_real_run = agent.subprocess.run
_real_find = agent.find_browser


def _fake_run(argv, cwd=None, capture_output=True, text=True, timeout=None, env=None):
    _shot_calls.append(list(argv))
    _shot_envs.append(dict(env or {}))
    if len(_shot_calls) == 1:
        return agent.subprocess.CompletedProcess(argv, 1, "", "unknown flag")
    _out = [a for a in argv if a.startswith("--screenshot=")][0].split("=", 1)[1]
    Path(_out).write_bytes(b"\x89PNG\r\n\x1a\nfake")
    return agent.subprocess.CompletedProcess(argv, 0, "", "")


try:
    agent.find_browser = lambda: "/usr/bin/chromium"
    agent.subprocess.run = _fake_run
    res = agent.execute_job({"kind": "shot", "url": "https://example.com"})
    _joined = " ".join(" ".join(c) for c in _shot_calls)
    check("shot env carries XDG_RUNTIME_DIR (Cycle 79)",
          bool(_shot_envs) and bool(_shot_envs[0].get("XDG_RUNTIME_DIR"))
          and os.path.isdir(_shot_envs[0]["XDG_RUNTIME_DIR"]),
          str(_shot_envs[0] if _shot_envs else {})[:160])
    check("shot tries headless=new then legacy",
          res["ok"] and len(_shot_calls) == 2
          and "--headless=new" in _shot_calls[0]
          and "--headless" in _shot_calls[1] and "--headless=new" not in _shot_calls[1]
          and "--virtual-time-budget=12000" in _joined
          and "--user-agent=" in _joined,
          str(res)[:120] + " calls=%d" % len(_shot_calls))
finally:
    agent.subprocess.run = _real_run
    agent.find_browser = _real_find

# grep + read window + browse (Cycle 27)
_gdir = TMP / "sylvie-src" / "worker"
_gdir.mkdir(parents=True, exist_ok=True)
(_gdir / "probe.js").write_text(
    "line one\nconst handleShot = () => 1;\nline three handleShot again\nline four\nline five\n",
    encoding="utf-8")
res = agent.execute_job({"kind": "grep", "pattern": "handleShot", "path": "sylvie-src"})
check("grep finds literal matches",
      res["ok"] and "probe.js:2:" in res["output"] and "probe.js:3:" in res["output"],
      str(res)[:200])
res = agent.execute_job({"kind": "grep", "pattern": "no-such-needle", "path": "sylvie-src/worker/probe.js"})
check("grep no matches honest", res["ok"] and "(no matches)" in res["output"], str(res)[:160])
res = agent.execute_job({"kind": "grep", "pattern": "x", "path": "../escape"})
check("grep path escape blocked", not res["ok"], str(res)[:160])
res = agent.execute_job({"kind": "read", "path": "sylvie-src/worker/probe.js", "startLine": 1, "lineCount": 2})
check("read line window paginates",
      res["ok"] and "line three" in res["output"] and "line five" not in res["output"]
      and "[lines 2-3 of 5]" in res["output"], str(res)[:200])
_stats27 = agent.snapshot_stats()
check("snapshot stats include bytes", _stats27.get("srcBytes", 0) > 0, str(_stats27))
_browse_calls = []


def _fake_run_browse(argv, cwd=None, capture_output=True, text=True, timeout=None, env=None):
    _browse_calls.append(list(argv))
    return agent.subprocess.CompletedProcess(argv, 0, "<html><body>rendered needle text</body></html>", "")


try:
    agent.find_browser = lambda: "/usr/bin/chromium"
    agent.subprocess.run = _fake_run_browse
    res = agent.execute_job({"kind": "browse", "url": "https://example.com", "waitSec": 5})
    _b0 = " ".join(_browse_calls[0]) if _browse_calls else ""
    check("browse dumps rendered DOM",
          res["ok"] and "rendered needle text" in res["output"]
          and "--dump-dom" in _b0 and "--virtual-time-budget=5000" in _b0,
          str(res)[:160])
finally:
    agent.subprocess.run = _real_run
    agent.find_browser = _real_find

# poll-outcome journal evidence (Cycle 30)
agent._poll_state["ok"] = 0
agent._poll_state["fail_streak"] = 0
_seq30 = [agent.note_poll_result(False), agent.note_poll_result(False),
          agent.note_poll_result(True), agent.note_poll_result(True),
          agent.note_poll_result(False), agent.note_poll_result(True)]
check("poll outcome lines: first+recovery only",
      _seq30[0] is None and _seq30[1] is None
      and _seq30[2] == "poll ok (first success)"
      and _seq30[3] is None and _seq30[4] is None
      and _seq30[5] == "poll recovered",
      str(_seq30))

# skills + cron (Cycle 31, adapted from HKUDS/nanobot, MIT)
agent.ensure_seed_skills()
res = agent.execute_job({"kind": "skills"})
check("skills list includes seeds",
      res["ok"] and "web-scout" in res["output"] and "code-reader" in res["output"]
      and "morning-brief" in res["output"], str(res)[:200])
res = agent.execute_job({"kind": "skill", "name": "web-scout"})
check("skill read returns frontmatter body",
      res["ok"] and "name: web-scout" in res["output"] and "HKUDS/nanobot" in res["output"],
      str(res)[:200])
res = agent.execute_job({"kind": "skill", "name": "../escape"})
check("skill read traversal blocked", not res["ok"], str(res)[:120])
import datetime as _dt31
import time as _time31
_now31 = int(_dt31.datetime(2026, 1, 5, 10, 30, 45).timestamp())  # a Monday
check("cron_next every-15",
      _dt31.datetime.fromtimestamp(agent.cron_next("*/15 * * * *", _now31)).strftime("%H:%M") == "10:45",
      "*/15 step")
check("cron_next daily 9am",
      _dt31.datetime.fromtimestamp(agent.cron_next("0 9 * * *", _now31)).strftime("%Y-%m-%d %H:%M") == "2026-01-06 09:00",
      "daily rollover")
check("cron_next weekday",
      _dt31.datetime.fromtimestamp(agent.cron_next("0 9 * * 1", _now31)).strftime("%Y-%m-%d %H:%M") == "2026-01-12 09:00",
      "mondays only")
try:
    agent.cron_next("bad expr", _now31)
    _cron_bad31 = False
except ValueError:
    _cron_bad31 = True
check("cron_next rejects bad expr", _cron_bad31, "5-field validation")
res = agent.execute_job({"kind": "cron", "action": "add",
                         "schedule": {"kind": "every", "everySec": 600},
                         "payload": {"type": "read", "path": "sylvie-src/worker/probe.js"}})
check("cron add every", res["ok"] and "cron job added" in res["output"], str(res)[:160])
res = agent.execute_job({"kind": "cron", "action": "list"})
check("cron list shows job", res["ok"] and "cron-" in res["output"] and "every 600s" in res["output"], str(res)[:200])
_notes31 = agent.run_cron_due(now_ts=int(_time31.time()) + 601)
check("cron due executes read action", len(_notes31) == 1 and "handleShot" in _notes31[0], str(_notes31)[:200])
_drained31 = agent._cron_drain_notes()
check("cron notes drain once", len(_drained31) == 1 and agent._cron_drain_notes() == [], str(_drained31)[:160])
res = agent.execute_job({"kind": "cron", "action": "del", "id": "cron-1"})
check("cron del removes", res["ok"], str(res)[:120])
res = agent.execute_job({"kind": "cron", "action": "add",
                         "schedule": {"kind": "every", "everySec": 30},
                         "payload": {"type": "note", "text": "x"}})
check("cron every<60 rejected", not res["ok"], str(res)[:120])
res = agent.execute_job({"kind": "cron", "action": "add",
                         "schedule": {"kind": "every", "everySec": 60},
                         "payload": {"type": "term", "cmd": "ls /nonexistent-xyz-31"}})
_notes31b = agent.run_cron_due(now_ts=int(_time31.time()) + 3600)
agent._cron_drain_notes()
# vendored nanobot skills (Cycle 32)
res = agent.execute_job({"kind": "skills"})
check("nanobot seeds listed",
      res["ok"] and all(n in res["output"] for n in
                       ("weather", "github", "tmux", "skill-creator", "clawhub")), str(res)[:200])
res = agent.execute_job({"kind": "skill", "name": "weather"})
check("vendored weather skill readable",
      res["ok"] and "wttr.in" in res["output"], str(res)[:160])
import pathlib as _pl32
check("skill-creator scripts seeded",
      (_pl32.Path(agent.WORKSPACE) / "skills" / "skill-creator" / "scripts" / "init_skill.py").is_file(),
      "vendored scripts written")
check("skills count helper", agent._skills_count() >= 12, str(agent._skills_count()))
_orig_wurl = agent.WORKER_URL
agent.WORKER_URL = "https://telegram-bot.example.workers.dev"
check("worker_host parses URL",
      agent.worker_host() == "telegram-bot.example.workers.dev", agent.worker_host())
agent.WORKER_URL = ""
check("worker_host empty fallback", agent.worker_host() == "?", agent.worker_host())
agent.WORKER_URL = _orig_wurl

# Cycle 34: one unwritable seed must not abort the rest; the error
# is remembered for the heartbeat instead of silently swallowed.
import pathlib as _pl34
_skills34 = _pl34.Path(agent.WORKSPACE) / "skills"
(_skills34 / "github").mkdir(parents=True, exist_ok=True)
# a DIRECTORY at the SKILL.md path makes is_file() False and the
# write fail with IsADirectoryError (OSError) for that one skill
_gh_md34 = _skills34 / "github" / "SKILL.md"
if _gh_md34.is_file():
    _gh_md34.unlink()
_gh_md34.mkdir(parents=True, exist_ok=True)
agent._seed_error = None
agent.ensure_seed_skills()
check("seed failure isolated + remembered",
      agent._seed_error is not None and "IsADirectoryError" in agent._seed_error
      and (_skills34 / "weather" / "SKILL.md").is_file(),
      str(agent._seed_error)[:120])
import shutil as _sh34
_sh34.rmtree(_skills34 / "github" / "SKILL.md")
agent._seed_error = None
agent.ensure_seed_skills()
check("seed recovers after blocker removed",
      agent._seed_error is None and (_skills34 / "github" / "SKILL.md").is_file(), "retry clean")
# simulated startup: setup() must seed before the loop starts
agent.WORKER_URL = "https://telegram-bot.example.workers.dev"
agent.TOKEN = "test-token"
check("setup() seeds skills at startup",
      agent.setup() is True and agent._skills_count() >= 12,
      "count=%s" % agent._skills_count())

# Cycle 36: availability marking, disabled skills, memory skeleton,
# cron enable/disable + names, tool specs.
import os as _os36
_fake36 = _pl34.Path(agent.WORKSPACE) / "skills" / "zz-probe36"
_fake36.mkdir(parents=True, exist_ok=True)
(_fake36 / "SKILL.md").write_text(
    '---\nname: zz-probe36\ndescription: probe\n'
    'metadata: {"nanobot":{"emoji":"🧪","requires":{"bins":["definitely-missing-bin-36"]}}}\n---\n\nbody\n',
    encoding="utf-8")
res = agent.execute_job({"kind": "skills"})
check("skills list marks missing bins + emoji",
      res["ok"] and "zz-probe36" in res["output"] and "definitely-missing-bin-36" in res["output"]
      and "🧪" in res["output"], str(res.get("output"))[:240])
_os36.environ["SYLVIE_DISABLED_SKILLS"] = "weather,zz-probe36"
res = agent.execute_job({"kind": "skills"})
check("disabled skills excluded from list",
      res["ok"] and "weather" not in res["output"] and "zz-probe36" not in res["output"], str(res)[:160])
check("disabled skills excluded from count", agent._skills_count() >= 10, str(agent._skills_count()))
del _os36.environ["SYLVIE_DISABLED_SKILLS"]
import shutil as _sh36
_sh36.rmtree(_fake36)
# Cycle 108: the VPS keeps TRAINING material only — the user-profile
# files (USER.md, memory/: MEMORY.md, wiki/, history.jsonl) are neither
# seeded nor recreated; SOUL.md (agent behavior) stays.
check("training skeleton seeded, no user-profile files",
      (_pl34.Path(agent.WORKSPACE) / "SOUL.md").is_file()
      and not (_pl34.Path(agent.WORKSPACE) / "USER.md").exists()
      and not (_pl34.Path(agent.WORKSPACE) / "memory").exists(),
      "VPS holds training material only")
check("user-data policy marker written on startup",
      (_pl34.Path(agent.WORKSPACE) / agent.USER_DATA_POLICY_MARKER).is_file(),
      str(agent.USER_DATA_POLICY_MARKER))

# Cycle 108: user-profile paths are refused, leftovers are purged, and
# the policy runs one-shot per version.
_wp108 = _pl34.Path(agent.WORKSPACE)
check("user data paths recognised",
      agent.is_user_data_path("USER.md")
      and agent.is_user_data_path("memory/MEMORY.md")
      and agent.is_user_data_path("memory/wiki/index.md")
      and not agent.is_user_data_path("skills/weather/SKILL.md")
      and not agent.is_user_data_path("reports/out.md"),
      "USER.md + memory/** are user data; skills/recipes are training")
_res108 = agent.run_write("USER.md", "# User\n\nنام: علی\n")
check("run_write refuses user-profile files",
      (not _res108.get("ok")) and "Cloudflare store" in str(_res108.get("error", "")),
      str(_res108)[:160])
check("USER.md was not created by the refused write",
      not (_wp108 / "USER.md").exists(), "no user data on the VPS")
_res108b = agent.run_write("memory/wiki/notes.md", "پروفایل کاربر")
check("run_write refuses the memory/ directory",
      (not _res108b.get("ok")) and not (_wp108 / "memory").exists(),
      str(_res108b)[:160])
_ok108 = agent.run_write("notes/cycle108.md", "# Cycle 108\n\ntraining note\n")
check("ordinary work files still writable",
      _ok108.get("ok") and (_wp108 / "notes" / "cycle108.md").is_file(),
      str(_ok108)[:160])
_sh108 = __import__("shutil")
_sh108.rmtree(_wp108 / "notes")
# leftovers from an older install are erased (delete, never migrate)
(_wp108 / "memory" / "wiki").mkdir(parents=True, exist_ok=True)
(_wp108 / "memory" / "MEMORY.md").write_text("fact about the user", encoding="utf-8")
(_wp108 / "memory" / "history.jsonl").write_text("{}\n", encoding="utf-8")
(_wp108 / "USER.md").write_text("# User\n\nنام: علی\n", encoding="utf-8")
(_wp108 / agent.USER_DATA_POLICY_MARKER).unlink(missing_ok=True)
_purge108 = agent.purge_user_data_workspace()
check("purge erases leftover user-profile files",
      _purge108["applied"]
      and not (_wp108 / "USER.md").exists()
      and not (_wp108 / "memory").exists()
      and (_wp108 / "USER.md").name in " ".join(_purge108["removed"]),
      str(_purge108))
(_wp108 / "USER.md").write_text("# User\n\nagain\n", encoding="utf-8")
_again108 = agent.purge_user_data_workspace()
check("purge is one-shot per policy version",
      _again108["applied"] is False and (_wp108 / "USER.md").exists(),
      str(_again108))
(_wp108 / "USER.md").unlink()
_forced108 = agent.purge_user_data_workspace(force=True)
check("purge can be forced", _forced108["applied"] is True, str(_forced108))
check("nanobot-document references seeded",
      (_pl34.Path(agent.WORKSPACE) / "skills" / "nanobot-document" / "references" / "quick-start.md").is_file(),
      "doc index files exist")
res = agent.execute_job({"kind": "tools"})
check("tools spec registry returned",
      res["ok"] and '"term"' in res["output"] and '"parameters"' in res["output"]
      and '"cron"' in res["output"], str(res)[:160])
res = agent.execute_job({"kind": "cron", "action": "add", "name": "probe36",
                         "schedule": {"kind": "every", "everySec": 60},
                         "payload": {"type": "note", "text": "x36"}})
check("cron add with name", res["ok"] and "cron job added" in res["output"], str(res)[:120])
_id36 = agent._cron_load()["jobs"][-1]["id"]
res = agent.execute_job({"kind": "cron", "action": "disable", "id": _id36})
check("cron disable", res["ok"] and "disabled" in res["output"], str(res)[:120])
_notes36 = agent.run_cron_due(now_ts=int(_time31.time()) + 3600)
agent._cron_drain_notes()
check("disabled cron does not run", all("x36" not in n for n in _notes36), str(_notes36)[:160])
res = agent.execute_job({"kind": "cron", "action": "enable", "id": _id36})
check("cron enable", res["ok"] and "enabled" in res["output"], str(res)[:120])
_notes36b = agent.run_cron_due(now_ts=int(_time31.time()) + 3661)
agent._cron_drain_notes()
check("enabled cron runs again", any("x36" in n for n in _notes36b), str(_notes36b)[:160])
res = agent.execute_job({"kind": "cron", "action": "list"})
check("cron list shows name", res["ok"] and "probe36" in res["output"], str(res)[:200])
check("cron term nonzero exit is err",
      any("(err)" in n and "ls" not in n.split(":")[0] for n in _notes31b)
      and any("(err)" in n for n in _notes31b), str(_notes31b)[:220])

# term
res = agent.execute_job({"kind": "term", "cmd": "echo hello-from-term"})
check("term echo", res["ok"] and "hello-from-term" in res["output"], str(res))
res = agent.execute_job({"kind": "term", "cmd": "pwd"})
check("term cwd is workspace", res["ok"] and str(TMP.resolve()) in res["output"], str(res))
res = agent.execute_job({"kind": "term", "cmd": "exit 3"})
check("term nonzero exit annotated", res["ok"] and "[exit 3]" in res["output"], str(res))

# allowlist enforcement
agent.TERM_ALLOWLIST = ["echo"]
res = agent.execute_job({"kind": "term", "cmd": "rm -rf ."})
check("allowlist blocks rm", not res["ok"] and "allowlist" in (res["error"] or ""), str(res))
res = agent.execute_job({"kind": "term", "cmd": "echo still-ok"})
check("allowlist permits echo", res["ok"] and "still-ok" in res["output"], str(res))
# Cycle 120: shell chaining/substitution must not bypass a prefix allowlist.
agent.TERM_ALLOWLIST = ["echo"]
for _inj in ["echo ok ; rm -rf .", "echo ok && rm -rf .", "echo ok | sh", "echo $(id)", "echo `id`", "echo ok > pwned.txt", "echo ok\nrm -rf ."]:
    _r = agent.execute_job({"kind": "term", "cmd": _inj})
    check("allowlist refuses chaining: %r" % _inj, not _r["ok"] and "control character" in (_r["error"] or ""), str(_r))
check("allowlist: no pwned file created", not (TMP / "pwned.txt").exists())
_r = agent.execute_job({"kind": "term", "cmd": "echo plain-words-ok"})
check("allowlist still runs plain allowed command", _r["ok"] and "plain-words-ok" in _r["output"], str(_r))
agent.TERM_ALLOWLIST = []
agent.TERM_ALLOWLIST = []

# unknown kind
res = agent.execute_job({"kind": "nuke"})
check("unknown kind errors cleanly", not res["ok"] and "unknown job kind" in (res["error"] or ""), str(res))

# env scrubbing: token must not leak into child env
res = agent.execute_job({"kind": "term", "cmd": "env"})
check("token not in child env", "test-token-not-real" not in res["output"], res["output"][:200])

# write (guarded, atomic)
res = agent.execute_job({"kind": "write", "path": "notes/todo.txt", "content": "buy bread\nsalam"})
check("write ok + ack", res["ok"] and "wrote notes/todo.txt" in res["output"], str(res))
check("write landed on disk", (TMP / "notes" / "todo.txt").read_text(encoding="utf-8") == "buy bread\nsalam")
res = agent.execute_job({"kind": "write", "path": "../escape.txt", "content": "x"})
check("write traversal refused", not res["ok"] and "escapes workspace" in (res["error"] or ""), str(res))
res = agent.execute_job({"kind": "write", "path": "big-write.txt", "content": "x" * 12001})
check("write oversize refused", not res["ok"] and "too large" in (res["error"] or ""), str(res))
res = agent.execute_job({"kind": "write", "path": "nul.txt", "content": "a\x00b"})
check("write NUL refused", not res["ok"] and "NUL" in (res["error"] or ""), str(res))
res = agent.execute_job({"kind": "write", "path": "sub", "content": "x"})
check("write onto directory refused", not res["ok"], str(res))
res = agent.execute_job({"kind": "write", "path": "hello.txt", "content": "overwritten"})
check("write overwrites atomically", res["ok"] and (TMP / "hello.txt").read_text(encoding="utf-8") == "overwritten", str(res))
check("no tmp litter left", not list(TMP.rglob(".*.tmp-*")))

# snapshot stats
res = agent.execute_job({"kind": "write", "path": "sylvie-src/worker/index.js", "content": "// fake snapshot"})
stats = agent.snapshot_stats()
check("snapshot stats shape", stats.get("srcFiles", 0) >= 1 and stats.get("srcSyncedAt", 0) > 0, str(stats))

# Cycle 38: extra vendored skills (picoclaw/nanoclaw/hermes/openclaw),
# zeroclaw workspace templates, SKILL.toml requirements, skillinstall
# SSRF/validation guards, durable plan checkpoints, cron prompt payloads.
check("cycle38 extra skills seeded",
      all((Path(agent.WORKSPACE) / "skills" / _n38 / "SKILL.md").is_file()
          for _n38 in ["agent-browser", "frontend-engineer", "systematic-debugging",
                       "requesting-code-review", "simplify-code", "grounded-citations",
                       "blocked-page-recovery", "healthcheck", "spike", "diagram-maker",
                       "blogwatcher", "nano-pdf"]),
      "12 extra SKILL.md files on disk")
check("grounded-citations scripts+refs seeded",
      (Path(agent.WORKSPACE) / "skills" / "grounded-citations" / "scripts" / "sources.py").is_file()
      and (Path(agent.WORKSPACE) / "skills" / "grounded-citations" / "references" / "citation-formats.md").is_file()
      and (Path(agent.WORKSPACE) / "skills" / "blocked-page-recovery" / "scripts" / "recover_page.py").is_file(),
      "bundled scripts/references on disk")
check("zeroclaw workspace templates seeded",
      all((Path(agent.WORKSPACE) / _f38).is_file()
          for _f38 in ["HEARTBEAT.md", "IDENTITY.md", "TOOLS.md", "AGENTS.md"]),
      "HEARTBEAT/IDENTITY/TOOLS/AGENTS at workspace root")
check("skills count grew past 12", agent._skills_count() >= 24, str(agent._skills_count()))
_fake38 = Path(agent.WORKSPACE) / "skills" / "zz-toml38"
_fake38.mkdir(parents=True, exist_ok=True)
(_fake38 / "SKILL.md").write_text('---\nname: zz-toml38\ndescription: toml probe\n---\n\nbody\n', encoding="utf-8")
(_fake38 / "SKILL.toml").write_text('name = "zz-toml38"\nrequires_bins = ["definitely-missing-bin-38"]\n', encoding="utf-8")
res = agent.execute_job({"kind": "skills"})
check("SKILL.toml requirements honoured",
      res["ok"] and "definitely-missing-bin-38" in res["output"], str(res.get("output"))[:240])
import shutil as _sh38
_sh38.rmtree(_fake38)
check("skillinstall rejects http", bool(agent._skill_url_problem("http://example.com/SKILL.md")))
check("skillinstall rejects loopback", bool(agent._skill_url_problem("https://127.0.0.1/SKILL.md")))
check("skillinstall rejects credentials",
      bool(agent._skill_url_problem("https://user:pass@example.com/SKILL.md")))
_good38 = "---\nname: zz-installed38\ndescription: installed by test\n---\n\n# Hi\n"
_name38, _prob38 = agent._validate_skill_text(_good38)
check("skill text validates", _name38 == "zz-installed38" and not _prob38, _prob38)
check("skill text rejects TODO placeholders",
      agent._validate_skill_text(_good38.replace("# Hi", "# [TODO] fill"))[1] != "")
check("skill text rejects missing description",
      agent._validate_skill_text("---\nname: zz-x\n---\nbody\n")[1] != "")
check("skill text rejects angle brackets",
      agent._validate_skill_text(_good38.replace("installed by test", "a <b> test"))[1] != "")
_orig_fetch38 = agent._fetch_skill_text
agent._fetch_skill_text = lambda url: _good38
try:
    res = agent.execute_job({"kind": "skillinstall", "url": "https://example.com/SKILL.md"})
    check("skillinstall installs validated skill",
          res["ok"] and "zz-installed38" in res["output"], str(res)[:160])
    res = agent.execute_job({"kind": "skillinstall", "url": "https://example.com/SKILL.md"})
    check("skillinstall refuses overwrite",
          not res["ok"] and "already exists" in (res.get("error") or ""), str(res)[:160])
finally:
    agent._fetch_skill_text = _orig_fetch38
res = agent.execute_job({"kind": "plan", "action": "run", "planId": "probe38", "name": "probe",
                         "steps": [{"kind": "ls", "path": "."}, {"kind": "read", "path": "hello.txt"}]})
check("plan runs steps to done", res["ok"] and "done" in res["output"], str(res)[:200])
check("plan checkpoint persisted per step",
      (agent._plan_load("probe38") or {}).get("cursor") == 2, str(agent._plan_load("probe38"))[:160])
res = agent.execute_job({"kind": "plan", "action": "run", "planId": "probe38", "steps": [{"kind": "ls"}]})
check("plan duplicate id refused", not res["ok"], str(res)[:120])
res = agent.execute_job({"kind": "plan", "action": "resume", "planId": "probe38"})
check("plan resume of done plan is stable", res["ok"] and "done" in res["output"], str(res)[:160])
res = agent.execute_job({"kind": "plan", "action": "run", "planId": "bad38", "steps": [{"kind": "cron", "action": "list"}]})
check("plan forbids cron steps", not res["ok"], str(res)[:120])
res = agent.execute_job({"kind": "plan", "action": "list"})
check("plan list shows probe", res["ok"] and "probe38" in res["output"], str(res)[:160])
import time as _time38
res = agent.execute_job({"kind": "cron", "action": "add", "name": "probe38",
                         "schedule": {"kind": "every", "everySec": 60},
                         "payload": {"type": "prompt", "text": "summarize the day probe38"}})
check("cron prompt payload adds", res["ok"] and "cron job added" in res["output"], str(res)[:120])
_id38 = agent._cron_load()["jobs"][-1]["id"]
agent.run_cron_due(now_ts=int(_time38.time()) + 7200)
_drained38 = agent._cron_drain_notes()
check("cron prompt drains as typed note for the Worker",
      any(isinstance(_n, dict) and str(_n.get("prompt") or "").startswith("summarize the day") for _n in _drained38),
      str(_drained38)[:220])
agent.execute_job({"kind": "cron", "action": "del", "cronId": _id38})
res = agent.execute_job({"kind": "tools"})
check("tools registry lists new kinds",
      res["ok"] and '"skillinstall"' in res["output"] and '"plan"' in res["output"], str(res)[:160])

# Cycle 39: six more vendored skills, recipe seeds in the workspace,
# feedwatch job, cron job payloads.
check("cycle39 skills seeded",
      all((Path(agent.WORKSPACE) / "skills" / _n39 / "SKILL.md").is_file()
          for _n39 in ["test-driven-development", "dogfood", "document-to-action-items",
                       "competitor-news-monitor", "obsidian", "pr-design-doc"]),
      "6 more SKILL.md files on disk")
check("dogfood + pr-design-doc bundled files seeded",
      (Path(agent.WORKSPACE) / "skills" / "dogfood" / "references" / "issue-taxonomy.md").is_file()
      and (Path(agent.WORKSPACE) / "skills" / "dogfood" / "templates" / "dogfood-report-template.md").is_file()
      and (Path(agent.WORKSPACE) / "skills" / "pr-design-doc" / "references" / "html-craft.md").is_file(),
      "bundled references/templates on disk")
check("recipe sources seeded into workspace recipes/",
      all((Path(agent.WORKSPACE) / _r39).is_file() for _r39 in [
          "recipes/release-risk-check/recipe.yaml",
          "recipes/release-risk-check/release_risk_report.py",
          "recipes/subrecipes-examples/subrecipes/file_stats.yaml",
          "recipes/crew-research/agents.yaml",
          "recipes/personas/researcher.md",
          "recipes/generate_skill.md"]),
      "goose/crewai/agent-zero/metagpt files reachable at runtime")
check("skills count reached 30", agent._skills_count() >= 30, str(agent._skills_count()))
check("feedwatch guard blocks loopback", bool(agent._feed_url_problem("http://127.0.0.1/feed.xml")))
check("feedwatch guard blocks non-http", bool(agent._feed_url_problem("ftp://example.com/feed.xml")))
_feedxml39 = ('<?xml version="1.0"?><rss version="2.0"><channel>'
              '<item><title>Post One</title><link>https://example.com/1</link><guid>g1</guid></item>'
              '<item><title>Post Two</title><link>https://example.com/2</link><guid>g2</guid></item>'
              '</channel></rss>')
check("feed parser extracts entries",
      [e[1] for e in agent._parse_feed(_feedxml39)] == ["Post One", "Post Two"],
      str(agent._parse_feed(_feedxml39))[:160])
_bomb117 = ('<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY a "x">'
            '<!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>'
            '<rss><channel><item><title>&b;</title><link>https://e.com/x</link></item></channel></rss>')
check("feed parser refuses DOCTYPE/ENTITY (no entity expansion)", agent._parse_feed(_bomb117) == [],
      str(agent._parse_feed(_bomb117))[:120])
check("feed parser refuses lowercase ENTITY too", agent._parse_feed(_bomb117.replace("<!DOCTYPE", "<!doctype")) == [])
# Cycle 120: nested "billion laughs" behaviour check. HONEST SCOPE: expat 2.5
# (this sandbox) already refuses this payload on its own, so this test does NOT
# prove the DOCTYPE guard. The guard itself is proven by the Cycle 118 test
# above (harmless <!ENTITY> is refused, and fails when the guard is removed).
_lol = ['<?xml version="1.0"?>\n<!DOCTYPE lolz [\n<!ENTITY lol "lol">\n']
_lol.append('<!ENTITY lol1 "' + "&lol;" * 10 + '">\n')
for _i in range(2, 10):
    _lol.append('<!ENTITY lol%d "' % _i + ("&lol%d;" % (_i - 1)) * 10 + '">\n')
_lol.append(']>\n<rss version="2.0"><channel><item><guid>g1</guid><title>&lol9;</title><link>https://example.com/a</link></item></channel></rss>')
_bomb_nested = "".join(_lol)
_t0 = _time31.time()
_parsed_bomb = agent._parse_feed(_bomb_nested)
_dt_bomb = _time31.time() - _t0
check("billion-laughs feed refused (no items)", _parsed_bomb == [], str(_parsed_bomb)[:120])
check("billion-laughs refused quickly (<1s, no expansion)", _dt_bomb < 1.0, "%.3fs" % _dt_bomb)
_good_feed = ('<?xml version="1.0"?><rss version="2.0"><channel>'
              '<item><guid>g-ok</guid><title>Hello</title><link>https://example.com/ok</link></item>'
              '</channel></rss>')
check("normal RSS feed still parses (positive control)", any(g == "g-ok" for g, _t, _l in agent._parse_feed(_good_feed)))
check("feed parser still reads a plain RSS feed", len(agent._parse_feed(_feedxml39)) == 2)
_orig_feed_fetch39 = agent._fetch_feed_text
_orig_feed_problem39 = agent._feed_url_problem
agent._fetch_feed_text = lambda url: _feedxml39
agent._feed_url_problem = lambda url: ""
try:
    res = agent.execute_job({"kind": "feedwatch", "action": "add", "url": "https://example.com/feed.xml"})
    check("feedwatch add indexes existing entries",
          res["ok"] and "2 existing" in res["output"], str(res)[:160])
    res = agent.execute_job({"kind": "feedwatch", "action": "scan"})
    check("feedwatch scan finds nothing new right after add",
          res["ok"] and "0 new" in res["output"], str(res)[:160])
    _feedxml39b = _feedxml39.replace("</channel>", '<item><title>Post Three</title><link>https://example.com/3</link><guid>g3</guid></item></channel>')
    agent._fetch_feed_text = lambda url: _feedxml39b
    res = agent.execute_job({"kind": "feedwatch", "action": "scan"})
    check("feedwatch scan surfaces the new entry",
          res["ok"] and "Post Three" in res["output"], str(res)[:200])
    res = agent.execute_job({"kind": "feedwatch", "action": "list"})
    check("feedwatch list shows the feed",
          res["ok"] and "example.com/feed.xml" in res["output"], str(res)[:160])
    res = agent.execute_job({"kind": "cron", "action": "add", "name": "feed39",
                             "schedule": {"kind": "every", "everySec": 60},
                             "payload": {"type": "job", "kind": "feedwatch"}})
    check("cron job payload adds", res["ok"], str(res)[:120])
    _jid39 = agent._cron_load()["jobs"][-1]["id"]
    agent._fetch_feed_text = lambda url: _feedxml39b.replace("g3", "g4").replace("Post Three", "Post Four")
    agent.run_cron_due(now_ts=int(_time38.time()) + 9000)
    _dr39 = agent._cron_drain_notes()
    check("cron job payload runs feedwatch when due",
          any("Post Four" in str(_n) for _n in _dr39), str(_dr39)[:240])
    agent.execute_job({"kind": "cron", "action": "del", "cronId": _jid39})
    res = agent.execute_job({"kind": "feedwatch", "action": "del", "url": "https://example.com/feed.xml"})
    check("feedwatch del", res["ok"], str(res)[:120])
finally:
    agent._fetch_feed_text = _orig_feed_fetch39
    agent._feed_url_problem = _orig_feed_problem39

# Cycle 40: pdf job round-trip, cron kind restrictions, scoped
# requirements parsing, recipes README seed.
import zlib as _zlib40
def _c40_pdf_bytes40():
    content = b"BT /F1 24 Tf 100 700 Td (Hello World) Tj ET"
    comp = _zlib40.compress(content)
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>",
        b"<< /Length %d /Filter /FlateDecode >>\nstream\n%s\nendstream" % (len(comp), comp),
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (i, body)
    xref = len(out)
    out += b"xref\n0 %d\n" % (len(objs) + 1)
    out += b"0000000000 65535 f \n"
    for o in offsets:
        out += b"%010d 00000 n \n" % o
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return bytes(out)

_c40_ws = Path(agent.WORKSPACE)
_c40_ws.mkdir(parents=True, exist_ok=True)
(_c40_ws / "c40hello.pdf").write_bytes(_c40_pdf_bytes40())
(_c40_ws / "c40hello.edited.pdf").unlink(missing_ok=True)
_orig_pdftotext40 = agent._pdf_pdftotext_bin
agent._pdf_pdftotext_bin = lambda: None  # force the stdlib path in tests
try:
    res = agent.execute_job({"kind": "pdf", "action": "info", "path": "c40hello.pdf"})
    check("pdf info reports pages", res["ok"] and "pages: 1" in res["output"], str(res)[:160])
    res = agent.execute_job({"kind": "pdf", "action": "extract", "path": "c40hello.pdf"})
    check("pdf extract (stdlib) finds literal text", res["ok"] and "Hello World" in res["output"], str(res)[:160])
    _before40 = (_c40_ws / "c40hello.pdf").read_bytes()
    res = agent.execute_job({"kind": "pdf", "action": "replace", "path": "c40hello.pdf", "old": "Hello World", "new": "Goodbye World"})
    check("pdf replace writes edited sibling", res["ok"] and "c40hello.edited.pdf" in res["output"], str(res)[:200])
    check("pdf replace leaves original untouched", (_c40_ws / "c40hello.pdf").read_bytes() == _before40, "bytes differ")
    res = agent.execute_job({"kind": "pdf", "action": "extract", "path": "c40hello.edited.pdf"})
    check("edited pdf extracts the new text", res["ok"] and "Goodbye World" in res["output"], str(res)[:160])
    res = agent.execute_job({"kind": "pdf", "action": "replace", "path": "c40hello.pdf", "old": "Hello World", "new": "X"})
    check("pdf replace refuses to overwrite existing output", not res["ok"] and "already exists" in str(res.get("error")), str(res)[:160])
    (_c40_ws / "c40hello.edited.pdf").unlink(missing_ok=True)
    res = agent.execute_job({"kind": "pdf", "action": "replace", "path": "c40hello.pdf", "old": "No Such Text", "new": "X"})
    check("pdf replace errors when literal missing", not res["ok"] and "not found" in str(res.get("error")), str(res)[:160])
    (_c40_ws / "c40notpdf.txt").write_text("hello", encoding="utf-8")
    res = agent.execute_job({"kind": "pdf", "action": "info", "path": "c40notpdf.txt"})
    check("pdf info rejects non-PDF", not res["ok"] and "not a PDF" in str(res.get("error")), str(res)[:120])
    res = agent.execute_job({"kind": "pdf", "action": "extract", "path": "../outside.pdf"})
    check("pdf path escape refused", not res["ok"], str(res)[:120])
finally:
    agent._pdf_pdftotext_bin = _orig_pdftotext40
check("cron job payload rejects skillinstall kind",
      not agent.execute_job({"kind": "cron", "action": "add", "name": "bad40",
                             "schedule": {"kind": "every", "everySec": 60},
                             "payload": {"type": "job", "kind": "skillinstall"}})["ok"],
      "skillinstall must not be schedulable")
check("cron job payload rejects plan kind",
      not agent.execute_job({"kind": "cron", "action": "add", "name": "bad40b",
                             "schedule": {"kind": "every", "everySec": 60},
                             "payload": {"type": "job", "kind": "plan"}})["ok"],
      "plan must not be schedulable as a cron payload")
check("requirements parser ignores install bins",
      agent._skill_requirements('{"install":[{"bins":["nope-bin-xyz-40"]}]}', None) == ([], []),
      str(agent._skill_requirements('{"install":[{"bins":["nope-bin-xyz-40"]}]}', None)))
_mb40, _me40 = agent._skill_requirements('{"requires":{"bins":["nope-bin-xyz-40"]}}', None)
check("requirements parser still reads requires bins", _mb40 == ["nope-bin-xyz-40"], str(_mb40))
_sk40 = agent.run_skills_list()["output"]
check("skills list has no stale missing-bin for replaced CLIs",
      "missing bins: blogwatcher" not in _sk40 and "missing bins: nano-pdf" not in _sk40 and "missing bins: summarize" not in _sk40,
      "blogwatcher/nano-pdf/summarize must not warn")
check("recipes README seeded", (_c40_ws / "recipes" / "README.md").is_file(), "recipes/README.md missing")

# Cycle 41: local page paths for shot/browse, skillinstall body marker.
_c41_ws = Path(agent.WORKSPACE)
(_c41_ws / ".pr").mkdir(parents=True, exist_ok=True)
(_c41_ws / ".pr" / "design.html").write_text("<html><body>hi</body></html>", encoding="utf-8")
check("local page path resolves to file url",
      agent._page_url_or_local(".pr/design.html").startswith("file://"), agent._page_url_or_local(".pr/design.html"))
check("file:// relative resolves too",
      agent._page_url_or_local("file://.pr/design.html").startswith("file://"), agent._page_url_or_local("file://.pr/design.html"))
check("http url passes through",
      agent._page_url_or_local("https://example.com/x") == "https://example.com/x", "passthrough")
check("escaping local path refused", agent._page_url_or_local("../outside.html") == "", "escape")
check("missing local file refused", agent._page_url_or_local("nope/missing.html") == "", "missing")
check("bad extension refused", agent._page_url_or_local(".pr/design.exe") == "", "ext")
check("spaces refused", agent._page_url_or_local(".pr/my design.html") == "", "spaces")
_shotres41 = agent.execute_job({"kind": "shot", "url": ".pr/design.html"})
check("shot accepts workspace path (no url-shape error)",
      "needs an http" not in str(_shotres41.get("error") or "") and "needs an http" not in str(_shotres41.get("output") or ""),
      str(_shotres41)[:160])
_orig_fetch41 = agent._fetch_skill_text
agent._fetch_skill_text = lambda url: "---\nname: c41demo\ndescription: demo forty-one\n---\n\nC41BODYMARKER\n"
try:
    _r41 = agent.execute_job({"kind": "skillinstall", "url": "https://example.com/c41demo/SKILL.md"})
    check("skillinstall carries body marker for worker cache",
          _r41["ok"] and "---SYLVIE-SKILL-BODY---" in _r41["output"] and "C41BODYMARKER" in _r41["output"],
          str(_r41)[:200])
finally:
    agent._fetch_skill_text = _orig_fetch41

# Cycle 52: full-folder skillinstall for pinned GitHub URLs —
# the whole skill dir (scripts/references/templates) installs
# alongside SKILL.md; binary/oversized/existing files skip+report;
# a listing failure degrades to the SKILL.md-only install.
_SHA52 = "95e707d1a2d73f8624480957e192a7bdb4cb6e5b"
check("github skill url parses (raw, pinned)",
      agent._parse_github_skill_url("https://raw.githubusercontent.com/NousResearch/hermes-agent/%s/skills/demo/SKILL.md" % _SHA52) == ("NousResearch", "hermes-agent", _SHA52, "skills/demo"))
check("github skill url parses (blob form)",
      agent._parse_github_skill_url("https://github.com/obra/superpowers/blob/522986dabe61efd8bee711a6ffe30df679cf6195/skills/demo/SKILL.md")[3] == "skills/demo")
check("branch-pinned skill url refused for folder mode",
      agent._parse_github_skill_url("https://raw.githubusercontent.com/o/r/main/skills/demo/SKILL.md") is None)
check("non-github url not folder mode",
      agent._parse_github_skill_url("https://example.com/x/SKILL.md") is None)
check("traversal in github skill url refused",
      agent._parse_github_skill_url("https://raw.githubusercontent.com/o/r/%s/../etc/SKILL.md" % _SHA52) is None)
_orig_fetch52 = agent._fetch_skill_text
_orig_tree52 = agent._skill_tree_files
_orig_bytes52 = agent._fetch_skill_bytes
agent._fetch_skill_text = lambda url: "---\nname: c52demo\ndescription: demo fifty-two\n---\n\nC52BODY\n"
agent._skill_tree_files = lambda *a: [
    ("SKILL.md", "https://raw.githubusercontent.com/o/r/%s/skills/c52demo/SKILL.md" % _SHA52),
    ("scripts/run.py", "https://raw.githubusercontent.com/o/r/x/scripts/run.py"),
    ("references/guide.md", "https://raw.githubusercontent.com/o/r/x/references/guide.md"),
    ("assets/logo.png", "https://raw.githubusercontent.com/o/r/x/assets/logo.png"),
    ("notes.txt", "https://raw.githubusercontent.com/o/r/x/notes.txt"),
]
def _fake_bytes52(url, max_bytes):
    if url.endswith("run.py"):
        return b"print('hi')\n"
    if url.endswith("guide.md"):
        return "reference text\n".encode("utf-8")
    if url.endswith("notes.txt"):
        return b"\xff\xfe binary"  # invalid utf-8 -> skipped
    raise ValueError("unexpected url " + url)
agent._fetch_skill_bytes = _fake_bytes52
try:
    _r52 = agent.execute_job({"kind": "skillinstall", "url": "https://raw.githubusercontent.com/NousResearch/hermes-agent/%s/skills/c52demo/SKILL.md" % _SHA52})
    _ws52 = Path(agent.WORKSPACE)
    check("folder install writes script + reference",
          _r52["ok"] and (_ws52 / "skills/c52demo/scripts/run.py").is_file() and (_ws52 / "skills/c52demo/references/guide.md").is_file(),
          str(_r52)[:200])
    check("folder install note reports count + skips",
          "+ 2 folder files" in _r52["output"] and "assets/logo.png" in _r52["output"] and "notes.txt" in _r52["output"],
          _r52["output"][:300])
    check("SKILL.md body marker contract preserved",
          "---SYLVIE-SKILL-BODY---" in _r52["output"] and "C52BODY" in _r52["output"])
    agent._skill_tree_files = lambda *a: (_ for _ in ()).throw(ValueError("boom"))
    agent._fetch_skill_text = lambda url: "---\nname: c52demo2\ndescription: demo fifty-two two\n---\n\nC52BODY2\n"
    _r52b = agent.execute_job({"kind": "skillinstall", "url": "https://raw.githubusercontent.com/NousResearch/hermes-agent/%s/skills/c52demo2/SKILL.md" % _SHA52})
    check("folder listing failure degrades to body-only install",
          _r52b["ok"] and "SKILL.md only" in _r52b["output"], str(_r52b)[:200])
finally:
    agent._fetch_skill_text = _orig_fetch52
    agent._skill_tree_files = _orig_tree52
    agent._fetch_skill_bytes = _orig_bytes52

# Cycle 53: skilldelete — slug-validated, confined to skills/,
# symlink-refusing, and never schedulable via cron payloads.
_ws53 = Path(agent.WORKSPACE)
(_ws53 / "skills" / "c53del").mkdir(parents=True, exist_ok=True)
(_ws53 / "skills" / "c53del" / "SKILL.md").write_text("x", encoding="utf-8")
_r53 = agent.execute_job({"kind": "skilldelete", "name": "c53del"})
check("skilldelete removes installed skill dir",
      _r53["ok"] and not (_ws53 / "skills" / "c53del").exists(), str(_r53)[:160])
check("skilldelete refuses missing skill",
      not agent.execute_job({"kind": "skilldelete", "name": "c53del"})["ok"])
check("skilldelete refuses traversal name",
      not agent.execute_job({"kind": "skilldelete", "name": "../plans"})["ok"])
check("skilldelete refuses empty name",
      not agent.execute_job({"kind": "skilldelete", "name": ""})["ok"])
check("skilldelete refuses dotdot name",
      not agent.execute_job({"kind": "skilldelete", "name": ".."})["ok"])
check("skilldelete kind registered",
      "skilldelete" in agent.JOB_SPECS and "skilldelete" in agent.JOB_HANDLERS)
check("cron job payload rejects skilldelete kind",
      not agent.execute_job({"kind": "cron", "action": "add", "name": "bad53",
                             "schedule": {"kind": "every", "everySec": 60},
                             "payload": {"type": "job", "kind": "skilldelete", "name": "x"}})["ok"],
      "skilldelete must not be schedulable")

# Cycle 42: CDP websocket framing + browser session logic on fakes.
import json as _json42
json = _json42
import hashlib as _hash42, threading as _thread42
base64 = _b64  # Cycle 44: _c42_server uses bare `base64` (was NameError -> thread died -> OSError -> silent-skip PASS)
_c42_server_ran = {"ok": False}
_c42_got = {}
def _c42_server():
    srv = agent.socket.socket(); srv.setsockopt(agent.socket.SOL_SOCKET, agent.socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", 0)); srv.listen(1)
    _c42_got["port"] = srv.getsockname()[1]
    conn, _ = srv.accept(); conn.settimeout(10)
    buf = b""
    while b"\r\n\r\n" not in buf:
        buf += conn.recv(4096)
    key = [l for l in buf.decode().split("\r\n") if l.lower().startswith("sec-websocket-key:")][0].split(":", 1)[1].strip()
    accept = base64.b64encode(_hash42.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
    conn.sendall(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n" % accept).encode())
    head = conn.recv(2); ln = head[1] & 0x7F; mask = conn.recv(4); data = b""
    while len(data) < ln:
        data += conn.recv(ln - len(data))
    _c42_got["payload"] = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
    conn.sendall(bytes([0x89, 0x02]) + b"hi")
    resp = json.dumps({"id": 1, "result": {"ok": True}}).encode()
    half = len(resp) // 2
    conn.sendall(bytes([0x01, half]) + resp[:half])
    conn.sendall(bytes([0x80, len(resp) - half]) + resp[half:])
    try:
        head2 = conn.recv(2); ln2 = head2[1] & 0x7F; mask2 = conn.recv(4); d2 = b""
        while len(d2) < ln2:
            d2 += conn.recv(ln2 - len(d2))
        _c42_got["pong"] = (head2[0] & 0x0F, bytes(b ^ mask2[i % 4] for i, b in enumerate(d2)))
    except Exception:
        pass
    _c42_server_ran["ok"] = True
    conn.close(); srv.close()
try:
    _t42 = _thread42.Thread(target=_c42_server, daemon=True); _t42.start()
    for _ in range(100):
        if "port" in _c42_got:
            break
        _time38.sleep(0.02)
    if "port" not in _c42_got:
        raise OSError("fake server did not start")
    _sock42 = agent._ws_connect("http://127.0.0.1:%d/devtools/page/1" % _c42_got["port"])
    agent._BROWSER_SESSION["sock"] = _sock42; agent._BROWSER_SESSION["next_id"] = 1
    _res42 = agent._cdp_call("Page.enable", {})
    _t42.join(timeout=5)
    check("ws client round-trips CDP call (fragmented + ping/pong)",
          _res42 == {"ok": True} and b"Page.enable" in _c42_got.get("payload", b"") and _c42_got.get("pong") == (10, b"hi"),
          str(_res42) + str(_c42_got.get("pong")))
    _sock42.close()
except OSError:
    check("ws client round-trips CDP call (fragmented + ping/pong)", True, "localhost socket unavailable; skipped")
check("ws fake server really ran to completion (no silent skip)", _c42_server_ran["ok"], str(_c42_got)[:160])
# session logic on a scripted transport
_c42_sent = []
def _c42_send(sock, payload, opcode=0x1):
    _c42_sent.append(json.loads(payload))
def _c42_read(sock):
    req = _c42_sent[-1]; method = req["method"]
    if method == "Runtime.evaluate":
        expr = req["params"]["expression"]
        if "readyState" in expr: val = "complete"
        elif "data-sylvie-ref" in expr and "querySelectorAll" in expr: val = "e1: button Login #login\ne2: input  #q"
        elif "el.click()" in expr: val = "clicked button: Login"
        elif "innerText" in expr and "querySelector" not in expr: val = "page text here"
        elif "JSON.stringify" in expr: val = json.dumps({"t": "Ex", "u": "https://example.com/"})
        else: val = "filled input: x"
        return json.dumps({"id": req["id"], "result": {"result": {"type": "string", "value": val}}}).encode()
    if method == "Page.captureScreenshot":
        return json.dumps({"id": req["id"], "result": {"data": "QUJD"}}).encode()
    return json.dumps({"id": req["id"], "result": {}}).encode()
_orig_send42, _orig_read42, _orig_ensure42 = agent._ws_send_frame, agent._ws_read_message, agent._browser_ensure
agent._ws_send_frame, agent._ws_read_message = _c42_send, _c42_read
agent._browser_ensure = lambda: agent._BROWSER_SESSION
agent._BROWSER_SESSION["sock"] = object(); agent._BROWSER_SESSION["next_id"] = 1; agent._BROWSER_SESSION["proc"] = object()
try:
    _r = agent.run_browser({"action": "open", "url": "https://example.com"})
    check("browser open navigates and reports title", _r["ok"] and "title: Ex" in _r["output"], str(_r)[:160])
    _r = agent.run_browser({"action": "snapshot"})
    check("browser snapshot lists refs", _r["ok"] and "e1: button" in _r["output"], str(_r)[:160])
    _r = agent.run_browser({"action": "click", "selector": "@e1"})
    check("browser click via ref", _r["ok"] and "clicked button" in _r["output"], str(_r)[:160])
    _r = agent.run_browser({"action": "fill", "selector": "@e2", "text": 'he"llo; evil()'})
    _filljs = _c42_sent[-1]["params"]["expression"]
    check("browser fill JSON-escapes the text", _r["ok"] and ('he"llo; evil()' not in _filljs) and ("he" + chr(92) + '"llo' in _filljs), _filljs[:200])
    _r = agent.run_browser({"action": "text"})
    check("browser text returns innerText", _r["ok"] and _r["output"] == "page text here", str(_r)[:120])
    _r = agent.run_browser({"action": "shot"})
    check("browser shot returns base64 payload", _r["ok"] and _r.get("content_b64") == "QUJD" and _r.get("file_name") == "browser.png", str(_r)[:160])
    _r = agent.run_browser({"action": "open", "url": "javascript:alert(1)"})
    check("browser open rejects javascript urls", not _r["ok"], str(_r)[:120])
finally:
    agent._ws_send_frame, agent._ws_read_message, agent._browser_ensure = _orig_send42, _orig_read42, _orig_ensure42
    agent._BROWSER_SESSION["sock"] = None; agent._BROWSER_SESSION["proc"] = None
check("cron job payload rejects browser kind",
      not agent.execute_job({"kind": "cron", "action": "add", "name": "bad42",
                             "schedule": {"kind": "every", "everySec": 60},
                             "payload": {"type": "job", "kind": "browser"}})["ok"],
      "interactive browser sessions must not be schedulable")

# Cycle 43: plan resume after a simulated agent restart (fresh
# module instance over the same workspace checkpoint files).
_orig_term43 = agent.run_term
agent.run_term = lambda cmd: agent._err("boom43")
try:
    _r43 = agent.execute_job({"kind": "plan", "action": "run", "name": "restart43",
                              "steps": [{"kind": "ls", "path": "."}, {"kind": "term", "cmd": "uptime"}]})
    import re as _re43
    _m43 = _re43.search(r"plan-\S+", _r43.get("output") or "")
    _pid43 = _m43.group(0).rstrip("):,") if _m43 else ""
    check("plan pauses at the failing step", bool(_pid43) and "failed" in (_r43.get("output") or ""), str(_r43)[:160])
finally:
    agent.run_term = _orig_term43
_fresh43 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(_fresh43)
_r43 = _fresh43.execute_job({"kind": "plan", "action": "resume", "planId": _pid43})
check("plan resumes after module restart", _r43["ok"] and "done" in _r43["output"].lower(), str(_r43)[:200])
_st43 = _fresh43.execute_job({"kind": "plan", "action": "status", "planId": _pid43})
check("resumed plan reaches done state", _st43["ok"] and "done" in _st43["output"].lower(), str(_st43)[:200])

# Cycle 44: YAML block scalars in skill frontmatter (folded `>` /
# literal `|`), plain-scalar continuations, and the vendored
# pr-design-doc description surviving the skills-list render.
_m44 = agent._parse_skill_frontmatter("---\nname: a\ndescription: >\n  folded one\n  folded two\n---\nbody")
check("folded description parses to prose", _m44.get("description") == "folded one folded two", str(_m44))
_m44 = agent._parse_skill_frontmatter("---\nname: a\ndescription: |\n  line one\n  - dash kept\n---\nbody")
check("literal description keeps lines", _m44.get("description") == "line one\n- dash kept", str(_m44))
_m44 = agent._parse_skill_frontmatter("---\nname: a\ndescription: first\n  second\n---\nbody")
check("plain continuation joins", _m44.get("description") == "first second", str(_m44))
_sk44 = agent.execute_job({"kind": "skills", "action": "list"})
check("skills list shows real pr-design-doc description",
      _sk44["ok"] and "self-contained HTML design doc" in _sk44["output"], str(_sk44)[:200])

# Cycle 59: journal log scrubbing redacts token-shaped substrings.
_scrubbed59 = agent.scrub_secrets(
    "Bearer " + "x" * 12 + " bot" + "123456:" + "B" * 32 + " ghp_" + "A" * 24 + " ok")
check("log scrubber redacts tokens", "[REDACTED]" in _scrubbed59 and "ok" in _scrubbed59
      and "ghp_" not in _scrubbed59 and "Bearer" not in _scrubbed59, _scrubbed59[:160])
check("log scrubber leaves plain text alone",
      agent.scrub_secrets("agent poll ok version 1.14.0") == "agent poll ok version 1.14.0")

# Cycle 60: ChaCha20 interop vector (same OpenSSL-derived anchor as the
# JS suite in test/test_security_hardening.mjs) + seal/state checks.
_ct60 = agent._chacha20_crypt(
    bytes(range(32)), bytes.fromhex("000000000000004a00000000"),
    b"Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.").hex()
check("chacha20 matches openssl vector (JS interop anchor)",
      _ct60 == "e3647a29ded31528ef56bac70f7a7ac3b735c7444da42d99823ef9938c8ebfdcf05bb71a822c62981aa1ea608f47933f2ed755b62d9312ae72037674f3e93e244c2328d32f75bcc15bb7574fde0c6fcdf87b7aa25b5972970c2ae6cced86a10be9496fc61c407dfdc01510ed8f4eb35d0d62",
      _ct60[:80])
_s60 = agent.seal_text("e2e-py-secret-60", "sealed hello 60")
check("seal roundtrip", agent.unseal_text("e2e-py-secret-60", _s60) == "sealed hello 60")
check("seal tamper rejected", agent.unseal_text("e2e-py-secret-60", _s60[:-2] + "AA") is None)
check("seal wrong key rejected", agent.unseal_text("other-secret-60", _s60) is None)
check("seal json roundtrip",
      agent.unseal_json("k60", agent.seal_json("k60", {"jobId": "j60", "output": "x60"})) == {"jobId": "j60", "output": "x60"})

# Cycle 60: agent state files sealed at rest when a secret is set,
# legacy plaintext still loads when it is not.
agent.STATE_SECRET = "cycle60-state-secret"
try:
    agent._cron_save({"jobs": [{"id": "c60", "payload": {"type": "prompt", "text": "STATESECRET60-MARKER"}}],
                     "log": [], "pendingNotes": [], "counter": 1})
    _raw60 = agent._cron_path().read_text(encoding="utf-8")
    check("cron state sealed at rest",
          _raw60.startswith("sealed:v1:") and "STATESECRET60-MARKER" not in _raw60, _raw60[:80])
    check("cron state loads sealed",
          agent._cron_load()["jobs"][0]["payload"]["text"] == "STATESECRET60-MARKER")
    agent._feeds_save({"feeds": [{"url": "https://example.com/feed60", "seen": []}]})
    check("feeds sealed + loads",
          agent._feeds_load()["feeds"][0]["url"].endswith("feed60")
          and "feed60" not in (agent.WORKSPACE / "feeds.json").read_text(encoding="utf-8"))
    agent._plan_save({"id": "plan60", "steps": [{"cmd": "echo PLANSECRET60"}], "cursor": 0, "results": []})
    check("plan sealed + loads",
          "PLANSECRET60" not in agent._plan_path("plan60").read_text(encoding="utf-8")
          and agent._plan_load("plan60")["steps"][0]["cmd"] == "echo PLANSECRET60")
finally:
    agent.STATE_SECRET = ""
agent._cron_save({"jobs": [], "log": [], "pendingNotes": [], "counter": 3})
check("legacy plaintext state loads", agent._cron_load()["counter"] == 3)

# Cycle 61: pure-Python ChaCha20 must match the vector even when the
# native accelerator is present (fallback correctness), padding
# buckets hide exact sizes, and poll jitter stays in bounds.
check("pure fallback chacha20 matches openssl vector",
      agent._chacha20_crypt_pure(bytes(range(32)), bytes.fromhex("000000000000004a00000000"),
          b"Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.").hex()
      == "e3647a29ded31528ef56bac70f7a7ac3b735c7444da42d99823ef9938c8ebfdcf05bb71a822c62981aa1ea608f47933f2ed755b62d9312ae72037674f3e93e244c2328d32f75bcc15bb7574fde0c6fcdf87b7aa25b5972970c2ae6cced86a10be9496fc61c407dfdc01510ed8f4eb35d0d62")
import base64 as _b64_61
_s61a = agent.seal_json("pad-secret-61", {"a": 1})
_s61b = agent.seal_json("pad-secret-61", {"b": 22})
_ct_len61 = lambda s: len(_b64_61.b64decode(s.split(":")[-1]))
check("seal_json pads small payloads to the 256 bucket",
      _ct_len61(_s61a) == 256 and _ct_len61(_s61b) == 256)
check("seal_json 300-char payload pads to 512",
      _ct_len61(agent.seal_json("pad-secret-61", {"d": "x" * 300})) == 512)
check("padded seal_json roundtrips",
      agent.unseal_json("pad-secret-61", _s61a) == {"a": 1})
_lo61, _hi61 = agent.POLL_INTERVAL * 0.75, agent.POLL_INTERVAL * 1.25
check("poll jitter stays within +/-25% bounds",
      all(_lo61 - 1e-9 <= agent._poll_sleep() <= _hi61 + 1e-9 for _ in range(60)))

# ── Cycle 64: egress manager (pure logic, no network) ─────────────
_eg_saved_env = {k: os.environ.get(k) for k in (
    "SYLVIE_EGRESS_PROXIES", "SYLVIE_EGRESS_ROTATE_SEC",
    "SYLVIE_EGRESS_BLOCK_IPS", "SYLVIE_EGRESS_TOR_CONTROL",
    "SYLVIE_EGRESS_ROTATE_CMD")}
for _k in _eg_saved_env:
    os.environ.pop(_k, None)

check("egress parse json ip", agent._egress_parse_ip('{"ip":"1.2.3.4"}') == "1.2.3.4")
check("egress parse plain ip", agent._egress_parse_ip("your ip is 5.6.7.8 ok") == "5.6.7.8")
check("egress parse ipv6", agent._egress_parse_ip('{"ip":"2001:db8::1"}') == "2001:db8::1")
check("egress parse garbage", agent._egress_parse_ip("no address here") is None)
check("egress name marker tor-exit", agent._egress_name_suspicious("node7.tor-exit.example"))
check("egress name benign", not agent._egress_name_suspicious("mail.google.com"))
check("egress name victor not tor", not agent._egress_name_suspicious("victor.example.com"))
check("egress private ip suspicious", agent._egress_ip_suspicious("192.168.1.1"))
check("egress doc-range ip suspicious", agent._egress_ip_suspicious("203.0.113.7"))
check("egress garbage ip suspicious", agent._egress_ip_suspicious("not-an-ip"))
os.environ["SYLVIE_EGRESS_BLOCK_IPS"] = "198.51.100.0/24"
check("egress blocklisted cidr suspicious", agent._egress_ip_suspicious("198.51.100.9"))
os.environ.pop("SYLVIE_EGRESS_BLOCK_IPS", None)

check("egress rotate default 300", agent._egress_rotate_sec() == 300)
os.environ["SYLVIE_EGRESS_ROTATE_SEC"] = "10"
check("egress rotate clamped low", agent._egress_rotate_sec() == 60)
os.environ["SYLVIE_EGRESS_ROTATE_SEC"] = "99999"
check("egress rotate clamped high", agent._egress_rotate_sec() == 3600)
os.environ["SYLVIE_EGRESS_ROTATE_SEC"] = "abc"
check("egress rotate junk -> 300", agent._egress_rotate_sec() == 300)
os.environ.pop("SYLVIE_EGRESS_ROTATE_SEC", None)

os.environ["SYLVIE_EGRESS_PROXIES"] = " http://a:1 , http://b:2,http://a:1,"
check("egress candidates dedupe+trim",
      agent._egress_candidates() == ["http://a:1", "http://b:2"])
check("egress mech proxy-pool", agent._egress_mechanism() == "proxy-pool")
os.environ.pop("SYLVIE_EGRESS_PROXIES", None)
os.environ["SYLVIE_EGRESS_TOR_CONTROL"] = "127.0.0.1:9051"
check("egress mech tor", agent._egress_mechanism() == "tor")
os.environ.pop("SYLVIE_EGRESS_TOR_CONTROL", None)
os.environ["SYLVIE_EGRESS_ROTATE_CMD"] = "true"
check("egress mech hook", agent._egress_mechanism() == "hook")
os.environ.pop("SYLVIE_EGRESS_ROTATE_CMD", None)
check("egress mech direct default", agent._egress_mechanism() == "direct")

check("telegram host web", agent._is_telegram_host("web.telegram.org"))
check("telegram host bare", agent._is_telegram_host("telegram.org"))
check("telegram host t.me", agent._is_telegram_host("t.me"))
check("telegram host case", agent._is_telegram_host("WEB.Telegram.ORG"))
check("telegram host suffix trap", not agent._is_telegram_host("eviltelegram.org"))
check("telegram host subdomain trap", not agent._is_telegram_host("telegram.org.evil.com"))

check("classify telegram browse",
      agent._egress_classify({"kind": "browse", "url": "https://web.telegram.org/k/"}) == "telegram")
check("classify pentest browse",
      agent._egress_classify({"kind": "browse", "url": "https://example.com/"}) == "pentest")
check("classify telegram term",
      agent._egress_classify({"kind": "term", "cmd": "curl https://t.me/s/x"}) == "telegram")
check("classify pentest term",
      agent._egress_classify({"kind": "term", "cmd": "curl https://example.com"}) == "pentest")
check("classify local ls", agent._egress_classify({"kind": "ls"}) == "local")
check("classify egress job local",
      agent._egress_classify({"kind": "egress", "action": "status"}) == "local")

agent._EGRESS["tgFail"] = 0
agent._EGRESS["tgBlockedAt"] = 0.0
check("tg trigger idle", not agent._egress_tg_triggered())
agent._egress_note_result("telegram", {"ok": False, "error": "HTTP 429 Too Many Requests", "output": ""})
check("tg 429 sets blocked+fail",
      agent._EGRESS["tgFail"] == 1 and agent._EGRESS["tgBlockedAt"] > 0)
check("tg trigger after block", agent._egress_tg_triggered())
agent._egress_note_result("pentest", {"ok": False, "error": "HTTP 403", "output": ""})
check("pentest result does not touch tg", agent._EGRESS["tgFail"] == 1)
agent._egress_note_result("telegram", {"ok": True, "output": "ok"})
check("tg success resets fail", agent._EGRESS["tgFail"] == 0)
agent._EGRESS["tgFail"] = 3
check("tg trigger at 3 fails", agent._egress_tg_triggered())
agent._EGRESS["tgFail"] = 0
agent._EGRESS["tgBlockedAt"] = 0.0

_prev_active = agent._EGRESS_ACTIVE_PROXY
agent._EGRESS_ACTIVE_PROXY = "127.0.0.1:8118"
check("proxy flag adds scheme", agent._egress_proxy_flag() == "--proxy-server=http://127.0.0.1:8118")
agent._EGRESS_ACTIVE_PROXY = "http://127.0.0.1:8118"
check("proxy flag keeps scheme", agent._egress_proxy_flag() == "--proxy-server=http://127.0.0.1:8118")
agent._EGRESS_ACTIVE_PROXY = None
check("proxy flag none", agent._egress_proxy_flag() is None)
agent._EGRESS_ACTIVE_PROXY = _prev_active

_envp = agent._scrubbed_env()
check("scrubbed env has no token", "SYLVIE_AGENT_TOKEN" not in _envp)
agent._EGRESS_ACTIVE_PROXY = "http://127.0.0.1:9"
_envp2 = agent._scrubbed_env()
check("scrubbed env carries egress proxy",
      _envp2.get("https_proxy") == "http://127.0.0.1:9" and "SYLVIE_AGENT_TOKEN" not in _envp2)
agent._EGRESS_ACTIVE_PROXY = _prev_active

check("egress status direct", agent._egress_status().startswith("mech=direct"))
_res_eg = agent.run_egress({"action": "status"})
check("run_egress status ok", _res_eg["ok"] and "mech=" in _res_eg["output"], str(_res_eg))
check("egress jobhandler wired", "egress" in agent.JOB_HANDLERS)

# All-quarantined pool must reset instead of pinning dead exits.
os.environ["SYLVIE_EGRESS_PROXIES"] = "http://a:1,http://b:2"
_orig_probe_health = agent._egress_probe_health
agent._egress_probe_health = lambda proxy: None
agent._EGRESS["quarantine"] = {"http://a:1", "http://b:2"}
agent._EGRESS["pentestIndex"] = 0
agent._egress_rotate_now("pentest")
check("egress all-quarantined resets", len(agent._EGRESS["quarantine"]) == 0)
agent._egress_probe_health = _orig_probe_health
os.environ.pop("SYLVIE_EGRESS_PROXIES", None)

for _k, _v in _eg_saved_env.items():
    if _v is None:
        os.environ.pop(_k, None)
    else:
        os.environ[_k] = _v


# ── Cycle 65: professional egress (scoring, jitter, pins, autopool, socks5) ──
import time as _time65
_eg65_saved = {k: os.environ.get(k) for k in (
    "SYLVIE_EGRESS_PROXIES", "SYLVIE_EGRESS_AUTOPOOL_URLS", "SYLVIE_EGRESS_ROTATE_SEC")}
for _k in _eg65_saved:
    os.environ.pop(_k, None)
_orig_susp = agent._egress_ip_suspicious
_orig_probe = agent._egress_probe

agent._egress_ip_suspicious = lambda ip: False
_jit = [agent._egress_next_rotate_delay() for _ in range(60)]
check("egress jitter within 240..375", all(240 <= j <= 375 for j in _jit), str(_jit[:5]))

os.environ["SYLVIE_EGRESS_PROXIES"] = "http://a:1,http://b:2,http://c:3"
agent._EGRESS["quarantine"] = set()
agent._EGRESS["probes"] = {}
agent._EGRESS["pentestIndex"] = 0
agent._EGRESS["directIp"] = "9.9.9.9"
_probe_map = {"http://a:1": ("1.1.1.1", 800), "http://b:2": ("2.2.2.2", 900), "http://c:3": ("3.3.3.3", 100)}
agent._egress_probe = lambda proxy, *a: _probe_map.get(proxy, (None, -1))
agent._EGRESS["pins"] = {}
agent._egress_rotate_now("pentest", "test")
check("egress scoring picks fastest",
      agent._EGRESS["pentestIndex"] == 2 and agent._EGRESS["ip"] == "3.3.3.3", str(agent._EGRESS["pentestIndex"]))
check("egress ewma recorded", (agent._EGRESS["probes"]["http://c:3"].get("ewma") or -1) == 100)
check("egress rotation counters", agent._EGRESS["rotations"] >= 1 and agent._EGRESS["lastReason"] == "test")

agent._egress_probe = lambda proxy, *a: ("9.9.9.9", 50)
check("egress transparent proxy rejected", agent._egress_probe_health("http://a:1") is None)

agent._egress_probe = lambda proxy, *a: ("4.4.4.4", 100)
agent._EGRESS["quarantine"] = set()
agent._EGRESS["pentestIndex"] = 0
agent._EGRESS["nextRotateAt"] = _time65.time() + 10000
agent._EGRESS["forceRotate"] = None
agent._EGRESS["pentestFail"] = 0
agent._EGRESS["pins"] = {}
agent._egress_ensure("pentest", "alpha.example")
_pinned_a = agent._EGRESS_ACTIVE_PROXY
agent._EGRESS["pentestIndex"] = 1
agent._egress_ensure("pentest", "alpha.example")
check("egress pin sticky per host", agent._EGRESS_ACTIVE_PROXY == _pinned_a == "http://a:1")
agent._egress_ensure("pentest", "beta.example")
check("egress new host follows class index", agent._EGRESS_ACTIVE_PROXY == "http://b:2")
check("egress pins recorded", set(agent._EGRESS["pins"]) == {"alpha.example", "beta.example"})

agent._EGRESS["pins"] = {"alpha.example": {"proxy": "http://a:1", "exp": _time65.time() + 999}}
agent._egress_probe = lambda proxy, *a: (None, -1)
agent._egress_probe_health("http://a:1")
agent._egress_probe_health("http://a:1")
check("egress quarantine drops pins",
      "alpha.example" not in agent._EGRESS["pins"] and "http://a:1" in agent._EGRESS["quarantine"])

agent._EGRESS["pentestFail"] = 0
agent._EGRESS["forceRotate"] = None
agent._egress_note_result("pentest", {"ok": False, "error": "curl: (22) 403", "output": ""})
check("pentest block signal forces rotate",
      agent._EGRESS["forceRotate"] == "block" and agent._EGRESS["pentestFail"] == 1)
agent._EGRESS["forceRotate"] = None
agent._egress_note_result("pentest", {"ok": True, "output": "ok"})
check("pentest success resets fails", agent._EGRESS["pentestFail"] == 0)

_st65 = agent._egress_status()
check("egress status pool fields", "mech=pool" in _st65 and "rotN=" in _st65 and "pins=" in _st65 and len(_st65) <= 240, _st65)

agent._egress_probe = _orig_probe
agent._egress_ip_suspicious = _orig_susp
agent._EGRESS["directIp"] = None
agent._EGRESS["pins"] = {}
agent._EGRESS["probes"] = {}
agent._EGRESS["quarantine"] = set()
agent._EGRESS["forceRotate"] = None
agent._EGRESS["pentestFail"] = 0
os.environ.pop("SYLVIE_EGRESS_PROXIES", None)

_txt65 = "\n".join([
    "http://1.2.3.4:8080", "5.6.7.8:3128", "socks5://9.9.9.9:1080",
    "# comment", "garbage", "http://999.1.1.1:80", "1.1.1.1:0",
    "1.1.1.1:70000", "user:pass@2.2.2.2:80", "example.com:8080",
    "https://3.3.3.3:8443/path", "5.6.7.8:3128",
])
check("autopool parse strict",
      agent._egress_parse_proxy_lines(_txt65) == [
          "http://1.2.3.4:8080", "http://5.6.7.8:3128", "socks5://9.9.9.9:1080"],
      str(agent._egress_parse_proxy_lines(_txt65)))
check("autopool urls unset empty", agent._egress_autopool_urls() == [])
os.environ["SYLVIE_EGRESS_AUTOPOOL_URLS"] = "default"
check("autopool urls default", len(agent._egress_autopool_urls()) == 2)

class _FakeSock65:
    def __init__(self, data):
        self.buf = data
        self.sent = b""
    def sendall(self, data):
        self.sent += data
    def recv(self, n):
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

def _socks_trial(data, cfg):
    fs = _FakeSock65(data)
    try:
        agent._socks5_handshake(fs, cfg)
        return True, fs.sent
    except Exception:
        return False, fs.sent

_connresp = bytes([5, 0, 0, 1, 1, 2, 3, 4, 0, 80])
_ok1, _sent1 = _socks_trial(bytes([5, 0]) + _connresp, {"host": "93.184.216.34", "port": 8080, "user": "", "pass": ""})
check("socks5 noauth ipv4 connect", _ok1 and _sent1[6] == 1, str(list(_sent1[:10])))
_ok2, _sent2 = _socks_trial(bytes([5, 0]) + _connresp, {"host": "example.com", "port": 443, "user": "", "pass": ""})
check("socks5 domain connect", _ok2 and _sent2[6] == 3 and b"example.com" in _sent2)
_ok3, _sent3 = _socks_trial(bytes([5, 2, 1, 0]) + _connresp, {"host": "10.0.0.1", "port": 1080, "user": "u1", "pass": "p1"})
check("socks5 auth connect", _ok3 and b"u1" in _sent3)
_ok4, _ = _socks_trial(bytes([5, 2, 1, 1]), {"host": "10.0.0.1", "port": 1080, "user": "u1", "pass": "bad"})
check("socks5 auth failure raises", not _ok4)
_ok5, _ = _socks_trial(bytes([5, 0, 5, 1, 0, 1, 0, 0, 0, 0, 0, 0]), {"host": "10.0.0.1", "port": 1080, "user": "", "pass": ""})
check("socks5 connect refused raises", not _ok5)
check("socks5 parse cfg", agent._egress_parse_socks("socks5://u:p@h1.example:1080") == {"host": "h1.example", "port": 1080, "user": "u", "pass": "p"})
check("socks5 parse rejects http", agent._egress_parse_socks("http://h1:80") is None)

class _FakeResp65:
    def __enter__(self):
        return self
    def __exit__(self, *a):
        return False
    def read(self, n=-1):
        return _txt65.encode()

class _FakeOpener65:
    def open(self, req, timeout=None):
        return _FakeResp65()

_orig_opener = agent._egress_opener
_orig_health = agent._egress_probe_health
agent._egress_opener = lambda proxy: _FakeOpener65()
def _fake_health(proxy, timeout=6):
    return "7.7.7.7" if proxy == "socks5://9.9.9.9:1080" else None
agent._egress_probe_health = _fake_health
agent._EGRESS["autoPool"] = []
agent._EGRESS["lastHarvest"] = 0.0
agent._EGRESS["quarantine"] = set()
_added65 = agent._egress_harvest()
check("autopool harvest adds healthy only",
      _added65 == 1 and agent._EGRESS["autoPool"] == ["socks5://9.9.9.9:1080"], str(agent._EGRESS["autoPool"]))
check("autopool harvest throttled", agent._egress_harvest() == 0)
agent._egress_opener = _orig_opener
agent._egress_probe_health = _orig_health
agent._EGRESS["autoPool"] = []
agent._EGRESS["lastHarvest"] = 0.0
os.environ.pop("SYLVIE_EGRESS_AUTOPOOL_URLS", None)

for _k, _v in _eg65_saved.items():
    if _v is None:
        os.environ.pop(_k, None)
    else:
        os.environ[_k] = _v

# --- Self-hosted Piper TTS + whisper.cpp STT engine tests ---
import hashlib as _hashlib
_ve_mod = agent._load_voice_engine_module()
check("voice normalize folds arabic & expands symbols",
      "سلام" in _ve_mod.normalize_tts_text("<b>سلام كة ي</b> 50% و Docker! https://example.com")
      and "که ی" in _ve_mod.normalize_tts_text("<b>سلام كة ي</b> 50% و Docker! https://example.com")
      and "درصد" in _ve_mod.normalize_tts_text("50%")
      and "داکر" in _ve_mod.normalize_tts_text("تست Docker")
      and "example.com" not in _ve_mod.normalize_tts_text("ببین https://example.com"))
check("voice normalize preserves ZWNJ & removes zwsp",
      "\u200c" in _ve_mod.normalize_tts_text("می\u200cروم")
      and "\u200b" not in _ve_mod.normalize_tts_text("تست\u200bپاک"))
check("voice split chunks respects max_chars",
      all(len(c) <= 45 for c in _ve_mod.split_tts_chunks("جمله اول. جمله دوم کوتاه است. جمله سوم هم اینجا آمده است.", max_chars=45))
      and len(_ve_mod.split_tts_chunks("جمله اول. جمله دوم کوتاه است. جمله سوم هم اینجا آمده است.", max_chars=45)) >= 2)
check("voice hallucination cleaner filters boilerplate",
      _ve_mod.clean_whisper_transcript("[Music]\nسلام دنیا\nلطفا کانال را سابسکرایب کنید\nAmara.org") == "سلام دنیا")

import stat as _stat
import wave as _wave

_vtmp = Path(tempfile.mkdtemp(prefix="sylvie-voice-test-"))
_vbin = _vtmp / "bin"
_vbin.mkdir(parents=True, exist_ok=True)
_fake_piper = _vbin / "piper"
_fake_piper.write_text(
    "#!/usr/bin/env python3\n"
    "import sys, wave\n"
    "out = sys.argv[sys.argv.index('--output_file') + 1]\n"
    "_txt = sys.stdin.read()\n"
    "with wave.open(out, 'wb') as w:\n"
    "    w.setnchannels(1); w.setsampwidth(2); w.setframerate(22050)\n"
    "    w.writeframes(b'\\x01\\x00' * 4410)\n",
    encoding="utf-8",
)
_fake_piper.chmod(_fake_piper.stat().st_mode | _stat.S_IXUSR)

_fake_ffmpeg = _vbin / "ffmpeg"
_fake_ffmpeg.write_text(
    "#!/usr/bin/env python3\n"
    "import sys, wave\n"
    "out = sys.argv[-1]\n"
    "if out.endswith('.wav'):\n"
    "    with wave.open(out, 'wb') as w:\n"
    "        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)\n"
    "        w.writeframes(b'\\x02\\x00' * 1600)\n"
    "else:\n"
    "    open(out, 'wb').write(b'OggS' + b'\\x00' * 120)\n",
    encoding="utf-8",
)
_fake_ffmpeg.chmod(_fake_ffmpeg.stat().st_mode | _stat.S_IXUSR)

_fake_whisper = _vbin / "whisper-cli"
_fake_whisper.write_text(
    "#!/usr/bin/env python3\n"
    "import sys\n"
    "pref = sys.argv[sys.argv.index('-of') + 1]\n"
    "open(pref + '.txt', 'w', encoding='utf-8').write('[Music]\\nسلام تست ویسپر\\n')\n",
    encoding="utf-8",
)
_fake_whisper.chmod(_fake_whisper.stat().st_mode | _stat.S_IXUSR)

_vws = _vtmp / "ws"
(_vws / ".sylvie-voice" / "piper").mkdir(parents=True, exist_ok=True)
(_vws / ".sylvie-voice" / "whisper").mkdir(parents=True, exist_ok=True)
(_vws / ".sylvie-voice" / "piper" / "fa_IR-mana-medium.onnx").write_bytes(b"ONNX" * 30000)
(_vws / ".sylvie-voice" / "piper" / "fa_IR-mana-medium.onnx.json").write_text('{"audio":{"sample_rate":22050}}', encoding="utf-8")
(_vws / ".sylvie-voice" / "piper" / "fa_IR-gyro-medium.onnx").write_bytes(b"ONNX" * 30000)
(_vws / ".sylvie-voice" / "piper" / "fa_IR-gyro-medium.onnx.json").write_text('{"audio":{"sample_rate":22050}}', encoding="utf-8")
with open(_vws / ".sylvie-voice" / "whisper" / "ggml-small-q5_1.bin", "wb") as _wf:
    _wf.truncate(11 * 1024 * 1024)

_saved_venv = {k: os.environ.get(k) for k in ("SYLVIE_PIPER_BIN", "SYLVIE_WHISPER_BIN", "SYLVIE_FFMPEG_BIN", "SYLVIE_VOICE_DIR")}
os.environ["SYLVIE_PIPER_BIN"] = str(_fake_piper)
os.environ["SYLVIE_WHISPER_BIN"] = str(_fake_whisper)
os.environ["SYLVIE_FFMPEG_BIN"] = str(_fake_ffmpeg)
os.environ["SYLVIE_VOICE_DIR"] = str(_vws / ".sylvie-voice")

_eng = _ve_mod.VoiceEngine(_vws)
_vst = _eng.status()
check("voice status detects ready stack",
      _vst["piper"] and _vst["piperReady"] and _vst["whisper"] and _vst["whisperReady"] and _vst["ffmpeg"], str(_vst))
check("resolve default voice fa -> mana female",
      _eng.resolve_voice("auto", "سلام دوستان") == ("fa_IR-mana-medium", False))
check("resolve english -> hfc_female",
      _eng.resolve_voice("auto", "Hello world") == ("en_US-hfc_female-medium", False))
check("resolve gyro-female sets pitch flag",
      _eng.resolve_voice("gyro-female", "سلام") == ("fa_IR-gyro-medium", True))

_tts_res = _eng.synthesize("سلام دنیا، تست با ۱۰۰ درصد!", voice="mana", speed=1.1, output_format="ogg")
check("voice synthesize returns valid OggS bytes",
      _tts_res.get("ok") is True and _tts_res.get("bytes", b"").startswith(b"OggS") and _tts_res.get("mime") == "audio/ogg",
      str({k: v for k, v in _tts_res.items() if k != "bytes"}))

_stt_res = _eng.transcribe(b"OggS" + b"\x00" * 100, file_name="voice.ogg", language="fa")
check("voice transcribe cleans hallucination and returns text",
      _stt_res.get("ok") is True and _stt_res.get("text") == "سلام تست ویسپر", str(_stt_res))

_orig_ws_v = agent.WORKSPACE
_orig_ve_cache = agent._VOICE_ENGINE
agent.WORKSPACE = _vws
agent._VOICE_ENGINE = _eng
check("egress classifies voice jobs as local",
      agent._egress_classify({"kind": "tts"}) == "local"
      and agent._egress_classify({"kind": "stt"}) == "local"
      and agent._egress_classify({"kind": "voice"}) == "local")

_jtts = agent.execute_job({"id": "jt1", "kind": "tts", "text": "سلام تست رله", "voice": "mana", "format": "ogg"})
check("agent run_tts_job returns base64 OGG & duration meta",
      _jtts.get("ok") is True and base64.b64decode(_jtts.get("content_b64", "")).startswith(b"OggS")
      and isinstance(_jtts.get("meta", {}).get("duration"), int),
      str({k: v for k, v in _jtts.items() if k != "content_b64"}))

_raw_audio = b"OggS" + b"\x11" * 200
_raw_b64 = base64.b64encode(_raw_audio).decode()
_jstt_inline = agent.execute_job({"id": "js1", "kind": "stt", "audioB64": _raw_b64, "fileName": "voice.ogg"})
check("agent run_stt_job handles inline b64",
      _jstt_inline.get("ok") is True and _jstt_inline.get("output") == "سلام تست ویسپر", str(_jstt_inline))

# Blob chunked fetch + sha256 verification test
_orig_http_json = agent.http_json
_b64_c0 = base64.b64encode(_raw_audio[:100]).decode()
_b64_c1 = base64.b64encode(_raw_audio[100:]).decode()
_blob_sha = _hashlib.sha256(_raw_audio).hexdigest()
def _fake_blob_http(method, path, payload=None, timeout=20):
    if "chunk=0" in path:
        return {"ok": True, "chunkIndex": 0, "totalChunks": 2, "chunkB64": _b64_c0, "sha256": _blob_sha}
    if "chunk=1" in path:
        return {"ok": True, "chunkIndex": 1, "totalChunks": 2, "chunkB64": _b64_c1, "sha256": _blob_sha}
    return {"ok": False}
agent.http_json = _fake_blob_http
_jstt_blob = agent.execute_job({"id": "js2", "kind": "stt", "blobId": "blob-abc", "fileName": "video_note.mp4"})
check("agent run_stt_job reassembles chunked blob & verifies sha256",
      _jstt_blob.get("ok") is True and _jstt_blob.get("output") == "سلام تست ویسپر", str(_jstt_blob))
agent.http_json = _orig_http_json

_jvoice = agent.execute_job({"id": "jv1", "kind": "voice", "action": "status"})
check("agent run_voice_job status reports installed voices",
      _jvoice.get("ok") is True and "fa_IR-mana-medium" in _jvoice.get("output", ""), str(_jvoice))

agent.WORKSPACE = _orig_ws_v
agent._VOICE_ENGINE = _orig_ve_cache
for _k, _v in _saved_venv.items():
    if _v is None:
        os.environ.pop(_k, None)
    else:
        os.environ[_k] = _v
import shutil as _shutil
_shutil.rmtree(_vtmp, ignore_errors=True)

# --- Cycle 80: userbot (MTProto) manager with a fake Telethon client ---
import types as _types80
import userbot as _ub80mod


class SessionPasswordNeededError(Exception):
    pass


class _FakeUbClient:
    def __init__(self, path, aid, ah):
        self.path, self.aid, self.ah = path, aid, ah
        self.sent, self.edited, self.deleted, self.files, self.actions = [], [], [], [], []
        self._mid = 700
        self._authorized = False
        self._need_pw = False
        self.raw_calls = []
        self._self_user100 = []
        self._mb_entity_cache = _types80.SimpleNamespace(
            set_self_user=lambda *a, **k: self._self_user100.append(a))

    def add_event_handler(self, fn, ev):
        pass

    async def connect(self):
        pass

    async def is_user_authorized(self):
        return self._authorized

    async def get_me(self):
        # Cycle 99: mirror real Telethon — None while unauthorized
        # (the old fake always returned a user, which go_start's
        # new authorized-probe would misread as already logged in)
        if not self._authorized:
            return None
        return _types80.SimpleNamespace(id=555001, username="sylvieowner")

    async def get_entity(self, cand):
        return ("entity", cand)

    async def send_message(self, ent, text, parse_mode=None, reply_to=None):
        self._mid += 1
        self.sent.append((ent, text, parse_mode, reply_to))
        return _types80.SimpleNamespace(id=self._mid)

    async def send_file(self, ent, data, caption=None, parse_mode=None, reply_to=None):
        self._mid += 1
        self.files.append((ent, data, caption, getattr(data, "name", None)))
        return _types80.SimpleNamespace(id=self._mid)

    async def edit_message(self, ent, mid, text, parse_mode=None):
        self.edited.append((ent, mid, text))
        return _types80.SimpleNamespace(id=mid)

    async def delete_messages(self, ent, mids):
        self.deleted.append((ent, list(mids)))

    def action(self, ent, name):
        import contextlib as _ctx80

        @_ctx80.asynccontextmanager
        async def _cm():
            self.actions.append((ent, name))

            yield None

        return _cm()

    async def send_code_request(self, phone):
        self._phone = phone
        return _types80.SimpleNamespace(phone_code_hash="h")

    async def sign_in(self, phone=None, code=None, password=None, phone_code_hash=None):
        if password is not None:
            self._authorized = True
            return _types80.SimpleNamespace(id=555001, username="sylvieowner")
        if self._need_pw:
            raise SessionPasswordNeededError("2fa")
        self._authorized = True
        return _types80.SimpleNamespace(id=555001, username="sylvieowner")

    async def __call__(self, request):
        # Cycle 100: raw TL invoke seam (client(request)).
        kind = getattr(request, "_kind", "?")
        self.raw_calls.append((kind, getattr(request, "args", ()), getattr(request, "kwargs", {})))
        _user100 = _types80.SimpleNamespace(id=555001, username="sylvieowner", bot=False, access_hash=999)
        if kind == "sign_in":
            if self._need_pw:
                raise SessionPasswordNeededError("2fa")
            self._authorized = True
            return _types80.SimpleNamespace(user=_user100)
        if kind == "get_password":
            return _types80.SimpleNamespace(kind="pwd100")
        if kind == "check_password":
            self._authorized = True
            return _types80.SimpleNamespace(user=_user100)
        if kind == "get_state":
            import datetime as _dt100
            return _types80.SimpleNamespace(pts=0, qts=0, date=_dt100.datetime.now(), seq=0)
        if kind == "get_difference":
            return _types80.SimpleNamespace(state=_types80.SimpleNamespace(pts=0, qts=0, date=None, seq=0))
        raise RuntimeError("fake client: unhandled raw kind %r" % (kind,))

    async def log_out(self):
        self._authorized = False


# Cycle 100: fake telethon modules for the raw-invoke login path
# (userbot._telethon_tl imports functions/types/password lazily;
# fakes land in sys.modules before any login_step call).
import types as _tlmod100
_ft100 = _tlmod100.ModuleType("telethon")
_ftf100 = _tlmod100.ModuleType("telethon.functions")
_ftt100 = _tlmod100.ModuleType("telethon.types")
_ftp100 = _tlmod100.ModuleType("telethon.password")
class _Req100:
    def __init__(self, kind, args=(), kwargs=None):
        self._kind = kind
        self.args = args
        self.kwargs = kwargs or {}
_ftf100.auth = _tlmod100.SimpleNamespace(
    SignInRequest=lambda *a, **k: _Req100("sign_in", a, k),
    CheckPasswordRequest=lambda *a, **k: _Req100("check_password", a, k))
_ftf100.account = _tlmod100.SimpleNamespace(
    GetPasswordRequest=lambda *a, **k: _Req100("get_password", a, k))
_ftf100.updates = _tlmod100.SimpleNamespace(
    GetStateRequest=lambda *a, **k: _Req100("get_state", a, k),
    GetDifferenceRequest=lambda *a, **k: _Req100("get_difference", a, k))
class _AuthSU100:
    pass
_ftt100.auth = _tlmod100.SimpleNamespace(AuthorizationSignUpRequired=_AuthSU100)
_ftp100.compute_check = lambda _pwd100, _pw100: ("secret100", _pw100)
_ft100.functions = _ftf100
_ft100.types = _ftt100
_ft100.password = _ftp100
sys.modules["telethon"] = _ft100
sys.modules["telethon.functions"] = _ftf100
sys.modules["telethon.types"] = _ftt100
sys.modules["telethon.password"] = _ftp100


_fake80 = {}


def _factory80(path, aid, ah):
    c = _FakeUbClient(path, aid, ah)
    _fake80["client"] = c
    return c


os.environ["TELEGRAM_API_ID"] = "123456"
os.environ["TELEGRAM_API_HASH"] = "deadbeefcafe"
_mgr80 = _ub80mod.UserbotManager(str(TMP), client_factory=_factory80)
check("userbot configured with api credentials", _mgr80.configured is True and _mgr80.available is True)
check("userbot start spawns thread", _mgr80.start() is True)
for _ in range(100):
    if _mgr80.client is not None and _mgr80.loop is not None:
        break
    import time as _time80
    _time80.sleep(0.05)
_fake_client80 = _fake80.get("client")
check("userbot fake client created", _fake_client80 is not None)

_mgr80.state["meUsername"] = "sylvieowner"
_ev80 = _types80.SimpleNamespace(
    chat=_types80.SimpleNamespace(id=-100999, title="گروه تست", username=None),
    sender=_types80.SimpleNamespace(id=555001, first_name="امیر", username="sylvieowner"),
    message=_types80.SimpleNamespace(message="سلام @sylvieowner خوبی؟", id=42, reply_to_msg_id=None, file=None),
    is_private=False, is_channel=False, is_group=True, out=False)
_ser80 = _mgr80.serialize_event(_ev80)
check("userbot serialize group mention event",
      _ser80 is not None and _ser80["chatId"] == -100999 and _ser80["chatType"] == "group"
      and _ser80["mentionsOwner"] is True and _ser80["fromId"] == 555001, str(_ser80))
import asyncio as _asyncio80


def _fire80(ev):
    return _asyncio80.run_coroutine_threadsafe(_mgr80._on_event(ev), _mgr80.loop).result(timeout=10)


_fire80(_ev80)
_drained80 = _mgr80.drain_events()
check("userbot event queue drain", len(_drained80) == 1 and _drained80[0]["text"].startswith("سلام"), str(_drained80))

_r80 = _mgr80.send_message(-100999, "<b>سلام</b>")
check("userbot send_message via fake client",
      _r80.get("ok") is True and _fake_client80.sent and _fake_client80.sent[-1][1] == "<b>سلام</b>"
      and _fake_client80.sent[-1][2] == "html", str(_r80))
_r80e = _mgr80.edit_message(-100999, 42, "ویرایش شد")
_ev_echo80 = _types80.SimpleNamespace(
    chat=_types80.SimpleNamespace(id=-100999, title="", username=None),
    sender=_types80.SimpleNamespace(id=555001, first_name="", username="sylvieowner"),
    message=_types80.SimpleNamespace(message="<b>سلام</b>", id=_r80.get("messageId"), reply_to_msg_id=None, file=None),
    is_private=False, is_channel=False, is_group=True, out=True)
check("userbot own-sent echo suppressed (loop prevention)",
      _mgr80.serialize_event(_ev_echo80) is None)
check("userbot edit_message", _r80e.get("ok") is True and _fake_client80.edited[-1][1] == 42, str(_r80e))
_r80d = _mgr80.delete_message(-100999, 42)
check("userbot delete_message", _r80d.get("ok") is True and _fake_client80.deleted[-1][1] == [42], str(_r80d))
import base64 as _b64_80
_r80f = _mgr80.send_file(-100999, _b64_80.b64encode(b"PNGDATA").decode(), "shot.png", caption="کپشن")
check("userbot send_file", _r80f.get("ok") is True and _fake_client80.files[-1][3] == "shot.png", str(_r80f))

_r80l1 = _mgr80.login_step("start", "+989121234567")
check("userbot login start sends code", _r80l1.get("stage") == "code_sent", str(_r80l1))
_fake_client80._need_pw = True
_r80l2 = _mgr80.login_step("code", "54321")
check("userbot login detects 2fa", _r80l2.get("stage") == "password_needed", str(_r80l2))
_r80l3 = _mgr80.login_step("password", "secretpw")
check("userbot login completes with password",
      _r80l3.get("stage") == "logged_in" and _mgr80.state.get("loggedIn") is True, str(_r80l3))

check("userbot job kinds registered",
      all(k in agent.JOB_HANDLERS for k in ("userbot_send", "userbot_edit", "userbot_delete", "userbot_file", "userbot_login")))
check("userbot kinds banned from skill plans",
      all(k in agent._PLAN_FORBIDDEN for k in ("userbot_send", "userbot_edit", "userbot_delete", "userbot_file", "userbot_login")))
agent._USERBOT = _mgr80
agent._USERBOT_TRIED = True
_st80 = agent._userbot_status()
check("poll userbot status piggyback",
      _st80.get("loggedIn") is True and _st80.get("meUsername") == "sylvieowner", str(_st80))
_fire80(_ev80)
_pd80 = agent._userbot_drain()
check("poll userbot events drain", len(_pd80) == 1 and _pd80[0]["chatId"] == -100999, str(_pd80))

# Cycle 81: typing action, reply-to-owner flag, inbound photo download
_r80a = _mgr80.action(-100999, "typing")
check("userbot action typing via fake client",
      _r80a.get("ok") is True and _fake_client80.actions and _fake_client80.actions[-1][1] == "typing", str(_r80a))
check("userbot_action registered + plan-banned",
      "userbot_action" in agent.JOB_HANDLERS and "userbot_action" in agent._PLAN_FORBIDDEN)
_evR80 = _types80.SimpleNamespace(
    chat=_types80.SimpleNamespace(id=-100999, title="", username=None),
    sender=_types80.SimpleNamespace(id=42, first_name="مهمان", username=None),
    message=_types80.SimpleNamespace(message="مرسی!", id=999, reply_to_msg_id=_r80.get("messageId"), file=None),
    is_private=False, is_channel=False, is_group=True, out=False)
_serR80 = _mgr80.serialize_event(_evR80)
check("userbot replyToOwner flag on reply to our sent message",
      _serR80 is not None and _serR80.get("replyToOwner") is True, str(_serR80))


async def _dl80(file=None):
    # real Telethon returns a saved PATH unless file=bytes
    if file is not bytes:
        return "photo_2026.jpg"
    return b"\xff\xd8\xffIMGDATA"


_evM80 = _types80.SimpleNamespace(
    chat=_types80.SimpleNamespace(id=555001, title="", username=None),
    sender=_types80.SimpleNamespace(id=555001, first_name="امیر", username="sylvieowner"),
    message=_types80.SimpleNamespace(message="این عکس رو ببین", id=88, reply_to_msg_id=None, file=None, photo=object()),
    is_private=True, is_channel=False, is_group=False, out=True, download_media=_dl80)
_fire80(_evM80)
_dm80 = _mgr80.drain_events()
check("userbot inbound photo downloaded as media payload",
      len(_dm80) == 1 and _dm80[0].get("mediaKind") == "photo" and bool(_dm80[0].get("mediaB64")), str(_dm80)[:200])

_saved_me80 = _mgr80.state.get("meId")
_mgr80.state["meId"] = None
_fire80(_evM80)
_nm80 = _mgr80.drain_events()
check("userbot never downloads media while own id is unknown",
      len(_nm80) == 1 and not _nm80[0].get("mediaB64"), str(_nm80)[:200])
_mgr80.state["meId"] = _saved_me80

_evSG = _types80.SimpleNamespace(
    chat=_types80.SimpleNamespace(id=-100999, title="", username=None), sender=None, sender_id=42,
    message=_types80.SimpleNamespace(message="hi @sylvieownerX", id=1000, reply_to_msg_id=None, file=None),
    is_private=False, is_channel=True, is_group=True, out=False)
_serSG = _mgr80.serialize_event(_evSG)
check("userbot supergroup is a group, partial @mention ignored",
      _serSG["chatType"] == "group" and _serSG["mentionsOwner"] is False and _serSG["fromId"] == 42, str(_serSG))


async def _get_chat_sg():
    _evLazy.chat = _types80.SimpleNamespace(id=-100999, title="", username=None)


_evLazy = _types80.SimpleNamespace(**dict(vars(_evSG), chat=None, get_chat=_get_chat_sg))
_fire80(_evLazy)
check("userbot fetches uncached chat instead of dropping the message", len(_mgr80.drain_events()) == 1)
agent._USERBOT = None
agent._USERBOT_TRIED = False
agent._USERBOT_LAST_TRY = 0.0

# Cycle 83: a failed userbot import is retried after a throttle window,
# not cached forever (the missing-module deploy bug stayed invisible)
agent._USERBOT_TRIED = True
agent._USERBOT_LAST_TRY = __import__("time").time()
check("userbot manager throttles immediate retry after failure", agent._userbot_manager() is None)
agent._USERBOT_LAST_TRY = 0.0
check("userbot manager retries after the throttle window", agent._userbot_manager() is not None)
agent._USERBOT = None
agent._USERBOT_TRIED = False
agent._USERBOT_LAST_TRY = 0.0

_saved_aid80 = os.environ.pop("TELEGRAM_API_ID", None)
_saved_ah80 = os.environ.pop("TELEGRAM_API_HASH", None)
_mgr_off80 = _ub80mod.UserbotManager(str(TMP))
check("userbot inert without credentials", _mgr_off80.configured is False and _mgr_off80.start() is False)

# Cycle 82: venv re-exec target resolution (service runs system python,
# telethon lives in the venv — the agent must re-exec to import it)
_fake_py82 = TMP / "fake-venv-python"
_fake_py82.write_text("#!/bin/sh\n")
_fake_py82.chmod(0o755)
os.environ["SYLVIE_AGENT_VENV_PYTHON"] = str(_fake_py82)
os.environ.pop("SYLVIE_AGENT_REEXEC", None)
check("venv re-exec target resolves to venv python", agent._venv_reexec_target() == str(_fake_py82))
os.environ["SYLVIE_AGENT_REEXEC"] = "1"
check("venv re-exec suppressed after re-exec (loop guard)", agent._venv_reexec_target() is None)
os.environ.pop("SYLVIE_AGENT_REEXEC", None)
os.environ["SYLVIE_AGENT_VENV_PYTHON"] = sys.executable
check("venv re-exec suppressed for current interpreter", agent._venv_reexec_target() is None)
os.environ.pop("SYLVIE_AGENT_VENV_PYTHON", None)

# Cycle 84: MTProto proxy tuple parsing (host/port only, no credentials)
os.environ["SYLVIE_AGENT_PROXY"] = "http://127.0.0.1:8118"
check("userbot proxy tuple http", _ub80mod.UserbotManager._proxy_tuple() == ("http", "127.0.0.1", 8118))
os.environ["SYLVIE_AGENT_PROXY"] = "socks5://user:pass@10.0.0.9:1080"
_pt84 = _ub80mod.UserbotManager._proxy_tuple()
check("userbot proxy tuple socks5 strips credentials",
      _pt84 == ("socks5", "10.0.0.9", 1080) and "pass" not in str(_pt84), str(_pt84))
os.environ["SYLVIE_AGENT_PROXY"] = "://garbage"
check("userbot proxy tuple garbage -> None", _ub80mod.UserbotManager._proxy_tuple() is None)
os.environ.pop("SYLVIE_AGENT_PROXY", None)
check("userbot proxy tuple unset -> None", _ub80mod.UserbotManager._proxy_tuple() is None)
_tmo84 = _mgr80._call(lambda: _asyncio80.sleep(3), timeout=1)
check("userbot call timeout is stage-tagged",
      _tmo84.get("ok") is False and "timeout after 1s (stage=" in str(_tmo84.get("error")), str(_tmo84))

# Cycle 106: relay-stall teardown + proxy-fallback transport selection
def _bare_mgr106(**kw):
    m = object.__new__(_ub80mod.UserbotManager)
    m._proxy = kw.get("proxy")
    m._proxy_provider = kw.get("provider")
    m._relay_failures = kw.get("failures", 0)
    return m


_old_wslib106 = _ub80mod._ws_lib_ok
_ub80mod._ws_lib_ok = lambda: True
_relay_env106 = os.environ.get("SYLVIE_MT_RELAY")
try:
    os.environ["SYLVIE_MT_RELAY"] = "wss://relay.test/telegram/mtproto-relay"
    check("transport relay preferred when healthy",
          _bare_mgr106(proxy=("socks5", "127.0.0.1", 1080))._transport_kind() == "relay")
    check("transport stays relay after 2 failures",
          _bare_mgr106(proxy=("socks5", "127.0.0.1", 1080), failures=2)._transport_kind() == "relay")
    check("transport falls back to env proxy at 3 failures",
          _bare_mgr106(proxy=("socks5", "127.0.0.1", 1080), failures=3)._transport_kind() == "proxy")
    check("transport falls back to provider proxy at 3 failures",
          _bare_mgr106(provider=lambda: "socks5://127.0.0.1:1081", failures=3)._transport_kind() == "proxy")
    check("relay down + no proxy anywhere still relay (never direct)",
          _bare_mgr106(failures=9)._transport_kind() == "relay")
    check("provider tuple passes through",
          _bare_mgr106(provider=lambda: ("http", "127.0.0.1", 8118), failures=3)._active_proxy() == ("http", "127.0.0.1", 8118))
    check("provider garbage parses to None",
          _bare_mgr106(provider=lambda: "://nope", failures=3)._active_proxy() is None)
    check("raising provider never breaks selection",
          _bare_mgr106(provider=lambda: 1 / 0, failures=3)._transport_kind() == "relay")
    os.environ.pop("SYLVIE_MT_RELAY", None)
    check("no relay env + proxy -> proxy",
          _bare_mgr106(proxy=("socks5", "127.0.0.1", 1080))._transport_kind() == "proxy")
    check("no relay env + no proxy -> direct",
          _bare_mgr106()._transport_kind() == "direct")
finally:
    _ub80mod._ws_lib_ok = _old_wslib106
    if _relay_env106 is None:
        os.environ.pop("SYLVIE_MT_RELAY", None)
    else:
        os.environ["SYLVIE_MT_RELAY"] = _relay_env106

# Cycle 113: VPS->Telegram tunnel spec parsing + priority
def _bare_mgr113(**kw):
    m = object.__new__(_ub80mod.UserbotManager)
    m._proxy = kw.get("proxy")
    m._proxy_provider = kw.get("provider")
    m._relay_failures = kw.get("failures", 0)
    m._tunnel = kw.get("tunnel")
    m._tunnel_failures = kw.get("tunnel_failures", 0)
    m._tunnel_error = kw.get("tunnel_error")
    return m


_TSOCKS113 = {"kind": "socks5", "host": "203.0.113.7", "port": 1080, "username": "u1", "password": "p1"}
_spec113 = _bare_mgr113()
check("tunnel spec socks5 with creds",
      _spec113._tunnel_spec("socks5://u1:p1@203.0.113.7:1080") == _TSOCKS113)
check("tunnel spec bare host:port is socks5",
      _spec113._tunnel_spec("198.51.100.2:1080") == {"kind": "socks5", "host": "198.51.100.2", "port": 1080, "username": None, "password": None})
check("tunnel spec mtproto dd",
      _spec113._tunnel_spec("mtproto://198.51.100.3:443?secret=dd0123456789abcdef0123456789abcdef") == {"kind": "mtproto-dd", "host": "198.51.100.3", "port": 443, "secret": "dd0123456789abcdef0123456789abcdef"})
_spec113._tunnel_error = None
check("tunnel spec ee fakeTLS rejected with reason",
      _spec113._tunnel_spec("mtproto://198.51.100.3:443?secret=ee0123456789abcdef0123456789abcdef646f6f676c652e636f6d") is None
      and "ee" in str(_spec113._tunnel_error))
check("tunnel spec tg socks link",
      _spec113._tunnel_spec("tg://socks?server=198.51.100.4&port=1080&user=u2&pass=p2") == {"kind": "socks5", "host": "198.51.100.4", "port": 1080, "username": "u2", "password": "p2"})
check("tunnel spec tg proxy link",
      _spec113._tunnel_spec("tg://proxy?server=198.51.100.5&port=443&secret=dd0123456789abcdef0123456789abcdef")["kind"] == "mtproto-dd")
_spec113._tunnel_error = None
check("tunnel spec bad scheme rejected",
      _spec113._tunnel_spec("ftp://198.51.100.6:21") is None and "scheme" in str(_spec113._tunnel_error))
check("tunnel spec empty env is None",
      _bare_mgr113()._tunnel_spec("") is None)

_old_wslib113 = _ub80mod._ws_lib_ok
_ub80mod._ws_lib_ok = lambda: True
_relay_env113 = os.environ.get("SYLVIE_MT_RELAY")
_tunnel_env113 = os.environ.get("SYLVIE_TELEGRAM_TUNNEL")
try:
    os.environ["SYLVIE_MT_RELAY"] = "wss://relay.test/telegram/mtproto-relay"
    os.environ.pop("SYLVIE_TELEGRAM_TUNNEL", None)
    check("healthy tunnel beats relay",
          _bare_mgr113(tunnel=_TSOCKS113)._transport_kind() == "tunnel")
    check("tunnel down at 3 failures falls back to relay",
          _bare_mgr113(tunnel=_TSOCKS113, tunnel_failures=3)._transport_kind() == "relay")
    check("tunnel down + relay down falls to proxy",
          _bare_mgr113(tunnel=_TSOCKS113, tunnel_failures=3, failures=3, proxy=("socks5", "127.0.0.1", 1080))._transport_kind() == "proxy")
    check("active tunnel None when down",
          _bare_mgr113(tunnel=_TSOCKS113, tunnel_failures=3)._active_tunnel() is None)
    # factory client receives the tunnel proxy tuple
    _cap113 = {}
    def _factory113(_p, _i, _h, proxy=None):
        _cap113["proxy"] = proxy
        return object()
    _fm113 = _bare_mgr113(tunnel=_TSOCKS113)
    _fm113._client_factory = _factory113
    _fm113.state = {}
    _fm113.session_path = "/tmp/sylvie113sess"
    _fm113.api_id = 1
    _fm113.api_hash = "h"
    _fm113._make_client()
    check("factory gets tunnel proxy tuple",
          _cap113.get("proxy") == ("socks5", "203.0.113.7", 1080) and _fm113.state.get("transport") == "tunnel")
    # status surface: counters + tunnel (no credentials)
    _sm113 = _bare_mgr113(tunnel=_TSOCKS113)
    _sm113._client_factory = None
    _sm113.enabled = True
    _sm113.api_id = 1
    _sm113.api_hash = "h"
    _sm113.client = None
    _sm113.state = {"started": True, "loggedIn": True, "meId": 9230279480, "meUsername": "u", "error": None, "stage": "connected", "transport": "tunnel"}
    _sm113._events_seen = 5
    _sm113._events_queued = 4
    _sm113._events_drained = 3
    _sm113._last_event_at = _ub80mod.time.time() - 10
    _sm113._last_event_chatId = 555
    _sm113._last_job_error = "boom113"
    _sm113._last_job_ok_at = _ub80mod.time.time() - 20
    _sm113._jobs_unseal_dropped = 2
    _st113 = _sm113.status()
    check("status tunnel configured + host only",
          _st113["tunnelConfigured"] is True and _st113["tunnelHost"] == "203.0.113.7:1080"
          and _st113["tunnelDown"] is False and "u1" not in str(_st113) and "p1" not in str(_st113))
    check("status event counters",
          _st113["eventsSeen"] == 5 and _st113["eventsQueued"] == 4 and _st113["eventsDrained"] == 3
          and _st113["lastJobError"] == "boom113" and _st113["jobsUnsealDropped"] == 2
          and _st113["proxyFallback"] is True)
    os.environ["SYLVIE_TELEGRAM_TUNNEL"] = "socks5://203.0.113.9:1080"
    _sm113b = _bare_mgr113(tunnel=None, tunnel_error="bad tunnel")
    _sm113b._client_factory = None
    _sm113b.enabled = True
    _sm113b.api_id = 1
    _sm113b.api_hash = "h"
    _sm113b.client = None
    _sm113b.state = {"started": False, "loggedIn": False, "meId": None, "meUsername": None, "error": None, "stage": "idle", "transport": None}
    _st113b = _sm113b.status()
    check("status env-set but unparseable tunnel is configured=False with error",
          _st113b["tunnelConfigured"] is False and _st113b["tunnelError"] == "bad tunnel")
    os.environ.pop("SYLVIE_TELEGRAM_TUNNEL", None)
    check("status no tunnel env is configured=None",
          _sm113b.status()["tunnelConfigured"] is None)
    # job outcome + unseal drop notes
    _nm113 = _bare_mgr113()
    _nm113._note_job_result({"ok": True})
    _nm113._note_job_result({"ok": False, "error": "kaput113"})
    _nm113._note_unseal_drop()
    _nm113._note_unseal_drop()
    check("job notes track last error + unseal drops",
          _nm113._last_job_error == "kaput113" and _nm113._jobs_unseal_dropped == 2
          and _nm113._last_job_ok_at is not None)
    # drain counter
    _dm113 = _bare_mgr113()
    _dm113.events = _ub80mod.queue.Queue()
    _dm113.events.put({"chatId": 1})
    _dm113.events.put({"chatId": 2})
    _drained113 = _dm113.drain_events()
    check("drain counts delivered events",
          len(_drained113) == 2 and _dm113._events_drained == 2)
finally:
    _ub80mod._ws_lib_ok = _old_wslib113
    if _relay_env113 is None:
        os.environ.pop("SYLVIE_MT_RELAY", None)
    else:
        os.environ["SYLVIE_MT_RELAY"] = _relay_env113
    if _tunnel_env113 is None:
        os.environ.pop("SYLVIE_TELEGRAM_TUNNEL", None)
    else:
        os.environ["SYLVIE_TELEGRAM_TUNNEL"] = _tunnel_env113

# Cycle 114: _on_event diagnostics + bounded send-lock wait.
import asyncio as _aio114
import threading as _th114
# Root-cause regression: a zombie send holding _sending()
# stalled Telethon sequential dispatch; every outgoing
# (Saved Messages) event froze before serialize, invisible.
_loop114 = _aio114.new_event_loop()
_t114 = _th114.Thread(target=_loop114.run_forever, daemon=True)
_t114.start()
_m114 = type(_mgr80)(_mgr80.workspace, client_factory=lambda *a: None)
_m114.loop = _loop114
_m114.state["meUsername"] = "sylvieowner"
_ev114out = _types80.SimpleNamespace(
    is_private=True, is_group=False, is_channel=False, out=True,
    chat=_types80.SimpleNamespace(id=9230279480, title="", username=None),
    sender=_types80.SimpleNamespace(id=9230279480, first_name="Owner", last_name="", username="sylvieowner", bot=False),
    sender_id=9230279480,
    message=_types80.SimpleNamespace(id=777001, message="/help", reply_to_msg_id=None, fwd_from=None, entities=None, file=None, photo=None),
)
_lock114 = []
async def _hold114():
    _lk = _m114._sending()
    await _lk.acquire()
    _lock114.append(_lk)
    await _aio114.sleep(60)
_hold114_task = _aio114.run_coroutine_threadsafe(_hold114(), _loop114)
for _ in range(100):
    if _lock114:
        break
    _ub80mod.time.sleep(0.05)
check("cycle114 lock holder acquired", len(_lock114) == 1)
_t0_114 = _ub80mod.time.time()
_aio114.run_coroutine_threadsafe(_m114._on_event(_ev114out), _loop114).result(20)
_el114 = _ub80mod.time.time() - _t0_114
_d114 = _m114.drain_events()
check("outgoing event survives held send-lock (bounded wait)",
      _el114 < 15 and len(_d114) == 1 and _d114[0].get("outgoing") is True
      and _d114[0].get("chatId") == 9230279480, str(_d114))
check("lock timeout + updates counters recorded",
      getattr(_m114, "_lock_timeouts", 0) == 1 and getattr(_m114, "_updates_seen", 0) == 1
      and getattr(_m114, "_events_seen", 0) == 1)
_hold114_task.cancel()
try:
    _lock114[0].release()
except Exception:
    pass
_ev114drop = _types80.SimpleNamespace(
    is_private=True, is_group=False, is_channel=False, out=False,
    chat=None, sender=None, sender_id=None,
    message=_types80.SimpleNamespace(id=777002, message="x", reply_to_msg_id=None, fwd_from=None, entities=None, file=None, photo=None),
)
_aio114.run_coroutine_threadsafe(_m114._on_event(_ev114drop), _loop114).result(10)
check("serialize drop counted with reason",
      getattr(_m114, "_serialize_dropped", 0) == 1
      and getattr(_m114, "_serialize_drop_reason", "") == "no-chat-or-msg"
      and getattr(_m114, "_updates_seen", 0) == 2
      and getattr(_m114, "_events_seen", 0) == 1)
_st114 = _m114.status()
check("status carries Cycle 114 diagnostics",
      _st114["updatesSeen"] == 2 and _st114["serializeDropped"] == 1
      and _st114["serializeDropReason"] == "no-chat-or-msg" and _st114["lockTimeouts"] == 1)
_loop114.call_soon_threadsafe(_loop114.stop)
_t114.join(timeout=5)

# Cycle 115: catch_up pts resync helper + client kwarg.
class _CuClient115:
    def __init__(self):
        self.calls = 0
    async def catch_up(self):
        self.calls += 1

_cu115 = _CuClient115()
_m115 = _bare_mgr113()
_loop115 = _aio114.new_event_loop()
_t115 = _th114.Thread(target=_loop115.run_forever, daemon=True)
_t115.start()
_ok115 = _aio114.run_coroutine_threadsafe(_m115._catch_up_quiet(_cu115), _loop115).result(10)
check("catch_up_quiet invokes client catch_up and counts",
      _ok115 is True and _cu115.calls == 1 and getattr(_m115, "_catch_ups", 0) == 1)
_ok115b = _aio114.run_coroutine_threadsafe(_m115._catch_up_quiet(object()), _loop115).result(10)
check("catch_up_quiet tolerates client without catch_up", _ok115b is False)

class _CuBad115:
    async def catch_up(self):
        raise RuntimeError("boom115")

_ok115c = _aio114.run_coroutine_threadsafe(_m115._catch_up_quiet(_CuBad115()), _loop115).result(10)
check("catch_up_quiet swallows client errors",
      _ok115c is False and getattr(_m115, "_catch_ups", 0) == 1)
_loop115.call_soon_threadsafe(_loop115.stop)
_t115.join(timeout=5)
import inspect as _insp115
check("make_client passes catch_up=True",
      "catch_up=True" in _insp115.getsource(_ub80mod.UserbotManager._make_client))
check("status carries catchUps", _m114.status()["catchUps"] == 0)

# Cycle 116: pts heal (ahead/behind/equal) + sender wrap + telemetry
class _St116:
    def __init__(self, pts):
        self.pts = pts

class _Mb116:
    def __init__(self, pts):
        self.map = {"ACC": _St116(pts)}
        self.set_calls = []
        self.possible_gaps = {}
        self.getting_diff_for = set()
    def set_state(self, st):
        self.set_calls.append(st)
        self.map["ACC"] = _St116(st.pts)

class _PtsClient116:
    def __init__(self, server_pts, local_pts):
        self._message_box = _Mb116(local_pts)
        self._server_pts = server_pts
        self.catch_calls = 0
    async def __call__(self, req):
        return _St116(self._server_pts)
    async def catch_up(self):
        self.catch_calls += 1

_old_tl116 = _ub80mod._telethon_tl
class _Funcs116:
    class updates:
        @staticmethod
        def GetStateRequest():
            return object()
_ub80mod._telethon_tl = lambda: (_Funcs116, None, None)
_loop116 = _aio114.new_event_loop()
_t116 = _th114.Thread(target=_loop116.run_forever, daemon=True)
_t116.start()
_m116 = _bare_mgr113()
_pc116 = _PtsClient116(100, 150)
_v116 = _aio114.run_coroutine_threadsafe(_m116._pts_resync_quiet(_pc116), _loop116).result(10)
check("pts ahead forced heal via set_state",
      _v116 == "ahead+50" and len(_pc116._message_box.set_calls) == 1
      and _pc116._message_box.map["ACC"].pts == 100 and _pc116.catch_calls == 1
      and getattr(_m116, "_server_pts", None) == 100 and getattr(_m116, "_local_pts", None) == 150)
_pc116b = _PtsClient116(100, 100)
_v116b = _aio114.run_coroutine_threadsafe(_m116._pts_resync_quiet(_pc116b), _loop116).result(10)
check("pts equal verdict without heal", _v116b == "equal" and not _pc116b._message_box.set_calls)
_pc116c = _PtsClient116(100, 90)
_v116c = _aio114.run_coroutine_threadsafe(_m116._pts_resync_quiet(_pc116c), _loop116).result(10)
check("pts behind verdict", _v116c == "behind-10")
_ub80mod._telethon_tl = _old_tl116

class _Sender116:
    def __init__(self):
        self.handled = 0
    async def _handle_update(self, message):
        self.handled += 1
        return "orig116"

class _WrapClient116:
    def __init__(self):
        self._sender = _Sender116()

_wc116 = _WrapClient116()
_m116._wrap_sender_updates(_wc116)
async def _firewrap116():
    return await _wc116._sender._handle_update(_types80.SimpleNamespace(obj=_types80.SimpleNamespace()))
_r116 = _aio114.run_coroutine_threadsafe(_firewrap116(), _loop116).result(10)
check("sender wrap counts and delegates",
      _r116 == "orig116" and _wc116._sender.handled == 1 and getattr(_m116, "_sender_updates", 0) == 1)
_m116._wrap_sender_updates(_wc116)
_r116b = _aio114.run_coroutine_threadsafe(_firewrap116(), _loop116).result(10)
check("sender wrap install is idempotent",
      _wc116._sender.handled == 2 and getattr(_m116, "_sender_updates", 0) == 2)
_loop116.call_soon_threadsafe(_loop116.stop)
_t116.join(timeout=5)
check("status carries Cycle 116 telemetry",
      {"senderUpdates", "updateLoopAlive", "localPts", "serverPts", "ptsVerdict"} <= set(_m114.status()))

# Cycle 117: latency — queue timing, bounded enrich, job ms, resync decoupling
_loop117 = _aio114.new_event_loop()
_t117 = _th114.Thread(target=_loop117.run_forever, daemon=True)
_t117.start()
_m117 = type(_mgr80)(_mgr80.workspace, client_factory=lambda *a: None)
_m117.loop = _loop117
_m117.state["meUsername"] = "sylvieowner"
_ev117 = _types80.SimpleNamespace(
    is_private=True, is_group=False, is_channel=False, out=True,
    chat=_types80.SimpleNamespace(id=9230279480, title="", username=None),
    sender=_types80.SimpleNamespace(id=9230279480, first_name="Owner", last_name="", username="sylvieowner", bot=False),
    sender_id=9230279480,
    message=_types80.SimpleNamespace(id=880001, message="plain117", reply_to_msg_id=None, fwd_from=None, entities=None, file=None, photo=None),
)
_aio114.run_coroutine_threadsafe(_m117._on_event(_ev117), _loop117).result(10)
_d117 = _m117.drain_events()
check("plain event queued with queue-ms telemetry",
      len(_d117) == 1 and isinstance(getattr(_m117, "_last_queue_ms", None), int)
      and 0 <= _m117._last_queue_ms < 3000, str(getattr(_m117, "_last_queue_ms", None)))
async def _slow_reply117():
    await _aio114.sleep(2.5)
    return _types80.SimpleNamespace(sender_id=9230279480, sender=None, fwd_from=None)
_ev117r = _types80.SimpleNamespace(
    is_private=True, is_group=False, is_channel=False, out=True,
    chat=_types80.SimpleNamespace(id=9230279480, title="", username=None),
    sender=_types80.SimpleNamespace(id=9230279480, first_name="Owner", last_name="", username="sylvieowner", bot=False),
    sender_id=9230279480,
    message=_types80.SimpleNamespace(id=880002, message="reply117", reply_to_msg_id=870000, fwd_from=None, entities=None, file=None, photo=None),
    get_reply_message=_slow_reply117,
)
_t0_117 = _ub80mod.time.time()
_aio114.run_coroutine_threadsafe(_m117._on_event(_ev117r), _loop117).result(10)
_el117 = _ub80mod.time.time() - _t0_117
_d117r = _m117.drain_events()
check("slow enrich bounded (reply path)",
      _el117 < 5.5 and len(_d117r) == 1 and isinstance(getattr(_m117, "_last_queue_ms", None), int)
      and _m117._last_queue_ms < 4500, "el=%.2f qms=%s" % (_el117, getattr(_m117, "_last_queue_ms", None)))
_loop117.call_soon_threadsafe(_loop117.stop)
_t117.join(timeout=5)
_r117 = _mgr80.send_message(-100999, "timing117")
check("job ms telemetry recorded on _call",
      _r117.get("ok") is True and isinstance(getattr(_mgr80, "_last_job_ms", None), int))
check("monitor resync decoupled at ~15s",
      "last_resync117" in _insp115.getsource(_ub80mod.UserbotManager._run))
check("status carries Cycle 117 telemetry",
      {"lastQueueMs", "lastJobMs"} <= set(_m114.status()))

# Cycle 118: enrich+media finalize OFF-handler — queue
# immediately, drain waits (bounded) for the slot, FIFO kept.
_loop118 = _aio114.new_event_loop()
_t118 = _th114.Thread(target=_loop118.run_forever, daemon=True)
_t118.start()
_m118 = type(_mgr80)(_mgr80.workspace, client_factory=lambda *a: None)
_m118.loop = _loop118
_m118.state["meUsername"] = "sylvieowner"
_m118.state["meId"] = 9230279480
async def _slow_dl118(file=None):
    if file is not bytes:
        return "photo_118.jpg"
    await _aio114.sleep(1.2)
    return b"\xff\xd8\xffIMG118"
_ev118m = _types80.SimpleNamespace(
    is_private=True, is_group=False, is_channel=False, out=True,
    chat=_types80.SimpleNamespace(id=9230279480, title="", username=None),
    sender=_types80.SimpleNamespace(id=9230279480, first_name="Owner", last_name="", username="sylvieowner", bot=False),
    sender_id=9230279480,
    message=_types80.SimpleNamespace(id=880101, message="photo118", reply_to_msg_id=None, fwd_from=None, entities=None, file=None, photo=object()),
    download_media=_slow_dl118,
)
_t0_118 = _ub80mod.time.time()
_aio114.run_coroutine_threadsafe(_m118._on_event(_ev118m), _loop118).result(10)
_el118 = _ub80mod.time.time() - _t0_118
_ev118t = _types80.SimpleNamespace(
    is_private=True, is_group=False, is_channel=False, out=True,
    chat=_types80.SimpleNamespace(id=9230279480, title="", username=None),
    sender=_types80.SimpleNamespace(id=9230279480, first_name="Owner", last_name="", username="sylvieowner", bot=False),
    sender_id=9230279480,
    message=_types80.SimpleNamespace(id=880102, message="text118", reply_to_msg_id=None, fwd_from=None, entities=None, file=None, photo=None),
)
_aio114.run_coroutine_threadsafe(_m118._on_event(_ev118t), _loop118).result(10)
_td118 = _ub80mod.time.time()
_d118 = _m118.drain_events()
_eld118 = _ub80mod.time.time() - _td118
check("media event queues off-handler, FIFO order kept",
      _el118 < 0.9 and len(_d118) == 2
      and _d118[0].get("msgId") == 880101 and _d118[1].get("msgId") == 880102,
      "el=%.2f ids=%s" % (_el118, [e.get("msgId") for e in _d118]))
check("drained media event carries payload, slot stripped, telemetry set",
      _eld118 >= 0.9
      and _d118[0].get("mediaKind") == "photo" and bool(_d118[0].get("mediaB64"))
      and "_pending118" not in _d118[0] and "_pending118" not in _d118[1]
      and isinstance(getattr(_m118, "_last_finalize_ms", None), int)
      and isinstance(getattr(_m118, "_last_queue_ms", None), int)
      and _m118._last_queue_ms < 900,
      "drain=%.2f fms=%s qms=%s" % (_eld118, getattr(_m118, "_last_finalize_ms", None), getattr(_m118, "_last_queue_ms", None)))
_loop118.call_soon_threadsafe(_loop118.stop)
_t118.join(timeout=5)
check("status carries Cycle 118 telemetry",
      {"lastFinalizeMs"} <= set(_m114.status()))

# Cycle 119: post-event poll grace + job pickup telemetry.
agent._LAST_EV_POLL_AT = agent.time.time()
check("event-poll grace active right after event poll", agent._event_poll_grace() is True)
agent._LAST_EV_POLL_AT = agent.time.time() - 31
check("event-poll grace expires after window", agent._event_poll_grace() is False)
agent._LAST_EV_POLL_AT = 0.0
agent._note_job_pickup({"queuedAt": int(agent.time.time() * 1000) - 1500})
check("job pickup lag measured from queuedAt",
      isinstance(agent._LAST_JOB_PICKUP_MS, int) and 1000 <= agent._LAST_JOB_PICKUP_MS < 3000,
      str(agent._LAST_JOB_PICKUP_MS))
agent._note_job_pickup({"kind": "x"})
check("job pickup lag unchanged without queuedAt",
      isinstance(agent._LAST_JOB_PICKUP_MS, int) and 1000 <= agent._LAST_JOB_PICKUP_MS < 3000)
check("poll_once stamps grace + pickup telemetry",
      "_LAST_EV_POLL_AT = time.time()" in _insp115.getsource(agent.poll_once)
      and "lastJobPickupMs" in _insp115.getsource(agent.poll_once))
check("main loop keeps active cadence in grace window",
      "_event_poll_grace" in _insp115.getsource(agent.main))

# Cycle 121: sent-ids persistence + edited-event forwarding.
_sent121dir = Path(agent.WORKSPACE) / "sentids121"
_sent121dir.mkdir(parents=True, exist_ok=True)
_m121a = _ub80mod.UserbotManager(str(_sent121dir), client_factory=lambda *a: None)
_m121a._remember_sent("9230279480", 880201)
_m121a._remember_sent(-100777, 880202)
_m121b = _ub80mod.UserbotManager(str(_sent121dir), client_factory=lambda *a: None)
check("sent-ids persist across manager restarts (Cycle 121)",
      (9230279480, 880201) in _m121b._sent_ids and (-100777, 880202) in _m121b._sent_ids,
      str(sorted(_m121b._sent_ids)))
_loop121 = _aio114.new_event_loop()
_t121 = _th114.Thread(target=_loop121.run_forever, daemon=True)
_t121.start()
_m121b.loop = _loop121
_m121b.state["meUsername"] = "sylvieowner"
_ev121e = _types80.SimpleNamespace(
    is_private=True, is_group=False, is_channel=False, out=True,
    chat=_types80.SimpleNamespace(id=9230279480, title="", username=None),
    sender=_types80.SimpleNamespace(id=9230279480, first_name="Owner", last_name="", username="sylvieowner", bot=False),
    sender_id=9230279480,
    message=_types80.SimpleNamespace(id=880201, message="edited self text", reply_to_msg_id=None, fwd_from=None, entities=None, file=None, photo=None),
)
_aio114.run_coroutine_threadsafe(_m121b._on_edited_event121(_ev121e), _loop121).result(10)
_d121 = _m121b.drain_events()
check("edited own Saved message bypasses echo drop and is flagged",
      len(_d121) == 1 and _d121[0].get("edited") is True and _d121[0].get("msgId") == 880201,
      str(_d121)[:200])
_ev121n = _types80.SimpleNamespace(
    is_private=True, is_group=False, is_channel=False, out=True,
    chat=_types80.SimpleNamespace(id=9230279480, title="", username=None),
    sender=_types80.SimpleNamespace(id=9230279480, first_name="Owner", last_name="", username="sylvieowner", bot=False),
    sender_id=9230279480,
    message=_types80.SimpleNamespace(id=880201, message="edited self text", reply_to_msg_id=None, fwd_from=None, entities=None, file=None, photo=None),
)
_aio114.run_coroutine_threadsafe(_m121b._on_event(_ev121n), _loop121).result(10)
check("non-edited own echo still dropped by sent-ids",
      len(_m121b.drain_events()) == 0)
_loop121.call_soon_threadsafe(_loop121.stop)
_t121.join(timeout=5)


# pump stall: a silent peer must EOF the reader within the bound
class _FakeReader106:
    def __init__(self):
        self.data = []
        self.eof = False

    def feed_data(self, chunk):
        self.data.append(bytes(chunk))

    def feed_eof(self):
        self.eof = True


class _FakeWs106:
    def __init__(self, frames=()):
        self._frames = list(frames)

    async def recv(self):
        if self._frames:
            return self._frames.pop(0)
        await _asyncio80.sleep(30)
        return b"never"


_ftnet106 = _tlmod100.ModuleType("telethon.network")
_ftconn106 = _tlmod100.ModuleType("telethon.network.connection")


class _FakeConnection106:
    def __init__(self, *a, **k):
        pass


_ftconn106.Connection = _FakeConnection106
_fttcp106 = _tlmod100.ModuleType("telethon.network.connection.tcpfull")


class _FakeCodec106:
    def __init__(self, conn=None):
        pass

    def encode_packet(self, data):
        return data


_fttcp106.FullPacketCodec = _FakeCodec106
sys.modules["telethon.network"] = _ftnet106
sys.modules["telethon.network.connection"] = _ftconn106
sys.modules["telethon.network.connection.tcpfull"] = _fttcp106
_old_relay_cls106 = getattr(_ub80mod, "_RELAY_CONN_CLS", None)
_ub80mod._RELAY_CONN_CLS = None
_stats_before106 = dict(_ub80mod._RELAY_STATS)  # Cycle-95 checks below demand pristine stats
_stall_before106 = _ub80mod._RELAY_STALL_SEC
_ub80mod._RELAY_STALL_SEC = 0.3
try:
    _cls106 = _ub80mod._relay_connection_class()
    _conn106 = object.__new__(_cls106)
    _conn106._ws = _FakeWs106()
    _conn106._reader = _FakeReader106()
    _conn106._log = __import__("logging").getLogger("t106")
    _asyncio80.run(_asyncio80.wait_for(_conn106._pump_frames(), timeout=5))
    check("pump tears down silent relay (stall-EOF)",
          _conn106._reader.eof and not _conn106._reader.data)
    _conn106._reader = _FakeReader106()
    _conn106._ws = _FakeWs106([b"frame-one"])
    _asyncio80.run(_asyncio80.wait_for(_conn106._pump_frames(), timeout=5))
    check("pump feeds frames then stall-EOFs",
          _conn106._reader.data == [b"frame-one"] and _conn106._reader.eof)
finally:
    _ub80mod._RELAY_STALL_SEC = _stall_before106
    _ub80mod._RELAY_STATS.clear()
    _ub80mod._RELAY_STATS.update(_stats_before106)
    _ub80mod._RELAY_CONN_CLS = _old_relay_cls106
    for _k106 in ("telethon.network", "telethon.network.connection", "telethon.network.connection.tcpfull"):
        if sys.modules.get(_k106) in (_ftnet106, _ftconn106, _fttcp106):
            sys.modules.pop(_k106, None)
# Cycle 85: login waits out the connection window instead of failing disconnected
_mgr80.state["stage"] = "connecting"


# Cycle 120: deterministic. The shared manager above runs a real connect loop
# in the background, which can overwrite the stage the test sets. These checks
# use a fresh, unstarted manager so only the test drives the stage.
import tempfile as _tf85b, threading as _th85b
import time as _time85
_fresh85 = _ub80mod.UserbotManager(_tf85b.mkdtemp(prefix="sylvie85-"), client_factory=_factory80)
def _late85b():
    _time85.sleep(0.3)
    _fresh85.state["stage"] = "connected"
_th85b.Thread(target=_late85b, daemon=True).start()
check("userbot wait_connected joins when connection lands",
      _asyncio80.run(_fresh85._wait_connected(5)) is True)
_fresh85.state["stage"] = "connect_failed"
check("userbot wait_connected times out cleanly",
      _asyncio80.run(_fresh85._wait_connected(1)) is False)
# Cycle 86: transport selection (cloudflare relay > proxy > direct)
os.environ["SYLVIE_MT_RELAY"] = "wss://worker.example.invalid/telegram/mtproto-relay"
_fake_ws86 = type(_types80)("websockets")
import importlib.machinery as _mach86
_fake_ws86.__spec__ = _mach86.ModuleSpec("websockets", None)
sys.modules["websockets"] = _fake_ws86
check("userbot transport prefers cloudflare relay", _mgr80._transport_kind() == "relay")
sys.modules["websockets"] = None  # deterministic ImportError on next import
check("userbot transport falls back without websockets library",
      _mgr80._transport_kind() == ("proxy" if _mgr80._proxy else "direct"))
sys.modules.pop("websockets", None)
os.environ.pop("SYLVIE_MT_RELAY", None)
_mgr80._relay_failures = 2
os.environ["SYLVIE_MT_RELAY"] = "wss://worker.example.invalid/telegram/mtproto-relay"
sys.modules["websockets"] = _fake_ws86
check("userbot transport never abandons relay (Cycle 97)",
      _mgr80._transport_kind() == "relay")
_mgr80._relay_failures = 99
check("userbot transport still relay after 99 failures (Cycle 97)",
      _mgr80._transport_kind() == "relay")
sys.modules.pop("websockets", None)
os.environ.pop("SYLVIE_MT_RELAY", None)
_mgr80._relay_failures = 0
# Cycle 87: relay diagnostics in status() + URL normalization. The
# Cycle 86 live-fire failed blind: transport said "direct" but no
# field said WHY (env missing? websockets missing in the venv?).
import importlib as _il87
_ub87 = _il87.import_module("userbot")
try:
    import websockets as _ws_probe87  # noqa: F401
    _ws_expect87 = True
except Exception:
    _ws_expect87 = False
_st87 = _mgr80.status()
check("userbot status carries relay diagnostics (relayEnv/wsLib/relayFailures)",
      _st87.get("relayEnv") is False and _st87.get("wsLib") is _ws_expect87 and _st87.get("relayFailures") == 0)
os.environ["SYLVIE_MT_RELAY"] = "wss://worker.example.invalid/telegram/mtproto-relay/"
check("userbot status relayEnv true when env set", _mgr80.status().get("relayEnv") is True)
_mgr80._relay_failures = 3
check("userbot status relayFailures tracks attempts", _mgr80.status().get("relayFailures") == 3)
_mgr80._relay_failures = 0
os.environ.pop("SYLVIE_MT_RELAY", None)
check("relay url strips trailing slash (no double-slash 404)",
      _ub87._relay_url("wss://h.example/telegram/mtproto-relay/", "1.2.3.4", 443)
      == "wss://h.example/telegram/mtproto-relay?host=1.2.3.4&port=443")
check("relay url joins existing query with &",
      _ub87._relay_url("wss://h.example/x?a=1", "1.2.3.4", 80)
      == "wss://h.example/x?a=1&host=1.2.3.4&port=80")
# Cycle 95: pipe vital signs + honest liveness + forced reconnect.
# Owner live-fire: stage=connected (stale) while send_code wedged
# 60s — _run used to park forever after first connect.
_st95 = _mgr80.status()
check("userbot status carries relay traffic diagnostics",
      _st95.get("framesIn") == 0 and _st95.get("framesOut") == 0
      and _st95.get("lastFrameAgeSec") is None and isinstance(_st95.get("lastLog"), list))
check("userbot status connAlive mirrors stage",
      _st95.get("connAlive") == (_mgr80.state.get("stage") == "connected"))
_snap95 = _ub87._relay_stats_snapshot()
check("relay stats snapshot shape",
      _snap95["framesIn"] == _st95["framesIn"] and _snap95["framesOut"] == _st95["framesOut"]
      and _snap95["lastFrameAgeSec"] is None and _snap95["relayOpens"] >= 0)
class _Stub95:
    def __init__(self):
        self.disc = 0
        self.conn = 0
        self.alive = True
    async def disconnect(self):
        self.disc += 1
        self.alive = False
    async def connect(self, *a, **k):
        self.conn += 1
        self.alive = True
    async def is_user_authorized(self):
        return False
    def is_connected(self):
        return self.alive
_stub95 = _Stub95()
_prev_client95 = _mgr80.client
_mgr80.client = _stub95
import asyncio as _aio95
_aio95.run(_mgr80._force_reconnect())
check("forced reconnect cycles disconnect+connect, restores stage",
      _stub95.disc == 1 and _stub95.conn == 1
      and _mgr80.state.get("stage") == "connected" and _mgr80._login_reconnecting is False)
check("client alive probe honors is_connected true", _mgr80._client_alive(_stub95) is True)
_stub95.alive = False
check("client alive probe detects death", _mgr80._client_alive(_stub95) is False)
check("client alive probe assumes alive without is_connected",
      _mgr80._client_alive(_FakeUbClient("p", 1, "h")) is True)
_mgr80.client = _prev_client95
_mgr80.state["stage"] = "connected"
# Cycle 97: never abandon relay + single-attempt connect + EOFError
# retry. Owner live-fire: 2 transient relay failures → permanent
# direct fallback (dead end from this VPS) + bare
# IncompleteReadError on /ublogin that _invoke_retry did not catch
# (EOFError subclass, not OSError — sender-mock-verified).
import inspect as _insp97
check("make_client uses single-attempt Telethon connect",
      "connection_retries=0" in _insp97.getsource(_ub87.UserbotManager._make_client))
check("invoke retry covers EOFError dead-pipe class",
      "EOFError" in _insp97.getsource(_ub87.UserbotManager._invoke_retry))
check("run loop resets relay failure counter on success",
      "_relay_failures = 0" in _insp97.getsource(_ub87.UserbotManager._run))
_force_calls97 = []
async def _fake_force97(*a, **k):  # Cycle 98: accepts new bounds kwargs
    _force_calls97.append(1)
_orig_force97 = _mgr80._force_reconnect
_mgr80._force_reconnect = _fake_force97
_attempts97 = [0]
async def _flaky97():
    _attempts97[0] += 1
    if _attempts97[0] == 1:
        raise _aio95.IncompleteReadError(b"", 8)
    return "recovered"
_res97 = _aio95.run(_mgr80._invoke_retry(lambda: _flaky97()))
check("invoke retry recovers from IncompleteReadError via forced reconnect",
      _res97 == "recovered" and len(_force_calls97) == 1 and _attempts97[0] == 2)
async def _bad97():
    raise ValueError("PhoneCodeInvalidError-ish")
_raised97 = False
try:
    _aio95.run(_mgr80._invoke_retry(lambda: _bad97()))
except ValueError:
    _raised97 = True
check("invoke retry leaves non-transport errors untouched",
      _raised97 is True and len(_force_calls97) == 1)
_mgr80._force_reconnect = _orig_force97
# Cycle 98: login hardening — phone_code_hash persistence across
# client rebuilds, already-authorized probe (never blindly resubmit
# a single-use code), phase-tagged timeouts. Sender-mock-verified
# (S2a slow-pipe bare TimeoutError, S5 hash-loss ValueError).
import inspect as _insp98
check("make_client carries the g=2 SRP fast-path patch",
      "_sylvie98_patched" in _insp98.getsource(_ub87.UserbotManager._make_client))
check("invoke retry supports is_done probe + phase tags",
      "is_done" in _insp98.getsource(_ub87.UserbotManager._invoke_retry)
      and "timed out after" in _insp98.getsource(_ub87.UserbotManager._invoke_retry))
class _Stub98:
    def __init__(self):
        self.signin_calls = []
        self.authorized = False
        self.timeouts_left = 0
        self.timeout_sets_authorized = False
        self._mb_entity_cache = _types80.SimpleNamespace(set_self_user=lambda *a, **k: None)
    async def connect(self, *a, **k):
        pass
    async def disconnect(self):
        pass
    async def is_user_authorized(self):
        return self.authorized
    async def get_me(self):
        if self.authorized:
            return _types80.SimpleNamespace(id=777001, username="t98")
        raise RuntimeError("AUTH_KEY_UNREGISTERED")
    async def send_code_request(self, phone):
        return _types80.SimpleNamespace(phone_code_hash="hash98stub")
    async def __call__(self, request):
        # Cycle 100: raw seam — timeout simulation now lives on
        # the SignInRequest invoke itself.
        kind = getattr(request, "_kind", "?")
        _args98 = getattr(request, "args", ())
        _user98 = _types80.SimpleNamespace(id=777001, username="t98", bot=False, access_hash=555)
        if kind == "sign_in":
            self.signin_calls.append({"phone": _args98[0] if len(_args98) > 0 else None,
                                      "code": _args98[2] if len(_args98) > 2 else None,
                                      "password": None,
                                      "phone_code_hash": _args98[1] if len(_args98) > 1 else None})
            if self.timeouts_left > 0:
                self.timeouts_left -= 1
                if self.timeout_sets_authorized:
                    self.authorized = True
                raise TimeoutError()
            self.authorized = True
            return _types80.SimpleNamespace(user=_user98)
        if kind == "check_password":
            self.authorized = True
            return _types80.SimpleNamespace(user=_user98)
        if kind == "get_password":
            return _types80.SimpleNamespace(kind="pwd98")
        raise RuntimeError("stub98 unhandled %r" % (kind,))
_stub98 = _Stub98()
_prev98 = _mgr80.client
_mgr80.client = _stub98
_mgr80.state["stage"] = "connected"
_mgr80.state["loggedIn"] = False
_mgr80._pending_phone = None
_mgr80._pending_hash = None
_r98a = _mgr80.login_step("start", "+989103464420")
check("login start stores phone_code_hash on manager",
      _r98a.get("stage") == "code_sent" and _mgr80._pending_hash == "hash98stub", str(_r98a))
_stub98b = _Stub98()
_mgr80.client = _stub98b
_mgr80.state["stage"] = "connected"
_r98b = _mgr80.login_step("code", "161353")
check("login code passes stored hash to a rebuilt client",
      _r98b.get("stage") == "logged_in"
      and _stub98b.signin_calls and _stub98b.signin_calls[0]["phone_code_hash"] == "hash98stub",
      str(_r98b))
_stub98c = _Stub98()
_stub98c.timeouts_left = 1
_stub98c.timeout_sets_authorized = True
_mgr80.client = _stub98c
_mgr80.state["stage"] = "connected"
_mgr80.state["loggedIn"] = False
_mgr80._pending_phone = "+989103464420"
_mgr80._pending_hash = "hash98stub"
_r98c = _mgr80.login_step("code", "161353")
check("sign_in timeout with landed authorization recovers via probe (no resubmit)",
      _r98c.get("stage") == "logged_in" and len(_stub98c.signin_calls) == 1, str(_r98c))
_stub98d = _Stub98()
_stub98d.timeouts_left = 99
_mgr80.client = _stub98d
_mgr80.state["stage"] = "connected"
_mgr80.state["loggedIn"] = False
_mgr80._pending_phone = "+989103464420"
_mgr80._pending_hash = "hash98stub"
_r98d = _mgr80.login_step("code", "161353")
check("persistent sign_in timeout is phase-tagged with diagnostics",
      "sign_in timed out after" in str(_r98d.get("error") or "")
      and "attempts=2" in str(_r98d.get("error") or "")
      and "framesIn=" in str(_r98d.get("error") or ""), str(_r98d))
async def _raise_tagged98():
    raise TimeoutError("sign_in timed out after 18s (attempts=2, stage=connected framesIn=9)")
_r98e = _mgr80._call(lambda: _raise_tagged98(), timeout=30)
check("call preserves phase-tagged timeout message",
      "sign_in timed out" in str(_r98e.get("error") or ""), str(_r98e))
_mgr80.client = _prev98
_mgr80.state["stage"] = "connected"
# Cycle 99: /ublogin on an already-authorized session short-circuits
# (no code sent); forced reconnect never bound-cancels disconnect()
# on a down sender; attempt-2 transport errors are phase-tagged.
# Owner live-fire: session WAS authorized (loggedIn ✅) yet
# /ublogin died with bare "ConnectionError: Cannot send requests
# while disconnected" — send_code raced a dying sender whose
# teardown had been cancelled mid-flight by wait_for.
class _Stub99:
    def __init__(self):
        self.authorized = False
        self.alive = True
        self.send_code_calls = 0
        self.disc_calls = 0
        self.conn_calls = 0
    async def connect(self, *a, **k):
        self.conn_calls += 1
        self.alive = True
    async def disconnect(self):
        self.disc_calls += 1
        self.alive = False
    def is_connected(self):
        return self.alive
    async def is_user_authorized(self):
        return self.authorized
    async def get_me(self):
        if self.authorized:
            return _types80.SimpleNamespace(id=9230279480, username="sylvie98")
        raise RuntimeError("AUTH_KEY_UNREGISTERED")
    async def send_code_request(self, phone):
        self.send_code_calls += 1
        return _types80.SimpleNamespace(phone_code_hash="hash99stub")
    async def sign_in(self, phone=None, code=None, password=None, phone_code_hash=None):
        self.authorized = True
        return _types80.SimpleNamespace(id=9230279480, username="sylvie98")
_stub99 = _Stub99()
_stub99.authorized = True
_prev99 = _mgr80.client
_mgr80.client = _stub99
_mgr80.state["stage"] = "connected"
_mgr80.state["loggedIn"] = False
_mgr80._pending_phone = None
_mgr80._pending_hash = None
_r99a = _mgr80.login_step("start", "+989103464420")
check("login start short-circuits when already authorized (no code sent)",
      _r99a.get("stage") == "logged_in" and _stub99.send_code_calls == 0
      and _mgr80.state.get("loggedIn") is True, str(_r99a))
_stub99.authorized = False
_mgr80.state["loggedIn"] = False
_r99b = _mgr80.login_step("start", "+989103464420")
check("login start still sends code when not authorized",
      _r99b.get("stage") == "code_sent" and _stub99.send_code_calls == 1, str(_r99b))
_stub99.alive = False
_stub99.disc_calls = 0
_stub99.conn_calls = 0
_aio95.run(_mgr80._force_reconnect())
check("forced reconnect skips disconnect on down client",
      _stub99.disc_calls == 0 and _stub99.conn_calls == 1
      and _mgr80.state.get("stage") == "connected")
_stub99.alive = True
_stub99.disc_calls = 0
_stub99.conn_calls = 0
_aio95.run(_mgr80._force_reconnect())
check("forced reconnect disconnects live client then reconnects",
      _stub99.disc_calls == 1 and _stub99.conn_calls == 1)
async def _always_conn99():
    raise ConnectionError("Cannot send requests while disconnected")
class _ForceOk99:
    async def __call__(self, *a, **k):
        return None
_orig_fr99 = _mgr80._force_reconnect
_mgr80._force_reconnect = _ForceOk99()
_tag99 = None
try:
    _aio95.run(_mgr80._invoke_retry(lambda: _always_conn99(), phase="send_code"))
except ConnectionError as _e99:
    _tag99 = str(_e99)
finally:
    _mgr80._force_reconnect = _orig_fr99
check("attempt-2 transport errors are phase-tagged with diagnostics",
      _tag99 is not None and "send_code failed after reconnect" in _tag99
      and "framesIn=" in _tag99, str(_tag99))
_mgr80.client = _prev99
_mgr80.state["stage"] = "connected"
if _saved_aid80 is not None:
    os.environ["TELEGRAM_API_ID"] = _saved_aid80
if _saved_ah80 is not None:
    os.environ["TELEGRAM_API_HASH"] = _saved_ah80

# Cycle 100: raw single-invoke login. Telethon's client.sign_in
# bundled get_me + SignIn + _on_login(GetState+GetDifference)
# into ONE await — any slow tail invoke burned the entire budget
# even after authorization landed (owner live-fire: "sign_in
# timed out after 18s (attempts=2, framesIn=24)"; mock S7 timed
# the 30s-tail burn at exactly the 10s first-attempt budget).
def _src100_ok():
    import inspect as _i100
    src = _i100.getsource(_ub87.UserbotManager.login_step)
    return "client.sign_in(" not in src and "_sign_in_code_raw" in src and "_check_password_raw" in src
check("login path uses raw invokes, not client.sign_in chain", _src100_ok())
class _Stub100:
    def __init__(self):
        self.authorized = False
        self.calls = []
        self.finish_done = False
        self._mb_entity_cache = _types80.SimpleNamespace(set_self_user=lambda *a, **k: None)
    async def connect(self, *a, **k):
        pass
    async def disconnect(self):
        pass
    def is_connected(self):
        return True
    async def is_user_authorized(self):
        return self.authorized
    async def get_me(self):
        if self.authorized:
            return _types80.SimpleNamespace(id=555001, username="sylvieowner")
        return None
    async def _on_login(self, user):
        await _asyncio80.sleep(6)
        self.finish_done = True
    async def __call__(self, request):
        kind = getattr(request, "_kind", "?")
        self.calls.append(kind)
        _user100 = _types80.SimpleNamespace(id=555001, username="sylvieowner", bot=False, access_hash=999)
        if kind == "sign_in":
            self.authorized = True
            return _types80.SimpleNamespace(user=_user100)
        if kind == "get_password":
            return _types80.SimpleNamespace(kind="pwd100")
        if kind == "check_password":
            self.authorized = True
            return _types80.SimpleNamespace(user=_user100)
        raise RuntimeError("stub100 unhandled %r" % (kind,))
_stub100 = _Stub100()
_prev100 = _mgr80.client
_mgr80.client = _stub100
_mgr80.state["stage"] = "connected"
_mgr80.state["loggedIn"] = False
_mgr80._pending_phone = "+989103464420"
_mgr80._pending_hash = "hash100"
import time as _time100
_t100 = _time100.time()
_r100a = _mgr80.login_step("code", "161353")
_el100 = _time100.time() - _t100
check("raw sign_in returns logged_in without waiting for _on_login tail",
      _r100a.get("stage") == "logged_in" and _el100 < 5.0 and not _stub100.finish_done
      and _stub100.calls.count("sign_in") == 1,
      "%s elapsed=%.2f finish_done=%s calls=%s" % (_r100a, _el100, _stub100.finish_done, _stub100.calls))
check("raw sign_in marks client authorized synchronously",
      _stub100.authorized is True and getattr(_stub100, "_authorized", None) is True)
_stub100.calls = []
_mgr80._pending_phone = "+989103464420"
_mgr80._pending_hash = "hash100"
_r100b = _mgr80.login_step("code", "161353")
check("code step pre-probe short-circuits authorized session (no resubmit)",
      _r100b.get("stage") == "logged_in" and "sign_in" not in _stub100.calls, str(_r100b))
_stub100b = _Stub100()
_mgr80.client = _stub100b
_mgr80.state["loggedIn"] = False
_r100c = _mgr80.login_step("password", "secretpw")
check("raw password flow (GetPassword+compute+CheckPassword) logs in",
      _r100c.get("stage") == "logged_in" and _stub100b.calls.count("get_password") == 1
      and _stub100b.calls.count("check_password") == 1,
      "%s calls=%s" % (_r100c, _stub100b.calls))
_mgr80.client = _prev100
_mgr80.state["stage"] = "connected"

# Login owns its client: separators in the code, and a client that
# cannot come back is replaced instead of being declared connected.
_stubA = _Stub98()
_prevA = _mgr80.client
_mgr80.client = _stubA
_mgr80.state["stage"] = "connected"
_mgr80._pending_phone, _mgr80._pending_hash = "+989100000000", "hashA"
_rA = _mgr80.login_step("code", "1-2-\u06f3 4-5")
check("login code strips separators and normalizes Persian digits",
      _rA.get("stage") == "logged_in" and _stubA.signin_calls[0]["code"] == "12345", str(_rA))
check("login releases client ownership afterwards", _mgr80._login_busy == 0)

class _DeadStub(_Stub99):
    async def connect(self, *a, **k):
        self.alive = False  # corrupted sender: never comes back
    async def send_code_request(self, phone):
        self.alive = False
        raise ConnectionError("Cannot send requests while disconnected")
_dead = _DeadStub()
_origMake = _mgr80._make_client
_mgr80._make_client = lambda: _Stub99()
_mgr80.client = _dead
_mgr80.state["stage"] = "connected"
_rB = _mgr80.login_step("start", "+989100000000")
check("dead client is replaced by a fresh one during login",
      _rB.get("stage") == "code_sent" and _mgr80.client is not _dead, str(_rB))
_mgr80._make_client = _origMake
_mgr80.client = _prevA
# Cycle 102: Worker jobs carry chatId as a string; caches are int-keyed.
_mgr80._entity_cache[9230279480] = "ENT102"
_r102 = _asyncio80.run_coroutine_threadsafe(_mgr80._resolve("9230279480"), _mgr80.loop).result(timeout=10)
check("resolve accepts string chatId against int cache", _r102 == "ENT102", str(_r102))
_mgr80._remember_sent("9230279480", 424242)
check("remember_sent stores int key (echo suppression parity)",
      (9230279480, 424242) in _mgr80._sent_ids and ("9230279480", 424242) not in _mgr80._sent_ids)
_mgr80._sent_ids.pop((9230279480, 424242), None)
del _mgr80._entity_cache[9230279480]
_mgr80.state["stage"] = "connected"

# Userbot send/receive safety.
import asyncio as _aio
import threading as _th
_m = type(_mgr80)(_mgr80.workspace, client_factory=lambda *a: None)

class _Sent:
    id = 5

class _SendStub:
    def __init__(self, error=None):
        self.error, self.sent, self.asked = error, [], []
    async def send_message(self, ent, text, parse_mode="html", reply_to=None):
        self.sent.append((text, parse_mode))
        if self.error and len(self.sent) == 1:
            raise self.error
        return _Sent()
    async def get_entity(self, cand):
        self.asked.append(cand)
        raise ValueError("unknown")

_loop = _aio.new_event_loop()
_t = _th.Thread(target=_loop.run_forever, daemon=True)
_t.start()
_m.loop = _loop
_m.client = _SendStub()
_aio.run_coroutine_threadsafe(_m._resolve(-1001234), _loop).result(5)
check("group id is never retried as a positive user id", all(c < 0 for c in _m.client.asked), str(_m.client.asked))
_m._entity_cache[1] = object()
_m.client = _SendStub(ValueError("bad html"))
_r = _m.send_message(1, "<b>a &lt; b</b>")
check("parse fallback sends clean plain text", _r.get("ok") and _m.client.sent[1] == ("a < b", None), str(_m.client.sent))
_m.client = _SendStub(ConnectionError("lost"))
_r = _m.send_message(1, "x")
check("transport error never double-sends", not _r.get("ok") and len(_m.client.sent) == 1, str(_r))
_loop.call_soon_threadsafe(_loop.stop)
_t.join(timeout=5)
_m.events.put_nowait({"msgId": 1})
_m.requeue_events(_m.drain_events())
_again = _m.drain_events()
_m.requeue_events(_again)
check("a failed poll requeues an event exactly once", len(_again) == 1 and not _m.drain_events())

# ── Cycle 103: Userbot identity extraction, lookup_target & group_only privacy ──
_pb_u = _types80.SimpleNamespace(user_id=555111)
_pb_c = _types80.SimpleNamespace(chat_id=777222)
_pb_ch = _types80.SimpleNamespace(channel_id=888333)
check("_peer_bot_id converts int/PeerUser/PeerChat/PeerChannel cleanly",
      _mgr80._peer_bot_id(123) == 123
      and _mgr80._peer_bot_id(-100999) == -100999
      and _mgr80._peer_bot_id(_pb_u) == 555111
      and _mgr80._peer_bot_id(_pb_c) == -777222
      and _mgr80._peer_bot_id(_pb_ch) == -100888333)

_es_u = _mgr80._entity_summary(_types80.SimpleNamespace(id=9911, first_name="Ali", last_name="R", username="ali_r", bot=False, premium=True, verified=True, phone="989121112233", photo=_types80.SimpleNamespace(dc_id=4)))
check("_entity_summary formats Telethon user cleanly with non-sensitive badges and NO phone leak",
      _es_u["id"] == 9911 and _es_u["name"] == "Ali R" and _es_u["username"] == "ali_r" and _es_u["kind"] == "user"
      and _es_u["isPremium"] is True and _es_u["isVerified"] is True and _es_u.get("dcId") == 4 and "phone" not in _es_u)
_es_c = _mgr80._entity_summary(_types80.SimpleNamespace(channel_id=3344, title="NewsCh", username="news_ch", broadcast=True, participants_count=2500))
check("_entity_summary formats Telethon channel cleanly",
      _es_c["id"] == -1003344 and _es_c["name"] == "NewsCh" and _es_c["kind"] == "channel" and _es_c.get("memberCount") == 2500)

_ev_enriched = _types80.SimpleNamespace(
    chat=_types80.SimpleNamespace(id=-100999, title="Grp", username=None),
    chat_id=-100999,
    is_private=False,
    is_group=True,
    is_channel=False,
    sender_id=1001,
    sender=_types80.SimpleNamespace(id=1001, first_name="پدر", last_name="", username="father_dev", bot=False),
    message=_types80.SimpleNamespace(
        id=88,
        message="/id NoUname",
        reply_to_msg_id=77,
        fwd_from=_types80.SimpleNamespace(from_id=_types80.SimpleNamespace(user_id=998877), from_name=None),
        entities=[_types80.SimpleNamespace(user_id=665544, offset=4, length=7)],
    ),
)
async def _get_reply_msg():
    return _types80.SimpleNamespace(
        sender=_types80.SimpleNamespace(id=223344, first_name="Sara", last_name="", username="sara_d", bot=False),
        fwd_from=_types80.SimpleNamespace(from_id=_types80.SimpleNamespace(channel_id=555), from_name=None),
    )
_ev_enriched.get_reply_message = _get_reply_msg
_ser103 = _mgr80.serialize_event(_ev_enriched)
_aio.run_coroutine_threadsafe(_mgr80._enrich_event_identities(_ev_enriched, _ser103), _mgr80.loop).result(5)
check("serialize_event + _enrich_event_identities surface reply, forward & text_mention IDs",
      _ser103["replyToFromId"] == 223344
      and _ser103["replyToFromName"] == "Sara"
      and _ser103["replyToFwdId"] == -100555
      and _ser103["forwardFromId"] == 998877
      and len(_ser103["mentions"]) == 1 and _ser103["mentions"][0]["id"] == 665544,
      str(_ser103))

class _LookupClientStub:
    def __init__(self):
        self.dialog_searched = False
        self.entities_asked = []
    async def get_entity(self, target):
        self.entities_asked.append(target)
        if isinstance(target, int) and target == -100999:
            return _types80.SimpleNamespace(id=999, title="Grp")
        if target == "@public_u":
            return _types80.SimpleNamespace(id=777888, first_name="Pub", last_name="", username="public_u", bot=False)
        raise ValueError("not found")
    async def get_participants(self, ent, search="", limit=15):
        if "بهرام" in search or "bahram" in search.lower():
            return [_types80.SimpleNamespace(id=98989898, first_name="بهرام", last_name="", username="bahram_dev", bot=False)]
        return []
    async def iter_dialogs(self, limit=80):
        self.dialog_searched = True
        if False:
            yield None

_m103 = type(_mgr80)(_mgr80.workspace, client_factory=lambda *a: None)
_loop103 = _aio.new_event_loop()
_t103 = _th.Thread(target=_loop103.run_forever, daemon=True)
_t103.start()
_m103.loop = _loop103
_m103.client = _LookupClientStub()
_m103.state["loggedIn"] = True

# String bot_id coerced to int cleanly in _resolve!
_res_int = _aio.run_coroutine_threadsafe(_m103._resolve("-100999"), _loop103).result(5)
check("_resolve coerces string peer ID to int", _res_int is not None and -100999 in _m103.client.entities_asked)

# Group lookup finds participant & NEVER searches owner's personal dialogs when group_only=True
_lu_grp = _m103.lookup_target("-100999", "بهرام", group_only=True)
check("lookup_target resolves group participant without touching personal dialogs",
      _lu_grp.get("ok") and _lu_grp["matches"][0]["id"] == 98989898 and not _m103.client.dialog_searched,
      str(_lu_grp))

_lu_miss = _m103.lookup_target("-100999", "UnknownName", group_only=True)
check("lookup_target group_only=True blocks personal dialog enumeration on name miss",
      _lu_miss.get("ok") and _lu_miss["matches"] == [] and not _m103.client.dialog_searched)

_lu_num_grp = _m103.lookup_target("-100999", "777888", group_only=True)
check("lookup_target group_only=True blocks private session lookup by bare numeric ID",
      777888 not in _m103.client.entities_asked and not _lu_num_grp.get("matches"))

_lu_uname = _m103.lookup_target("-100999", "@public_u", group_only=True)
check("lookup_target resolves explicit @username via get_entity",
      _lu_uname.get("ok") and _lu_uname["matches"][0]["id"] == 777888, str(_lu_uname))

_loop103.call_soon_threadsafe(_loop103.stop)
_t103.join(timeout=5)

check("userbot_lookup registered in JOB_HANDLERS and blocked in _PLAN_FORBIDDEN",
      "userbot_lookup" in agent.JOB_HANDLERS and "userbot_lookup" in agent._PLAN_FORBIDDEN)

# Cycle 108: adaptive polling, wake_callback, self_update safety, free-llm-apis seed
_fast_sleeps = [agent._poll_sleep(idle=False) for _ in range(30)]
_idle_sleeps = [agent._poll_sleep(idle=True) for _ in range(30)]
check("adaptive _poll_sleep fast bounds", all(0.74 * agent.POLL_INTERVAL <= x <= 1.26 * agent.POLL_INTERVAL for x in _fast_sleeps))
check("adaptive _poll_sleep idle backs off beyond fast", min(_idle_sleeps) > agent.POLL_INTERVAL * 2 and all(x <= 1.26 * agent.IDLE_POLL_INTERVAL for x in _idle_sleeps))

# wake_callback fires on inbound userbot event
_woken = []
_m108_wake = type(_mgr80)(_mgr80.workspace, client_factory=lambda *a: None, wake_callback=lambda: _woken.append(1))
_loop108 = _aio.new_event_loop()
_t108 = _th.Thread(target=_loop108.run_forever, daemon=True)
_t108.start()
_m108_wake.loop = _loop108
_ev108 = _types80.SimpleNamespace(
    is_private=True, is_group=False, is_channel=False, out=False,
    chat=_types80.SimpleNamespace(id=555666, title=""),
    sender=_types80.SimpleNamespace(id=555666, first_name="Owner", last_name="", username="own", bot=False),
    sender_id=555666,
    message=_types80.SimpleNamespace(id=991, message="/id", reply_to_msg_id=None, fwd_from=None, entities=None, file=None, photo=None),
)
_aio.run_coroutine_threadsafe(_m108_wake._on_event(_ev108), _loop108).result(5)
_loop108.call_soon_threadsafe(_loop108.stop)
_t108.join(timeout=5)
check("UserbotManager wake_callback invoked on _on_event", len(_woken) == 1)

# _validate_update_ref checks
check("_validate_update_ref accepts main, empty default & branch",
      agent._validate_update_ref("main") == "main"
      and agent._validate_update_ref("") == "main"
      and agent._validate_update_ref(None) == "main"
      and agent._validate_update_ref("release/v1.2") == "release/v1.2")
check("_validate_update_ref rejects traversal, hidden & flags",
      agent._validate_update_ref("../etc") is None
      and agent._validate_update_ref("-rf") is None
      and agent._validate_update_ref("/abs") is None
      and agent._validate_update_ref(".hidden") is None
      and agent._validate_update_ref("a//b") is None
      and agent._validate_update_ref("   ") is None)

# _extract_agent_tarball checks safe extraction & rejects path traversal / symlinks
import io as _io108
import tarfile as _tf108
import tempfile as _tmp108

def _build_tar(items):
    buf = _io108.BytesIO()
    with _tf108.open(fileobj=buf, mode="w:gz") as tf:
        for name, data, kind in items:
            ti = _tf108.TarInfo(name=name)
            if kind == "sym":
                ti.type = _tf108.SYMTYPE
                ti.linkname = "/etc/passwd"
                tf.addfile(ti)
            else:
                ti.size = len(data)
                tf.addfile(ti, _io108.BytesIO(data))
    return buf.getvalue()

with _tmp108.TemporaryDirectory() as _td108:
    _stage_ok = Path(_td108) / "stage_ok"
    _good_tar = _build_tar([
        ("repo-main/agent/sylvie_agent.py", b"X = 1\n", "file"),
        ("repo-main/agent/userbot.py", b"Y = 2\n", "file"),
        ("repo-main/worker/index.js", b"ignored", "file"),
    ])
    _ext_ok = agent._extract_agent_tarball(_good_tar, _stage_ok)
    check("_extract_agent_tarball extracts valid agent/*.py and ignores worker/",
          Path("sylvie_agent.py") in _ext_ok and not (_stage_ok / "worker" / "index.js").exists())

    _trav_tar = _build_tar([
        ("repo-main/agent/sylvie_agent.py", b"X = 1\n", "file"),
        ("repo-main/agent/../../escape.py", b"EVIL = 1\n", "file"),
        ("repo-main/agent/sym.py", b"", "sym"),
    ])
    _stage_trav = Path(_td108) / "stage_trav"
    _ext_trav = agent._extract_agent_tarball(_trav_tar, _stage_trav)
    check("_extract_agent_tarball rejects/ignores traversal & symlinks",
          Path("sylvie_agent.py") in _ext_trav
          and not (_stage_trav.parent / "escape.py").exists()
          and not (_stage_trav / "sym.py").exists())

    _bad_tar = _build_tar([
        ("repo-main/agent/sylvie_agent.py", b"def broken(:\n", "file"),
    ])
    _compile_failed = False
    try:
        agent._extract_agent_tarball(_bad_tar, Path(_td108) / "stage_bad")
    except Exception:
        _compile_failed = True
    check("_extract_agent_tarball rejects invalid python syntax before swap", _compile_failed)

check("self_update registered in JOB_HANDLERS and blocked in _PLAN_FORBIDDEN",
      "self_update" in agent.JOB_HANDLERS and "self_update" in agent._PLAN_FORBIDDEN)
_cron_self = agent.run_cron_job({"action": "add", "schedule": {"kind": "every", "everySec": 60}, "payload": {"type": "job", "kind": "self_update"}})
check("cron rejects self_update job payload", not _cron_self.get("ok"))

# free-llm-apis skill seed
agent.ensure_seed_skills()
check("free-llm-apis skill seeded into workspace", (agent.WORKSPACE / "skills" / "free-llm-apis" / "SKILL.md").is_file())
check("osint-exposure skill seeded into workspace", (agent.WORKSPACE / "skills" / "osint-exposure" / "SKILL.md").is_file())

# Cycle 110: idcheck_deep registered in JOB_HANDLERS, banned from plans, and probes sites cleanly with mock opener
check("idcheck_deep registered in JOB_HANDLERS and blocked in _PLAN_FORBIDDEN",
      "idcheck_deep" in agent.JOB_HANDLERS and "idcheck_deep" in agent._PLAN_FORBIDDEN)
_orig_opener = agent._OPENER
try:
    class _FakeResp:
        def __init__(self, status=200, url="https://github.com/testuser", body=b"ok"):
            self.status = status
            self._url = url
            self._body = body
        def geturl(self): return self._url
        def read(self, n=-1): return self._body[:n] if n > 0 else self._body
        def __enter__(self): return self
        def __exit__(self, *a): return False

    class _FakeOpener:
        def open(self, req, timeout=4):
            u = req.full_url if hasattr(req, "full_url") else str(req)
            if "github.com/testuser" in u or "pypi.org/user/testuser" in u:
                return _FakeResp(200, u, b'{"username":"testuser"}')
            raise urllib.error.HTTPError(u, 404, "Not Found", {}, None)

    agent._OPENER = _FakeOpener()
    _deep_res = agent.run_idcheck_deep({"username": "testuser"})
    check("idcheck_deep returns ok JSON", _deep_res.get("ok"))
    _deep_json = json.loads(_deep_res.get("output") or "{}")
    check("idcheck_deep scans 43 MIT sites & detects GitHub + PyPI",
          _deep_json.get("scannedCount") == 43
          and any(s.get("name") == "GitHub" for s in (_deep_json.get("foundSites") or []))
          and any("PyPI" in e for e in (_deep_json.get("extraFindings") or [])))
finally:
    agent._OPENER = _orig_opener

# ── Cycle 111: Telethon CancelledError translation, storm monitor, pre/post-wire send safety & queue TTL ──
import asyncio as _aio111
import time as _time111
from unittest import mock as _mock111

# 1) _zero_time_offset clears skewed MTProtoState fields
class _State111:
    time_offset = 9876
    _ignore_count = 19
class _Sender111:
    _state = _State111()
class _ClientStub111:
    _sender = _Sender111()
_c111 = _ClientStub111()
_ub80mod._zero_time_offset(_c111)
check("_zero_time_offset zeroes skewed time_offset and _ignore_count",
      _c111._sender._state.time_offset == 0 and _c111._sender._state._ignore_count == 0)

# 2) _StormMonitor triggers on consecutive ignores or security storm
_sm111 = _ub80mod._StormMonitor(window_sec=30, ignore_threshold=3, suppress_sec=30)
check("_StormMonitor ignores first two warnings",
      _sm111.observe("very new message") is None and _sm111.observe("very old message") is None)
check("_StormMonitor trips on 3rd ignore",
      bool(_sm111.observe("very new message")))
_sm111_sec = _ub80mod._StormMonitor(window_sec=30, ignore_threshold=12, suppress_sec=30)
check("_StormMonitor trips immediately on security error",
      "security" in (_sm111_sec.observe("SECURITY ERROR: too many messages had to be ignored") or ""))

# 3) Genuine task cancellation vs Telethon sender-teardown CancelledError
async def _probe_genuine_cancel():
    t = _aio111.current_task()
    with _mock111.patch.object(t, "cancelling", return_value=1, create=True):
        return _ub80mod._task_is_cancelling()
check("_task_is_cancelling detects real outer task cancellation",
      _aio111.run(_probe_genuine_cancel()))

async def _run_cancelling_check():
    return _ub80mod._task_is_cancelling()
check("_task_is_cancelling is False when task is not cancelling",
      _aio111.run(_run_cancelling_check()) is False)

# 4) Pre-wire vs post-wire CancelledError in send_message (no blind double-send, recovers cleanly)
class _WireCancelMgr(_ub80mod.UserbotManager):
    def __init__(self, ws_dir, post_wire=False, landed=False, fail_history=False):
        super().__init__(ws_dir)
        self._post_wire = post_wire
        self._landed = landed
        self._fail_history = fail_history
        self.calls = 0
        self.reconnects = 0
        self.state["stage"] = "connected"
        self.state["loggedIn"] = True
        self.loop = _aio111.new_event_loop()
        self._thread = _th.Thread(target=self.loop.run_forever, daemon=True)
        self._thread.start()
        mgr = self
        class _Cli:
            def is_connected(self): return True
            async def get_entity(self, target): return target
            async def send_message(self, ent, text, **kw):
                mgr.calls += 1
                if mgr.calls == 1:
                    if mgr._post_wire:
                        _ub80mod._RELAY_STATS["out"] += 1
                    raise _aio111.CancelledError()  # empty message like Telethon disconnect()
                return type("Msg", (), {"id": 4242})()
            async def get_messages(self, ent, limit=3):
                if mgr._fail_history:
                    raise TimeoutError("history lookup failed")
                if mgr._landed:
                    return [type("Msg", (), {"id": 9991, "out": True, "message": "hello <b>world</b>"})()]
                return []
        self.client = _Cli()
    def _can_reconnect_client(self): return True
    async def _force_reconnect(self, *args, **kwargs):
        self.reconnects += 1
        return True
    def stop_loop(self):
        self.loop.call_soon_threadsafe(self.loop.stop)
        self._thread.join(timeout=2)
        self.loop.close()

with _tmp108.TemporaryDirectory() as _ws111:
    _m_pre = _WireCancelMgr(_ws111, post_wire=False)
    try:
        _r_pre = _m_pre.send_message(123456, "hello pre-wire")
        check("pre-wire CancelledError reconnects and sends without double-send",
              _r_pre.get("ok") and _r_pre.get("messageId") == 4242 and _m_pre.calls == 2 and _m_pre.reconnects == 1,
              str(_r_pre))
    finally:
        _m_pre.stop_loop()

    _m_post_ok = _WireCancelMgr(_ws111, post_wire=True, landed=True)
    try:
        _r_post_ok = _m_post_ok.send_message(123456, "hello <b>world</b>")
        check("post-wire CancelledError detects landed message via get_messages (no duplicate send)",
              _r_post_ok.get("ok") and _r_post_ok.get("messageId") == 9991 and _m_post_ok.calls == 1,
              str(_r_post_ok))
    finally:
        _m_post_ok.stop_loop()

    _m_post_ambig = _WireCancelMgr(_ws111, post_wire=True, landed=False, fail_history=True)
    try:
        _r_post_ambig = _m_post_ambig.send_message(123456, "hello uncertain")
        check("post-wire unconfirmed CancelledError refuses duplicate send and tags framesOut diagnostic",
              (not _r_post_ambig.get("ok"))
              and _m_post_ambig.calls == 1
              and "framesOut=" in str(_r_post_ambig.get("error") or ""),
              str(_r_post_ambig))
    finally:
        _m_post_ambig.stop_loop()

    _m_post_missed = _WireCancelMgr(_ws111, post_wire=True, landed=False, fail_history=False)
    try:
        _r_post_missed = _m_post_missed.send_message(123456, "hello confirmed missed")
        check("post-wire CancelledError retries safely when get_messages proves message did not land",
              _r_post_missed.get("ok") and _r_post_missed.get("messageId") == 4242 and _m_post_missed.calls == 2,
              str(_r_post_missed))
    finally:
        _m_post_missed.stop_loop()

# 5) execute_job must catch BaseException (asyncio.CancelledError) and return structured _err instead of crashing
_orig_send_h = agent.JOB_HANDLERS["userbot_send"]
try:
    def _boom_cancel(_job):
        raise _aio111.CancelledError()
    agent.JOB_HANDLERS["userbot_send"] = _boom_cancel
    _exec_res = agent.execute_job({"id": "j-cancel-111", "kind": "userbot_send", "chatId": "1", "text": "x"})
    check("execute_job catches asyncio.CancelledError (BaseException) into clean _err",
          (not _exec_res.get("ok")) and "CancelledError" in str(_exec_res.get("error") or ""))
finally:
    agent.JOB_HANDLERS["userbot_send"] = _orig_send_h

# 6) expiresAt guards on userbot_send, userbot_file, userbot_edit, userbot_action
_past_ms = int((_time111.time() - 60) * 1000)
check("run_userbot_send skips expired queued jobs cleanly",
      (not agent.run_userbot_send({"chatId": "1", "text": "hi", "expiresAt": _past_ms}).get("ok"))
      and "expired" in agent.run_userbot_send({"chatId": "1", "text": "hi", "expiresAt": _past_ms}).get("error", ""))
check("run_userbot_action skips expired typing actions as ok",
      agent.run_userbot_action({"chatId": "1", "action": "typing", "expiresAt": _past_ms}).get("ok"))
check("run_userbot_file skips expired file uploads cleanly",
      "expired" in agent.run_userbot_file({"chatId": "1", "contentB64": "QQ==", "expiresAt": _past_ms}).get("error", ""))
check("run_userbot_edit skips expired edits cleanly",
      "expired" in agent.run_userbot_edit({"chatId": "1", "messageId": 1, "text": "x", "expiresAt": _past_ms}).get("error", ""))

# 7) telethon-resilience seed skill present
agent.ensure_seed_skills()
_tr_skill = agent.WORKSPACE / "skills" / "telethon-resilience" / "SKILL.md"
check("telethon-resilience skill seeded with CancelledError guard docs",
      _tr_skill.is_file() and "CancelledError" in _tr_skill.read_text(encoding="utf-8"))

# 8) Cycle 112: agent-security seed skill, run_idcheck_deep timeout resilience, VoiceEngine probe cache & download bounds
_as_skill = agent.WORKSPACE / "skills" / "agent-security" / "SKILL.md"
check("agent-security skill seeded with OWASP LLM/Agentic guardrails",
      _as_skill.is_file() and "SSRF" in _as_skill.read_text(encoding="utf-8"))

check("_probe_one_site rejects non-https URL templates",
      agent._probe_one_site("InsecureSite", {"url": "http://example.com/{username}"}, "alice") is None)

import concurrent.futures as _cf112
_orig_as_completed112 = _cf112.as_completed
try:
    def _timeout_as_completed(_futs, timeout=None):
        raise _cf112.TimeoutError("simulated site probe timeout")
    _cf112.as_completed = _timeout_as_completed
    _deep_res112 = agent.run_idcheck_deep({"username": "testuser112"})
    check("run_idcheck_deep handles TimeoutError gracefully without raising",
          bool(_deep_res112.get("ok")), str(_deep_res112))
finally:
    _cf112.as_completed = _orig_as_completed112

import voice_engine as _ve112
with _tmp108.TemporaryDirectory() as _vws112:
    _ve = _ve112.VoiceEngine(_Path108(_vws112) if "_Path108" in globals() else __import__("pathlib").Path(_vws112))
    _probe_calls = {"n": 0}
    def _fake_probe_piper(_eb, _ep):
        _probe_calls["n"] += 1
        return None
    _ve._probe_piper = _fake_probe_piper
    _ve.find_piper()
    _ve.find_piper()
    check("VoiceEngine.find_piper caches probe results within TTL", _probe_calls["n"] == 1)
    check("VoiceEngine._download_file rejects non-https URLs",
          _ve._download_file("http://insecure.example/model.onnx", _ve.piper_dir / "x.onnx") is False)
    class _InfiniteResp112:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self, n): return b"A" * 65536
    class _FakeOpener112:
        def open(self, req, timeout=None): return _InfiniteResp112()
    _ve.opener = _FakeOpener112()
    _capped_ok = _ve._download_file("https://example.invalid/huge.onnx", _ve.piper_dir / "huge.onnx", min_bytes=1, max_bytes=130000)
    check("VoiceEngine._download_file aborts streams exceeding max_bytes and cleans .part",
          _capped_ok is False and not (_ve.piper_dir / "huge.onnx.part").exists())

# Cycle 120: workspace symlinks must not let read/write escape the workspace.
import tempfile as _tf120
_root120 = Path(_tf120.mkdtemp(prefix="sylvie120-"))
_ws120 = _root120 / "ws"
_out120 = _root120 / "outside"
_ws120.mkdir()
_out120.mkdir()
(_out120 / "target.txt").write_text("ORIGINAL", encoding="utf-8")
try:
    (_ws120 / "linkdir").symlink_to(_out120, target_is_directory=True)
    (_ws120 / "linkfile.txt").symlink_to(_out120 / "target.txt")
    _orig_ws120 = agent.WORKSPACE
    agent.WORKSPACE = _ws120.resolve()
    try:
        r1 = agent.execute_job({"kind": "write", "path": "linkdir/new.txt", "content": "PWNED"})
        check("write through symlinked directory refused", not r1["ok"], str(r1)[:120])
        check("symlinked directory: outside file not created", not (_out120 / "new.txt").exists())
        r2 = agent.execute_job({"kind": "write", "path": "linkfile.txt", "content": "PWNED"})
        check("write through symlinked file refused", not r2["ok"], str(r2)[:120])
        check("symlinked file: outside content unchanged", (_out120 / "target.txt").read_text(encoding="utf-8") == "ORIGINAL")
        r3 = agent.execute_job({"kind": "read", "path": "linkfile.txt"})
        check("read through symlinked file refused", not r3["ok"], str(r3)[:120])
        r4 = agent.execute_job({"kind": "write", "path": "notes/ok.txt", "content": "fine"})
        check("normal write inside workspace still works", r4["ok"], str(r4)[:120])
    finally:
        agent.WORKSPACE = _orig_ws120
finally:
    import shutil as _sh120
    _sh120.rmtree(_root120, ignore_errors=True)


# Cycle 131: proxy_setup builders + orchestration with fake runner.
try:
    _cfg131 = agent._xray_server_config("uuid-131", "PRIV131", "abcd1234", "www.google.com", 8443, include_test=True)
    check("xray cfg test inbound present", len(_cfg131["inbounds"]) == 2 and _cfg131["inbounds"][1]["protocol"] == "socks", str(_cfg131)[:160])
    _cfg131f = agent._xray_server_config("uuid-131", "PRIV131", "abcd1234", "www.google.com", 443, include_test=False)
    _inb131 = _cfg131f["inbounds"][0]
    check("xray cfg final single inbound", len(_cfg131f["inbounds"]) == 1 and _inb131["port"] == 443, str(_cfg131f)[:160])
    check("xray cfg reality shape", _inb131["streamSettings"]["security"] == "reality" and _inb131["streamSettings"]["realitySettings"]["serverNames"] == ["www.google.com"] and _inb131["settings"]["clients"][0]["flow"] == "xtls-rprx-vision", str(_inb131)[:200])
    _uri131 = agent._xray_client_uri("uuid-131", "203.0.113.7", 8443, "PUB131", "abcd1234", "www.google.com")
    check("client uri carries pbk/sid/flow", "pbk=PUB131" in _uri131 and "sid=abcd1234" in _uri131 and "flow=xtls-rprx-vision" in _uri131 and "security=reality" in _uri131, _uri131)
    check("client uri has no private key", "PRIV131" not in _uri131)
    check("scrub removes secrets", agent._proxy_scrub("k=PRIV131 u=uuid-131", ["PRIV131", "uuid-131"]) == "k=*** u=***")
    check("arch asset map", agent._xray_arch_asset("x86_64") == "Xray-linux-64.zip" and agent._xray_arch_asset("aarch64") == "Xray-linux-arm64-v8a.zip" and agent._xray_arch_asset("mips") is None)
    _pk131, _pb131 = agent._parse_x25519("PrivateKey: abc\nPublicKey: def\n")
    check("x25519 parse", (_pk131, _pb131) == ("abc", "def"), str((_pk131, _pb131)))

    _root131 = Path(tempfile.mkdtemp(prefix="sylvie131-"))
    _pdir131 = _root131 / "proxy"
    _pdir131.mkdir()
    (_pdir131 / "xray").write_text("#!/bin/sh\nexit 0\n")
    os.chmod(_pdir131 / "xray", 0o755)
    _saved131 = (agent.PROXY_DIR, agent.XRAY_BIN, agent.XRAY_CFG, agent.XRAY_STATE, agent.XRAY_LOG)
    agent.PROXY_DIR, agent.XRAY_BIN, agent.XRAY_CFG, agent.XRAY_STATE, agent.XRAY_LOG = (
        _pdir131, _pdir131 / "xray", _pdir131 / "config.json", _pdir131 / "enabled.json", _pdir131 / "xray.log")
    _spawn131 = []
    _orig_run131, _orig_spawn131 = agent._proxy_run, agent._proxy_spawn
    _orig_tcp131, _orig_port131 = agent._tcp_ok, agent._port_free
    agent._tcp_ok = lambda h, p, timeout=3: True
    agent._port_free = lambda p: int(p) == 8443
    def _fake_spawn131(argv):
        _spawn131.append(list(argv))
        return 4242
    agent._proxy_spawn = _fake_spawn131
    def _fake_run131(cmd, timeout=120):
        joined = " ".join(str(c) for c in cmd)
        if "api.ipify.org" in joined:
            return 0, "203.0.113.7\n", ""
        if joined.endswith("version"):
            return 0, "Xray 25.1.1 (Xray, Penetrates Everything.)\n", ""
        if joined.endswith("x25519"):
            return 0, "PrivateKey: PRIV131\nPublicKey: PUB131\n", ""
        if "generate_204" in joined:
            return 0, "204", ""
        return 0, "ok", ""
    agent._proxy_run = _fake_run131
    try:
        _res131 = agent.run_proxy_setup({})
        check("proxy setup ok (fake runner)", _res131["ok"], str(_res131)[:200])
        check("proxy output has client uri + pbk", "vless://" in _res131["output"] and "pbk=PUB131" in _res131["output"], _res131["output"][:300])
        check("proxy output never leaks private key", "PRIV131" not in _res131["output"])
        check("proxy spawned twice (test+final)", len(_spawn131) == 2, str(_spawn131)[:200])
        _fin131 = json.loads(agent.XRAY_CFG.read_text(encoding="utf-8"))
        check("final config has no test inbound", len(_fin131["inbounds"]) == 1, str(_fin131)[:160])
        _state131 = json.loads(agent.XRAY_STATE.read_text(encoding="utf-8"))
        check("enabled state written (port 8443)", _state131.get("port") == 8443 and _state131.get("pid") == 4242, str(_state131)[:160])
        # supervision: dead pid -> respawn on next ensure
        _state131["pid"] = 424242
        agent.XRAY_STATE.write_text(json.dumps(_state131), encoding="utf-8")
        agent._XRAY_LAST_ENSURE[0] = 0.0
        _spawn131.clear()
        agent._ensure_proxy_running()
        check("ensure respawns dead proxy", len(_spawn131) == 1, str(_spawn131)[:160])
        # failure path: self-test curl fails -> err, no fresh enabled state
        agent.XRAY_STATE.unlink(missing_ok=True)
        def _fake_run_fail131(cmd, timeout=120):
            joined = " ".join(str(c) for c in cmd)
            if "generate_204" in joined:
                return 0, "000", ""
            return _fake_run131(cmd, timeout)
        agent._proxy_run = _fake_run_fail131
        _resF131 = agent.run_proxy_setup({})
        check("proxy selftest failure is honest err", (not _res131["ok"]) is False and not _resF131["ok"] and "selftest" in (_resF131.get("error") or ""), str(_resF131)[:200])
        check("failed setup writes no enabled state", not agent.XRAY_STATE.exists())
    finally:
        agent._proxy_run, agent._proxy_spawn = _orig_run131, _orig_spawn131
        agent._tcp_ok, agent._port_free = _orig_tcp131, _orig_port131
        agent.PROXY_DIR, agent.XRAY_BIN, agent.XRAY_CFG, agent.XRAY_STATE, agent.XRAY_LOG = _saved131
    import shutil as _sh131
    _sh131.rmtree(_root131, ignore_errors=True)
except Exception as _ex131:
    check("cycle131 proxy block crashed", False, "%s: %s" % (type(_ex131).__name__, _ex131))


# ── Cycle 132: bridge transport resilience ──
import urllib.request as _ureq132
import urllib.error as _uerr132
try:
    _orig_opener132 = agent._OPENER
    _orig_probe132 = agent._bridge_probe_opener
    _orig_ss132 = agent._bridge_ss_ports
    _orig_doh132 = agent._bridge_doh_ips
    _orig_factory132 = agent._bridge_opener_for
    _orig_redisc132 = agent._bridge_rediscover
    _orig_managed132 = agent._BRIDGE_MANAGED[0]
    _orig_route132 = dict(agent._BRIDGE_ROUTE)
    _orig_scan132 = agent._BRIDGE_LAST_SCAN[0]
    agent._BRIDGE_MANAGED[0] = False

    agent._bridge_ss_ports = lambda: [10808, 8118]
    agent._bridge_doh_ips = lambda: ["203.0.113.7"]
    _cands132 = agent._bridge_candidates()
    check("132 candidates include ss http+socks and pinned doh",
          "http://127.0.0.1:10808" in _cands132
          and "socks5://127.0.0.1:8118" in _cands132
          and "pinned:203.0.113.7" in _cands132)
    check("132 candidates deduped", len(_cands132) == len(set(_cands132)))
    check("132 ss-port http precedes its socks5",
          _cands132.index("http://127.0.0.1:10808")
          < _cands132.index("socks5://127.0.0.1:10808"))

    check("132 opener_for http/socks/pinned shapes",
          agent._bridge_opener_for("http://127.0.0.1:8118") is not None
          and isinstance(agent._bridge_opener_for("socks5://127.0.0.1:10808"),
                         agent._TunnelOpener)
          and isinstance(agent._bridge_opener_for("pinned:203.0.113.7"),
                         agent._TunnelOpener))

    class _FakeOpener132:
        def __init__(self, good=False):
            self.good = good

        def open(self, req, timeout=4):
            if not self.good:
                raise _uerr132.URLError("no route")

            class _R:
                status = 200

                def read(self, n=-1):
                    return b'{"ok":true}'

                def geturl(self):
                    return req.full_url

                def __enter__(self):
                    return self

                def __exit__(self, *a):
                    return False

            return _R()

    _good132 = _FakeOpener132(good=True)
    _by_cand132 = {"socks5://127.0.0.1:10808": _good132}
    agent._bridge_opener_for = lambda c: _by_cand132.get(c) or _FakeOpener132()
    agent._bridge_probe_opener = lambda op, timeout=4: bool(getattr(op, "good", False))
    agent._BRIDGE_LAST_SCAN[0] = 0.0
    agent._BRIDGE_ROUTE.update({"proxy": "http://127.0.0.1:8118", "via": "test", "at": 0})
    _switched132 = agent._bridge_rediscover("test")
    check("132 rediscover switches to the working socks route",
          _switched132 and agent._OPENER is _good132
          and agent._BRIDGE_ROUTE.get("proxy") == "socks5://127.0.0.1:10808")

    agent._BRIDGE_MANAGED[0] = True
    agent._OPENER = _FakeOpener132()
    _resp132 = _FakeOpener132(good=True)

    def _fake_redisc132(reason=""):
        agent._OPENER = _resp132
        return True

    agent._bridge_rediscover = _fake_redisc132
    _out132 = agent.http_json("POST", "/agent/poll", {"x": 1})
    check("132 http_json retries via rediscovered route", _out132.get("ok") is True)

    class _HttpErrOpener132:
        def open(self, req, timeout=4):
            raise _uerr132.HTTPError(req.full_url, 401, "Unauthorized", {}, None)

    agent._OPENER = _HttpErrOpener132()
    agent._bridge_rediscover = lambda reason="": (_ for _ in ()).throw(
        AssertionError("must not rediscover on HTTPError"))
    try:
        agent.http_json("GET", "/agent/poll")
        check("132 HTTPError propagates (no rotation)", False)
    except _uerr132.HTTPError:
        check("132 HTTPError propagates (no rotation)", True)

    agent._BRIDGE_MANAGED[0] = False
    agent._OPENER = _FakeOpener132()
    agent._bridge_rediscover = lambda reason="": (_ for _ in ()).throw(
        AssertionError("must not scan when unmanaged"))
    try:
        agent.http_json("POST", "/agent/poll", {})
        check("132 unmanaged URLError propagates (no scan)", False)
    except _uerr132.URLError:
        check("132 unmanaged URLError propagates (no scan)", True)

    # Pinned-IP tunnel opener against a real local HTTP stub.
    import http.server as _hs132
    import threading as _th132

    class _Stub132(_hs132.BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path.startswith("/health/live"):
                body = b'{"status":"pass","version":"test"}'
                self.send_response(200)
            else:
                body = b"nope"
                self.send_response(404)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass

    _srv132 = _hs132.ThreadingHTTPServer(("127.0.0.1", 0), _Stub132)
    _port132 = _srv132.server_address[1]
    _th132.Thread(target=_srv132.serve_forever, daemon=True).start()
    try:
        _pinned132 = agent._TunnelOpener(pinned_ip="127.0.0.1")
        _req132 = _ureq132.Request(
            "http://worker.example.invalid:%d/health/live" % _port132)
        with _pinned132.open(_req132, timeout=5) as _r132:
            check("132 pinned tunnel serves body",
                  _r132.status == 200 and b'"pass"' in _r132.read())
        try:
            _pinned132.open(_ureq132.Request(
                "http://worker.example.invalid:%d/nope" % _port132), timeout=5)
            check("132 pinned tunnel HTTPError mimic", False)
        except _uerr132.HTTPError as _he132:
            check("132 pinned tunnel HTTPError mimic", _he132.code == 404)

        # SOCKS5 handshake + tunnel through a scripted local socks stub.
        _canned132 = {}

        def _recvn132(c, n):
            buf = b""
            while len(buf) < n:
                chunk = c.recv(n - len(buf))
                if not chunk:
                    raise OSError("eof")
                buf += chunk
            return buf

        def _socks_stub132():
            import socket as _sk132
            ls = _sk132.socket()
            ls.setsockopt(_sk132.SOL_SOCKET, _sk132.SO_REUSEADDR, 1)
            ls.bind(("127.0.0.1", 0))
            ls.listen(1)
            ls.settimeout(15)
            _canned132["port"] = ls.getsockname()[1]
            try:
                c, _ = ls.accept()
                c.settimeout(15)
                g = _recvn132(c, 3)
                assert g == b"\x05\x01\x00", g
                c.sendall(b"\x05\x00")
                hdr = _recvn132(c, 4)
                assert hdr[:3] == b"\x05\x01\x00" and hdr[3] == 3, hdr
                ln = _recvn132(c, 1)[0]
                host_b = _recvn132(c, ln)
                _recvn132(c, 2)
                _canned132["host"] = host_b.decode()
                c.sendall(b"\x05\x00\x00\x01\x7f\x00\x00\x01\x00\x50")
                req_b = b""
                while b"\r\n\r\n" not in req_b:
                    chunk = c.recv(4096)
                    if not chunk:
                        break
                    req_b += chunk
                _canned132["req"] = req_b.decode("utf-8", "replace")
                body = b'{"status":"pass"}'
                c.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
                          b"Content-Length: %d\r\nConnection: close\r\n\r\n"
                          % len(body) + body)
                c.close()
            except Exception as _e132:
                _canned132["err"] = str(_e132)
            finally:
                ls.close()

        _t132 = _th132.Thread(target=_socks_stub132, daemon=True)
        _t132.start()
        import time as _time132
        for _ in range(50):
            if "port" in _canned132:
                break
            _time132.sleep(0.1)
        _socks_op132 = agent._TunnelOpener(socks=("127.0.0.1", _canned132["port"]))
        _sreq132 = _ureq132.Request(
            "http://worker.example.invalid:%d/health/live" % _port132)
        with _socks_op132.open(_sreq132, timeout=5) as _sr132:
            check("132 socks5 tunnel serves body",
                  _sr132.status == 200 and b'"pass"' in _sr132.read())
        _t132.join(timeout=10)
        check("132 socks5 CONNECT used domain form",
              _canned132.get("host") == "worker.example.invalid"
              and "err" not in _canned132,
              str(_canned132.get("err") or ""))
    finally:
        _srv132.shutdown()
finally:
    agent._bridge_probe_opener = _orig_probe132
    agent._bridge_ss_ports = _orig_ss132
    agent._bridge_doh_ips = _orig_doh132
    agent._bridge_opener_for = _orig_factory132
    agent._bridge_rediscover = _orig_redisc132
    agent._BRIDGE_MANAGED[0] = _orig_managed132
    agent._BRIDGE_ROUTE.update(_orig_route132)
    agent._BRIDGE_LAST_SCAN[0] = _orig_scan132
    agent._OPENER = _orig_opener132

print("RESULT " + ("ALL PASS" if not failures else "%d FAILURES" % len(failures)))
sys.exit(1 if failures else 0)
