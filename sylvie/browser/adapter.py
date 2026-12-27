"""Browser Adapter: agent-browser (Lightpanda by default) with a plain HTTP fallback.

Verified combination: agent-browser 0.45.1 + Lightpanda nightly 4dedbab (x86_64).
agent-browser 0.27.0 is NOT compatible with that Lightpanda build (it passes a removed flag).
"""
from __future__ import annotations

import os
import re
import secrets
import shutil
from pathlib import Path

from ..execution.sandbox import run_process
from ..tools.web import check_url


class BrowserError(RuntimeError):
    pass


class BrowserAdapter:
    def __init__(self, web, workdir: Path, binary: str | None = None, lightpanda: str | None = None,
                 engine: str | None = None):
        self.web, self.workdir = web, Path(workdir)
        self.binary = binary or os.environ.get("SYLVIE_AGENT_BROWSER") or shutil.which("agent-browser")
        self.lightpanda = lightpanda or os.environ.get("SYLVIE_LIGHTPANDA") or shutil.which("lightpanda")
        self.engine = engine or os.environ.get("SYLVIE_BROWSER_ENGINE", "lightpanda" if self.lightpanda else "chrome")

    @property
    def available(self) -> bool:
        return bool(self.binary)

    def _run(self, session: str, *args: str, launch: bool = False) -> str:
        argv = [self.binary, "--session", session]
        if launch and self.engine == "lightpanda":
            argv += ["--engine", "lightpanda", "--executable-path", self.lightpanda]
        env = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG", "XDG_RUNTIME_DIR")}
        env["AGENT_BROWSER_DEFAULT_TIMEOUT"] = "20000"
        result = run_process(argv + list(args), str(self.workdir), 45, env)
        if result.code != 0 or result.timed_out:
            raise BrowserError((result.stderr or result.stdout or "browser timed out")[:500])
        return result.stdout.strip()

    def visit(self, url: str, screenshot: bool = False) -> dict:
        check_url(url) if not os.environ.get("SYLVIE_BROWSER_ALLOW_LOCAL") else None
        if not self.available:
            if screenshot:
                raise BrowserError("screenshots need agent-browser (npm i -g agent-browser@0.45.1)")
            return {"engine": "http-fallback", "url": url, "text": self.web.fetch_text(url)[:12000]}
        session = "sylvie-" + secrets.token_hex(4)  # isolated cookies per visit
        try:
            self._run(session, "open", url, launch=True)
            out = {"engine": self.engine, "url": self._run(session, "get", "url"),
                   "title": self._run(session, "get", "title"), "text": self._run(session, "snapshot")[:12000]}
            if screenshot:
                shot = self.workdir / f"{session}.png"
                self._run(session, "screenshot", str(shot))
                out["screenshot"] = str(shot)
            return out
        finally:
            try:
                self._run(session, "close")
            except BrowserError:
                pass

    def workflow(self, url: str, steps: list[list[str]]) -> list[str]:
        """Run a short scripted flow, e.g. [["click","a"],["get","text","body"]]."""
        allowed = {"click", "fill", "type", "press", "scroll", "get", "snapshot", "wait"}
        if any(not s or s[0] not in allowed or any(re.match(r"^-", a) for a in s) for s in steps):
            raise BrowserError("workflow contains a disallowed step")
        if not self.available:
            raise BrowserError("agent-browser is not installed")
        session = "sylvie-" + secrets.token_hex(4)
        try:
            self._run(session, "open", url, launch=True)
            return [self._run(session, *step) for step in steps]
        finally:
            try:
                self._run(session, "close")
            except BrowserError:
                pass
