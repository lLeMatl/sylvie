"""Command Execution Broker: no shell, fixed read-only allowlist; everything else needs ADMIN approval."""
from __future__ import annotations

import os
import shlex

from ..permissions.engine import Level
from .sandbox import run_process

SAFE = {
    "uptime": set(), "free": {"-h", "-m"}, "df": {"-h"}, "uname": {"-a", "-r"}, "nproc": set(),
    "ps": {"aux", "-ef"}, "ss": {"-tlnp", "-tln"}, "whoami": set(),
}


class CommandBroker:
    def __init__(self, permissions, audit):
        self.permissions, self.audit = permissions, audit

    def run(self, command: str, user: str, role: str) -> str:
        argv = shlex.split(command)
        if not argv:
            raise ValueError("empty command")
        read_only = argv[0] in SAFE and set(argv[1:]) <= SAFE[argv[0]]
        if argv[:2] in (["systemctl", "status"], ["systemctl", "is-active"]) and len(argv) == 3 \
                and not argv[2].startswith("-"):
            read_only = True
        level = Level.READ if read_only and role != "viewer" else Level.ADMIN
        self.permissions.require(user, role, level, "shell", command)
        env = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "HOME": os.environ.get("HOME", "/tmp")}
        result = run_process(argv, "/", 30, env)
        self.audit.record(user, "shell.run", f"{command} -> {result.code}")
        return (result.stdout + result.stderr)[:6000]
