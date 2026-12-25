#!/usr/bin/env python3
"""Read-only, bounded, redacted description of the AOP project on a VPS.

Emits project-structure names and redacted excerpts of descriptive files only.
Secret-like keys and values are replaced with <redacted> before printing.
Writes nothing and executes nothing on the host.
"""
import os
import re
from pathlib import Path

ROOT = "/opt/aop"
MAX_TREE_ENTRIES = 250
MAX_DEPTH = 3
MAX_FILES = 14
MAX_FILE_CHARS = 1500
MAX_LINE = 160
SKIP_DIRS = {"__pycache__", ".git", "node_modules", ".cache", "static", "media", "uploads", "tmp", "venv", ".venv"}
SKIP_NAME = re.compile(r"(?i)(\.env|secret|password|passwd|token|credential|\.pem|\.key|id_rsa|id_ed25519|\.sqlite3?|\.db|\.pyc|\.log)")
WANT = re.compile(r"(?i)\.(html?|conf|service|path|timer|md|txt|ini|cfg|toml|yaml|yml|json|py|js)$")

KEYWORD = r"(?:secret|pass(?:word|wd)?|pwd|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credential|auth|bearer|dsn)"
ASSIGN_RE = re.compile(r"(?i)([A-Za-z0-9_.\-]*" + KEYWORD + r"[A-Za-z0-9_.\-]*[\"']?\s*[=:]\s*)([\"']?)([^\s\"'<>,;)#]{1,512})")
BEARER_RE = re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._\-]{8,}")
CONN_RE = re.compile(r"(?i)([a-z][a-z0-9+.\-]*://[^\s:/@]+:)([^\s@/]+)(@)")
PRIVKEY_RE = re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----", re.DOTALL)
LONG_RE = re.compile(r"[A-Za-z0-9+/=_\-]{40,}")


def redact(text):
    text = PRIVKEY_RE.sub("<redacted-private-key>", text)
    text = ASSIGN_RE.sub(lambda m: m.group(1) + m.group(2) + "<redacted>", text)
    text = BEARER_RE.sub(lambda m: m.group(1) + "<redacted>", text)
    text = CONN_RE.sub(lambda m: m.group(1) + "<redacted>" + m.group(3), text)
    text = LONG_RE.sub("<redacted-long-token>", text)
    return text


def walk(root):
    for dirpath, dirnames, filenames in os.walk(root, topdown=True, followlinks=False):
        depth = 0 if dirpath == root else os.path.relpath(dirpath, root).count(os.sep) + 1
        if depth >= MAX_DEPTH:
            dirnames[:] = []
        else:
            dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        yield dirpath, sorted(dirnames), sorted(filenames)


def main():
    root = Path(ROOT)
    if not root.is_dir():
        print("aop_root_exists=no")
        return
    print("aop_root_exists=yes")

    entries = []
    for dirpath, dirnames, filenames in walk(ROOT):
        prefix = os.path.relpath(dirpath, ROOT)
        prefix = "" if prefix == "." else prefix + "/"
        for name in dirnames + filenames:
            if len(entries) >= MAX_TREE_ENTRIES:
                break
            kind = "d" if name in dirnames else "f"
            entries.append(f"{kind} {prefix}{name}")
    print(f"aop_tree_entries={len(entries)}")
    for line in entries:
        print("tree " + redact(line)[:200])

    read = 0
    for dirpath, _dirnames, filenames in walk(ROOT):
        for name in filenames:
            if read >= MAX_FILES:
                break
            if SKIP_NAME.search(name) or not WANT.search(name):
                continue
            full = os.path.join(dirpath, name)
            try:
                data = Path(full).read_text(errors="replace")
            except OSError:
                continue
            rel = os.path.relpath(full, ROOT)
            print(f"--- file {rel} chars={len(data)}")
            for raw in data[:MAX_FILE_CHARS].splitlines()[:40]:
                print(redact(raw)[:MAX_LINE])
            read += 1
    print(f"aop_files_read={read}")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("describe_ok=no")
        raise SystemExit(1)
