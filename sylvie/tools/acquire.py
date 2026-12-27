"""Dynamic tool acquisition: detect system tools, install them (with approval),
and wrap reachable free APIs as runtime tools.

Nothing is installed silently: installation runs at INSTALL permission level, which
always requires an explicit owner approval, and the exact command is audited.
"""
from __future__ import annotations

import json
import shutil

from ..execution.sandbox import run_process
from ..permissions.engine import Level
from ..tools.registry import Tool

# logical name -> (apt package, binaries to detect)
SYSTEM_TOOLS = {
    "ffmpeg": ("ffmpeg", ("ffmpeg", "ffprobe")),
    "bubblewrap": ("bubblewrap", ("bwrap",)),
    "git": ("git", ("git",)),
    "node": ("nodejs", ("node",)),
    "openssl": ("openssl", ("openssl",)),
    "pypdf": ("", ("",)),  # not a system binary; handled separately
}


def status() -> list[dict]:
    out = []
    for name, (_pkg, binaries) in SYSTEM_TOOLS.items():
        present = [b for b in binaries if shutil.which(b)]
        if name == "pypdf":
            try:
                import pypdf  # noqa: F401
                present = ["pypdf"]
            except ImportError:
                present = []
        out.append({"tool": name, "installed": bool(present), "binaries": present})
    return out


def missing() -> list[str]:
    return [row["tool"] for row in status() if not row["installed"]]


def install_tool(name: str, user: str, role: str, permissions, audit) -> str:
    """Install a system package (needs owner approval) or print the exact manual command."""
    if name not in SYSTEM_TOOLS:
        raise ValueError(f"unknown tool '{name}'; known: {', '.join(SYSTEM_TOOLS)}")
    pkg, binaries = SYSTEM_TOOLS[name]
    if name == "pypdf":
        command = ["pip3", "install", "--user", "pypdf"]
    else:
        command = ["sudo", "-n", "apt-get", "install", "-y", pkg]
    permissions.require(user, role, Level.INSTALL, "tool.install", " ".join(command))
    result = run_process(command, "/", 600, {"PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                                             "DEBIAN_FRONTEND": "noninteractive"})
    audit.record(user, "tool.install", f"{name} -> exit {result.code}")
    if result.code != 0 or (name != "pypdf" and not any(shutil.which(b) for b in binaries)):
        manual = f"apt install {pkg}" if pkg else "pip install pypdf"
        return (f"automatic install failed (exit {result.code}). Run it yourself:\n  sudo {manual}\n"
                f"{result.stderr[-400:]}")
    return f"installed {name}"


def wrap_api_tool(row: dict, web) -> Tool:
    """Turn a reachable API endpoint into a callable tool (untrusted output)."""
    name = "api_" + "".join(c for c in row["service"] if c.isalnum() or c in "-_").lower()[:24]
    url = row["url"]

    def call(ctx, path: str = ""):
        target = url + (path.lstrip("/") if path else "")
        body, ctype = web.fetch(target)
        if "json" in ctype:
            data = json.loads(body)
            return json.dumps(data, ensure_ascii=False)[:6000]
        return body[:6000]

    return Tool(name, f"free API ({row['service']}) probed live at {row['latency_ms']}ms", "path(optional)",
                Level.ANALYZE, call, untrusted_output=True)


def register_api_tools(registry, db, web) -> list[str]:
    names = []
    for row in db.query("SELECT * FROM api_endpoints WHERE reachable=1"):
        tool = wrap_api_tool(row, web)
        registry.register(tool)
        names.append(tool.name)
    return names
