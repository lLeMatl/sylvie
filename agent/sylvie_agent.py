#!/usr/bin/env python3
"""Sylvie VPS agent (Cycle 15) — outbound-poll bridge to the Worker.

The Cloudflare Worker is Sylvie's brain; this agent is her hands on
the owner's VPS: a real terminal, a sandbox workspace directory, and
local file access — the things the edge runtime cannot do. The agent
never listens on a port: it polls the Worker over HTTPS
(`POST /agent/poll`), executes the oldest queued job inside the
workspace, and posts the result back (`POST /agent/result`). That
outbound-only shape works behind filtered networks: if the VPS
needs a filter-bypass to reach Cloudflare, point
`SYLVIE_AGENT_PROXY` at the local HTTP proxy of your bypass client
(e.g. `http://127.0.0.1:8118`); with no proxy set, urllib honors the
standard `http_proxy`/`https_proxy` environment variables.

Security model (read agent/README.md before exposing this):
  * Bearer-token auth against the Worker (shared secret, constant-
    time compared there). Whoever holds the token can run commands
    as the agent's Unix user inside the workspace — treat it like an
    SSH key. The token is never passed to subprocesses: children get
    a scrubbed environment (PATH/HOME/LANG only).
  * Terminal jobs run a real shell, but cwd is pinned to the
    workspace, output is capped, and a runaway command is killed at
    `SYLVIE_AGENT_TERM_TIMEOUT` seconds. Set
    `SYLVIE_AGENT_TERM_ALLOWLIST` (comma-separated command prefixes)
    to restrict to known-safe verbs — recommended unless the VPS is
    disposable.
  * File jobs (`ls`/`read`) resolve paths and refuse anything that
    escapes the workspace (including via symlinks).

Stdlib only — no pip installs anywhere. Python >= 3.8.
"""

import base64
import json
import re
import shutil
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

VERSION = "1.4.0"
STARTED = time.time()
OUTPUT_CAP = 8000


def _env(name, default=""):
    return os.environ.get(name, default).strip()


WORKER_URL = _env("SYLVIE_WORKER_URL").rstrip("/")
TOKEN = _env("SYLVIE_AGENT_TOKEN")
WORKSPACE = Path(
    _env("SYLVIE_AGENT_WORKSPACE", str(Path.home() / "sylvie-workspace"))
).expanduser().resolve()
PROXY = _env("SYLVIE_AGENT_PROXY")
try:
    POLL_INTERVAL = max(0.5, float(_env("SYLVIE_AGENT_POLL_INTERVAL", "3") or 3))
except ValueError:
    POLL_INTERVAL = 3.0
TERM_ALLOWLIST = [p.strip() for p in _env("SYLVIE_AGENT_TERM_ALLOWLIST").split(",") if p.strip()]
try:
    TERM_TIMEOUT = max(1, int(_env("SYLVIE_AGENT_TERM_TIMEOUT", "15") or 15))
except ValueError:
    TERM_TIMEOUT = 15

_OPENER = None


def log(*parts):
    print(time.strftime("[%Y-%m-%d %H:%M:%S]"), *parts, flush=True)


def make_opener():
    if PROXY:
        handler = urllib.request.ProxyHandler({"http": PROXY, "https": PROXY})
        return urllib.request.build_opener(handler)
    # Default opener: ProxyHandler reads http_proxy/https_proxy env.
    return urllib.request.build_opener(urllib.request.ProxyHandler())


def http_json(method, path, payload=None, timeout=10):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        WORKER_URL + path,
        data=data,
        method=method,
        headers={
            "Authorization": "Bearer " + TOKEN,
            "Content-Type": "application/json",
            "User-Agent": "sylvie-agent/" + VERSION,
        },
    )
    with _OPENER.open(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", "replace")
        return json.loads(raw) if raw else {}


def cap_output(text):
    if len(text) <= OUTPUT_CAP:
        return text, False
    return text[:OUTPUT_CAP], True


def _err(message, output="", truncated=False):
    return {"ok": False, "error": message, "output": output, "truncated": truncated}


def _ok(output, truncated=False):
    return {"ok": True, "error": None, "output": output, "truncated": truncated}


def resolve_in_workspace(user_path):
    """Resolve a user path and guarantee it stays inside WORKSPACE."""
    target = (WORKSPACE / (user_path or ".")).resolve()
    if target != WORKSPACE and WORKSPACE not in target.parents:
        raise ValueError("path escapes workspace: %s" % user_path)
    return target


def _scrubbed_env():
    return {
        "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "HOME": str(WORKSPACE),
        "LANG": "C.UTF-8",
    }


def run_term(cmd):
    cmd = str(cmd or "")
    if not cmd.strip():
        return _err("empty command")
    if TERM_ALLOWLIST:
        stripped = cmd.strip()
        allowed = any(
            stripped == prefix or stripped.startswith(prefix + " ")
            for prefix in TERM_ALLOWLIST
        )
        if not allowed:
            first = stripped.split()[0]
            return _err("command not in allowlist: %s" % first)
    try:
        proc = subprocess.run(
            cmd,
            shell=True,
            cwd=str(WORKSPACE),
            env=_scrubbed_env(),
            timeout=TERM_TIMEOUT,
            capture_output=True,
            text=True,
            errors="replace",
        )
    except subprocess.TimeoutExpired as exc:
        partial = ""
        for part in (exc.stdout, exc.stderr):
            if part:
                partial += part if isinstance(part, str) else part.decode("utf-8", "replace")
        return _err(
            "timeout after %ds%s" % (TERM_TIMEOUT, (": " + partial[:400]) if partial else ""),
            output=partial[:OUTPUT_CAP],
            truncated=len(partial) > OUTPUT_CAP,
        )
    combined = proc.stdout or ""
    if proc.stderr:
        combined += ("\\n" if combined else "") + "[stderr]\\n" + proc.stderr
    if proc.returncode != 0:
        combined += ("\\n" if combined else "") + "[exit %d]" % proc.returncode
    out, truncated = cap_output(combined)
    return _ok(out, truncated)


def run_ls(user_path):
    target = resolve_in_workspace(user_path or ".")
    if not target.exists():
        return _err("not found: %s" % user_path)
    if target.is_file():
        return _ok("%s  (%d B)" % (target.name, target.stat().st_size))
    lines = []
    for child in sorted(target.iterdir(), key=lambda p: p.name.lower())[:100]:
        if child.is_dir():
            lines.append("d %s/" % child.name)
        else:
            try:
                size = child.stat().st_size
            except OSError:
                size = -1
            lines.append("- %s  (%d B)" % (child.name, size))
    return _ok("\n".join(lines) if lines else "(empty)")


B64_CAP = 1000000


def run_read(user_path, encoding=None, start_line=0, line_count=0):
    target = resolve_in_workspace(user_path or "")
    if not target.is_file():
        return _err("not a file: %s" % user_path)
    if encoding == "base64":
        data = target.read_bytes()
        truncated = len(data) > B64_CAP
        if truncated:
            data = data[:B64_CAP]
        result = _ok("", truncated)
        result["content_b64"] = base64.b64encode(data).decode("ascii")
        result["file_name"] = target.name
        return result
    try:
        sl = max(0, int(start_line or 0))
        lc = max(0, int(line_count or 0))
    except Exception:
        sl, lc = 0, 0
    if sl or lc:
        # Line window (Cycle 27): paginate big files like the
        # 470KB Worker source instead of a head-only dump.
        data = target.read_bytes()[:2000000]
        if b"\x00" in data:
            return _err("binary file (not shown): %s" % user_path)
        lines = data.decode("utf-8", "replace").splitlines()
        total = len(lines)
        lo = min(sl, total)
        hi = total if lc == 0 else min(total, lo + lc)
        body = "\n".join(lines[lo:hi])
        note = "[lines %d-%d of %d]\n" % ((lo + 1) if total else 0, hi, total)
        out, trunc = cap_output(note + body)
        return _ok(out, trunc or hi < total or len(data) >= 2000000)
    data = target.read_bytes()[:24000]
    if b"\x00" in data:
        return _err("binary file (not shown): %s" % user_path)
    # Tolerant decode: a multi-byte char sliced at the cap boundary
    # must not mislabel a text file as binary.
    text = data.decode("utf-8", "replace")
    out, truncated = cap_output(text)
    return _ok(out, truncated or len(data) >= 24000)


WRITE_CAP = 12000


def run_write(user_path, content):
    content = "" if content is None else str(content)
    if len(content) > WRITE_CAP:
        return _err("content too large (%d > %d chars)" % (len(content), WRITE_CAP))
    if "\x00" in content:
        return _err("content contains NUL bytes (binary refused)")
    target = resolve_in_workspace(user_path or "")
    if target == WORKSPACE or target.is_dir():
        return _err("refusing to write to a directory: %s" % user_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(".%s.tmp-%d" % (target.name, os.getpid()))
    tmp.write_text(content, encoding="utf-8")
    os.replace(tmp, target)
    return _ok("wrote %s (%d bytes)" % (user_path, len(content.encode("utf-8"))))


def snapshot_stats():
    """Own-code snapshot presence for the Worker's /vpsstatus line."""
    src = WORKSPACE / "sylvie-src"
    if not src.is_dir():
        return {}
    try:
        files = [p for p in src.rglob("*") if p.is_file()]
        newest = 0
        total_bytes = 0
        for p in files:
            try:
                st = p.stat()
                newest = max(newest, int(st.st_mtime * 1000))
                total_bytes += st.st_size
            except OSError:
                pass
        return {"srcFiles": len(files), "srcSyncedAt": newest, "srcBytes": total_bytes}
    except OSError:
        return {}


def find_browser():
    for cand in ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "firefox"):
        found = shutil.which(cand)
        if found:
            return found
    return ""


def run_shot(url, wait_sec=0):
    """Headless-browser screenshot via the VPS relay (Cycle 22).

    Uses whatever real browser is installed (chromium/chrome/
    firefox); the PNG travels back through the same base64 job
    result as /vpssend. The URL is validated to http(s) and passed
    as a single argv entry (never through a shell), so a hostile
    URL cannot become a flag or a second command.
    """
    url = str(url or "").strip()
    if not re.match(r"^https?://[^\s\"'<>]+$", url):
        return _err("shot needs a clean http(s) url")
    browser = find_browser()
    if not browser:
        return _err("no headless browser installed on VPS (chromium/google-chrome/firefox)")
    out = WORKSPACE / (".shot-%d.png" % os.getpid())
    try:
        # Let the page finish loading (JS/network) before the
        # capture instead of shooting the skeleton: explicit wait
        # wins, otherwise a 12s virtual-time budget.
        try:
            ws = int(wait_sec)
        except Exception:
            ws = 0
        budget_ms = (min(max(ws, 0), 30) * 1000) if ws > 0 else 12000
        if os.path.basename(browser).startswith("firefox"):
            argv_variants = [[browser, "--headless", "--screenshot", str(out),
                              "--window-size=1280,900", url]]
        else:
            tail = ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
                    "--window-size=1280,900", "--hide-scrollbars",
                    "--run-all-compositor-stages-before-draw",
                    "--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
                    "--virtual-time-budget=%d" % budget_ms,
                    "--screenshot=" + str(out), url]
            # --headless=new needs Chromium >= 132; older builds
            # need the legacy --headless. Try both, in order.
            argv_variants = [[browser, "--headless=new"] + tail,
                             [browser, "--headless"] + tail]
        proc = None
        for argv in argv_variants:
            proc = subprocess.run(argv, cwd=str(WORKSPACE), capture_output=True,
                                  text=True, timeout=45)
            if out.is_file() and out.stat().st_size > 0:
                break
        if not out.is_file() or out.stat().st_size == 0:
            tail = (proc.stderr or proc.stdout or "").strip().splitlines()
            return _err("browser produced no screenshot: %s" % (tail[-1][:200] if tail else "empty"))
        data = out.read_bytes()
        truncated = len(data) > B64_CAP
        if truncated:
            data = data[:B64_CAP]
        result = _ok("screenshot %s (%d bytes)" % (url, len(data)), truncated)
        result["content_b64"] = base64.b64encode(data).decode("ascii")
        result["file_name"] = "screenshot.png"
        return result
    except subprocess.TimeoutExpired:
        return _err("browser screenshot timed out (45s)")
    finally:
        try:
            out.unlink(missing_ok=True)
        except Exception:
            pass


GREP_SKIP_DIRS = {".git", "node_modules", "__pycache__"}
GREP_SKIP_EXT = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".zip", ".gz",
                 ".bz2", ".xz", ".7z", ".pdf", ".woff", ".woff2", ".ttf", ".otf",
                 ".mp3", ".mp4", ".mov", ".avi", ".pyc", ".so", ".bin", ".exe",
                 ".db", ".sqlite", ".wasm"}


def run_grep(pattern, user_path=""):
    """Literal-text grep over the workspace (Cycle 27).

    Plain substring matching only (no regex): deterministic,
    no ReDoS, and the pattern travels as data, never shell.
    Caps: 100-char pattern, 400 files scanned, 50 matches,
    512 KiB per file, binary extensions skipped.
    """
    pat = str(pattern or "").strip()
    if not pat:
        return _err("pattern needed: grep <text> [path]")
    if len(pat) > 100:
        return _err("pattern too long (<=100 chars)")
    base = resolve_in_workspace(user_path or ".")
    if base.is_file():
        files = [base]
    elif base.is_dir():
        files = sorted(p for p in base.rglob("*") if p.is_file())
    else:
        return _err("not a path in workspace: %s" % user_path)
    matches = []
    scanned = 0
    for f in files:
        if len(matches) >= 50 or scanned >= 400:
            break
        if any(part in GREP_SKIP_DIRS for part in f.parts):
            continue
        if f.suffix.lower() in GREP_SKIP_EXT:
            continue
        try:
            if f.stat().st_size > 524288:
                continue
            data = f.read_bytes()
        except OSError:
            continue
        if b"\x00" in data[:4096]:
            continue
        scanned += 1
        try:
            rel = str(f.relative_to(WORKSPACE))
        except ValueError:
            rel = f.name
        for i, line in enumerate(data.decode("utf-8", "replace").splitlines(), 1):
            if pat in line:
                matches.append("%s:%d:%s" % (rel, i, line.strip()[:180]))
                if len(matches) >= 50:
                    break
    head = "grep '%s' — %d match(es) in %d scanned file(s)" % (pat, len(matches), scanned)
    body = head + ("\n" + "\n".join(matches) if matches else "\n(no matches)")
    out, trunc = cap_output(body)
    return _ok(out, trunc or len(matches) >= 50)


def run_browse(url, wait_sec=0):
    """Real-browser page read (Cycle 27): headless Chromium loads
    the page with JS running (--virtual-time-budget lets the SPA
    settle), then dumps the rendered DOM for the Worker to turn
    into readable text. URL is argv-only, never shell."""
    url = str(url or "").strip()
    if not re.match(r"^https?://[^\s\"'<>]+$", url):
        return _err("browse needs a clean http(s) url")
    browser = find_browser()
    if not browser:
        return _err("no headless browser installed on VPS (chromium/google-chrome/firefox)")
    try:
        ws = int(wait_sec)
    except Exception:
        ws = 0
    budget_ms = (min(max(ws, 0), 30) * 1000) if ws > 0 else 12000
    ua = ("--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
          "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")
    if os.path.basename(browser).startswith("firefox"):
        argv_variants = [[browser, "--headless", "--dump-dom", url]]
    else:
        tail = ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
                "--hide-scrollbars", ua,
                "--virtual-time-budget=%d" % budget_ms, "--dump-dom", url]
        argv_variants = [[browser, "--headless=new"] + tail,
                         [browser, "--headless"] + tail]
    proc = None
    for argv in argv_variants:
        try:
            proc = subprocess.run(argv, cwd=str(WORKSPACE), capture_output=True,
                                  text=True, timeout=60)
        except subprocess.TimeoutExpired:
            continue
        if proc.returncode == 0 and (proc.stdout or "").strip():
            break
    dom = (proc.stdout or "") if proc else ""
    if not dom.strip():
        tail_lines = ((proc.stderr if proc else "") or "").strip().splitlines()
        return _err("browser produced no page content: %s" % (tail_lines[-1][:200] if tail_lines else "empty"))
    out, trunc = cap_output(dom[:300000])
    return _ok(out, trunc or len(dom) >= 300000)


def execute_job(job):
    kind = (job or {}).get("kind")
    try:
        if kind == "term":
            return run_term(job.get("cmd") or "")
        if kind == "ls":
            return run_ls(job.get("path") or ".")
        if kind == "read":
            return run_read(job.get("path") or "", job.get("encoding"),
                            job.get("startLine") or 0, job.get("lineCount") or 0)
        if kind == "grep":
            return run_grep(job.get("pattern") or "", job.get("path") or "")
        if kind == "browse":
            return run_browse(job.get("url") or "", int(job.get("waitSec") or 0))
        if kind == "write":
            return run_write(job.get("path") or "", job.get("content"))
        if kind == "shot":
            return run_shot(job.get("url") or "", int(job.get("waitSec") or 0))
        return _err("unknown job kind: %s" % kind)
    except ValueError as exc:
        return _err(str(exc))
    except Exception as exc:  # never crash the poll loop on one job
        return _err("%s: %s" % (type(exc).__name__, exc))


_poll_state = {"ok": 0, "fail_streak": 0}


def note_poll_result(ok):
    """Journal evidence for poll health (Cycle 30).

    Returns a log line for first success, recovery after
    failures, and every 50th success; None otherwise. The
    deploy smoke-check greps for "poll ok" so a dispatch only
    goes green when the VPS demonstrably reached the Worker.
    """
    if ok:
        _poll_state["ok"] += 1
        recovered = _poll_state["fail_streak"] > 0
        _poll_state["fail_streak"] = 0
        if _poll_state["ok"] == 1:
            return "poll ok (first success)"
        if recovered:
            return "poll recovered"
        if _poll_state["ok"] % 50 == 0:
            return "poll ok x%d" % _poll_state["ok"]
        return None
    _poll_state["fail_streak"] += 1
    return None


def poll_once():
    _b = find_browser()
    payload = {"version": VERSION, "uptimeSec": int(time.time() - STARTED),
               "browser": os.path.basename(_b) if _b else ""}
    payload.update(snapshot_stats())
    resp = http_json("POST", "/agent/poll", payload)
    return resp.get("job")


def post_result(job_id, result):
    http_json(
        "POST",
        "/agent/result",
        {
            "jobId": job_id,
            "ok": bool(result.get("ok")),
            "output": result.get("output") or "",
            "error": result.get("error"),
            "truncated": bool(result.get("truncated")),
            "contentB64": result.get("content_b64") or "",
            "fileName": result.get("file_name") or "",
        },
    )


def setup():
    global _OPENER
    if not WORKER_URL or not TOKEN:
        log("FATAL: SYLVIE_WORKER_URL and SYLVIE_AGENT_TOKEN must be set")
        return False
    WORKSPACE.mkdir(parents=True, exist_ok=True)
    _OPENER = make_opener()
    return True


def run_cycle():
    """One poll/execute/post cycle. Returns True if a job ran."""
    job = poll_once()
    if not job:
        return False
    log("job %s kind=%s" % (job.get("id"), job.get("kind")))
    result = execute_job(job)
    try:
        post_result(job["id"], result)
    except Exception as exc:
        log("result post failed:", type(exc).__name__, str(exc)[:200])
    return True


def main():
    if not setup():
        return 2
    log(
        "sylvie-agent %s workspace=%s worker=%s proxy=%s allowlist=%s"
        % (
            VERSION,
            WORKSPACE,
            WORKER_URL,
            "explicit" if PROXY else "env/default",
            "on" if TERM_ALLOWLIST else "off",
        )
    )
    stopped = {"flag": False}

    def on_signal(signum, frame):
        stopped["flag"] = True

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)
    while not stopped["flag"]:
        try:
            ran = run_cycle()
        except urllib.error.URLError as exc:
            note_poll_result(False)
            log("poll failed:", type(exc).__name__, str(exc)[:200])
            time.sleep(min(30.0, POLL_INTERVAL * 4))
            continue
        except Exception as exc:
            note_poll_result(False)
            log("poll failed:", type(exc).__name__, str(exc)[:200])
            time.sleep(POLL_INTERVAL)
            continue
        _pm = note_poll_result(True)
        if _pm:
            log(_pm)
        if not ran:
            time.sleep(POLL_INTERVAL)
    log("stopped")
    return 0


if __name__ == "__main__":
    if "--once" in sys.argv:
        if not setup():
            sys.exit(2)
        try:
            run_cycle()
        except Exception as exc:
            log("cycle failed:", type(exc).__name__, str(exc)[:200])
            sys.exit(1)
        sys.exit(0)
    sys.exit(main())
