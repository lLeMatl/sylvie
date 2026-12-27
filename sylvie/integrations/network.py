"""Network/VPN health for an owner-installed client (e.g. Arman VPN, GPL-3.0, not bundled)."""
from __future__ import annotations

import os
import shutil

from ..execution.sandbox import run_process


def status(http) -> dict:
    service = os.environ.get("SYLVIE_VPN_SERVICE", "")
    out: dict = {"service": service or "not configured", "active": None, "probes": {}}
    if service and shutil.which("systemctl") and service.replace("-", "").replace("_", "").isalnum():
        r = run_process(["systemctl", "is-active", service], "/", 10, {"PATH": "/usr/bin:/bin"})
        out["active"] = r.stdout.strip() == "active"
    for name, url in (("openai", "https://api.openai.com/v1/models"), ("telegram", "https://api.telegram.org"),
                      ("github", "https://api.github.com")):
        try:
            with http.open("GET", url, timeout=8):
                out["probes"][name] = "reachable"
        except Exception as exc:
            code = getattr(exc, "status", 0)
            out["probes"][name] = "reachable" if code and code < 500 else "unreachable"
    return out
