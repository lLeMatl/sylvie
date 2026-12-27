"""Isolated execution. Untrusted code requires bubblewrap; weak mode is opt-in and never default."""
from __future__ import annotations

import os
import resource
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path


class SandboxUnavailable(RuntimeError):
    pass


@dataclass
class ExecResult:
    code: int
    stdout: str
    stderr: str
    timed_out: bool = False
    cancelled: bool = False
    isolation: str = "none"


def _limits(cpu: int, memory_mb: int):
    def apply():
        resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu + 1))
        resource.setrlimit(resource.RLIMIT_FSIZE, (32 * 1024 * 1024,) * 2)
        resource.setrlimit(resource.RLIMIT_NOFILE, (256, 256))
        resource.setrlimit(resource.RLIMIT_AS, (memory_mb * 1024 * 1024,) * 2)
    return apply


def run_process(argv: list[str], cwd: str, timeout: int, env: dict, cancel: threading.Event | None = None,
                preexec=None, isolation: str = "none") -> ExecResult:
    """Run in its own process group so cancel/timeout kills the whole tree."""
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        proc = subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=err,
                                start_new_session=True, preexec_fn=preexec)
        deadline, timed_out, cancelled = time.monotonic() + timeout, False, False
        while proc.poll() is None:
            if cancel is not None and cancel.is_set():
                cancelled = True
            elif time.monotonic() > deadline:
                timed_out = True
            if cancelled or timed_out:
                break
            time.sleep(0.05)
        try:
            os.killpg(proc.pid, signal.SIGKILL)  # also removes orphaned grandchildren
        except (ProcessLookupError, PermissionError):
            pass
        proc.wait()
        read = lambda f: (f.seek(0), f.read(100_000).decode("utf-8", "replace"))[1]
        return ExecResult(proc.returncode, read(out), read(err), timed_out, cancelled, isolation)


class Sandbox:
    _probe_cache: dict[str, bool] = {}

    def __init__(self, allow_weak: bool = False):
        found = shutil.which("bwrap")
        # "Installed" is not the same as "usable": on Ubuntu 24.04 runners without
        # unprivileged user namespaces bwrap exists but every run dies with
        # "setting up uid map: Permission denied" / "Failed RTM_NEWADDR".
        # Probe once (cached per path) with the same flags run() uses, and fall
        # back to weak/unavailable instead of failing every sandboxed run.
        self.bwrap = found if found and self._works(found) else None
        self.allow_weak = allow_weak

    @classmethod
    def _works(cls, bwrap: str) -> bool:
        if bwrap not in cls._probe_cache:
            true_bin = shutil.which("true") or "/usr/bin/true"
            try:
                result = subprocess.run(
                    [bwrap, "--die-with-parent", "--unshare-all", "--new-session",
                     "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin",
                     "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
                     "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--", true_bin],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
                ok = result.returncode == 0
            except (OSError, subprocess.TimeoutExpired):
                ok = False
            cls._probe_cache[bwrap] = ok
        return cls._probe_cache[bwrap]

    @property
    def mode(self) -> str:
        return "bubblewrap" if self.bwrap else "weak-rlimit" if self.allow_weak else "unavailable"

    def run(self, argv: list[str], workdir: Path, timeout: int = 30, memory_mb: int = 512,
            cancel: threading.Event | None = None) -> ExecResult:
        env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": str(workdir), "LANG": "C.UTF-8",
               "PYTHONDONTWRITEBYTECODE": "1"}
        if self.bwrap:
            wrapped = [self.bwrap, "--die-with-parent", "--unshare-all", "--new-session",
                       "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib",
                       "--symlink", "usr/lib64", "/lib64", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
                       "--bind", str(workdir), "/work", "--chdir", "/work", "--setenv", "HOME", "/work", "--"]
            return run_process(wrapped + argv, str(workdir), timeout, env, cancel,
                               _limits(timeout, memory_mb), "bubblewrap")
        if not self.allow_weak:
            raise SandboxUnavailable("bubblewrap is not usable (missing or namespaces blocked; apt install bubblewrap); refusing to run code")
        return run_process(argv, str(workdir), timeout, env, cancel, _limits(timeout, memory_mb), "weak-rlimit")

    def run_python(self, code: str, timeout: int = 20, cancel=None) -> ExecResult:
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "main.py").write_text(code, encoding="utf-8")
            python = "python3" if self.bwrap else sys.executable
            return self.run([python, "-I", "main.py"], Path(tmp), timeout, cancel=cancel)
