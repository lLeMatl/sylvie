#!/usr/bin/env python3
"""Read-only, bounded, redacted description of the AOP project on a VPS.

Only project-structure names and descriptive, non-secret content are emitted.
Secret-like values (passwords, tokens, private keys, credentialed connection
strings, long base64 blobs) are replaced with <redacted> before printing.
This script never writes, executes, or modifies anything on the host.
"""
import os
import re
import sys
from pathlib import Path

ROOT = "/opt/aop"
MAX_TREE_ENTRIES = 2000
MAX_TREE_DEPTH = 4
MAX_FILE_BYTES = 4000
MAX_FILES_READ = 40
SKIP_DIRS = {"__pycache__", ".git", "node_modules", ".cache", "static", "media", "uploads", "tmp"}
SKIP_NAMES = re.compile(r"(?i)(secret|\.env|password|token|credential|\.pem|\.key|id_rsa|id_ed25519|\.sqlite|\.db)$")
INTERESTING = re.compile(r"(?i)\.(html?|conf|service|path|timer|socket|js|json|toml|yaml|yml|md|txt|ini|cfg|py)$")

SECRET_RE = re.compile(
    r"(?i)((?:\bpass|password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|"
    r"private[_-]?key|client[_-]?secret|authorization|auth|bearer|session[_-]?secret|"
    r"credential)\s*[=:]\s*)([^\s\"'<>#]{1,256})"
)
CONN_RE = re.compile(r"(?i)([a-z]+://[^\s:/@]+:)([^\s@/]+)(@)")
PRIVKEY_RE = re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----", re.DOTALL)
LONG_TOKEN_RE = re.compile(r"[A-Za-z0-9+/=_\\-]{48,}")


def redact(text):
    text = PRIVKEY_RE.sub("<redacted-private-key>", text)
    text = SECRET_RE.sub(lambda m: m.group(1) + "<redacted>", text)
    text = CONN_RE.sub(lambda m: m.group(1) + "<redacted>:" + m.group(3), text)
    text = LONG_TOKEN_RE.sub("<redacted-long-token>", text)
    return text


def main():
    root = Path(ROOT)
    if not root.exists():
        print("aop_root_exists=no")
        return
    print("aop_root_exists=yes")
    print("aop_root_realpath=" + redact(str(root.resolve())))

    # Bounded tree of names only (no content).
    tree_lines = []
    entries = 0
    for dirpath, dirnames, filenames in os.walk(root, topdown=True, followlinks=False):
        depth = 0 if dirpath == ROOT else dirpath.strip("/").count("/") + 1
        if depth >= MAX_TREE_DEPTH:
            dirnames[:] = []
        else:
            dirnames[:] = [d for d in sorted(dirnames) if d not in SKIP_DIRS]
        if entries >= MAX_TREE_ENTRIES:
            break
        rel = os.path.relpath(dirpath, ROOT)
        prefix = "" if rel == "." else rel + "/"
        for name in sorted(dirnames) + sorted(filenames):
            if entries >= MAX_TREE_ENTRIES:
                break
            kind = "d" if name in dirnames else "f"
            tree_lines.append(f"  {kind} {prefix}{name}")
            entries += 1
    print(f"aop_tree_entries={len(tree_lines)}")
    for line in tree_lines:
        print("aop_tree" + line)

    # Redacted content from a bounded set of descriptive files.
    read_count = 0
    for dirpath, dirnames, filenames in os.walk(root, topdown=True, followlinks=False):
        depth = 0 if dirpath == ROOT else dirpath.strip("/").count("/") + 1
        if depth >= MAX_TREE_DEPTH:
            dirnames[:] = []
        else:
            dirnames[:] = [d for d in sorted(dirnames) if d not in SKIP_DIRS]
        for name in sorted(filenames):
            if read_count >= MAX_FILES_READ:
                break
            full = os.path.join(dirpath, name)
            if SKIP_NAMES.search(name) or not INTERESTING.search(name):
                continue
            try:
                data = Path(full).read_text(errors="replace")
            except OSError:
                continue
            rel = os.path.relpath(full, ROOT)
            snippet = data[:MAX_FILE_BYTES]
            print(f"--- aop_file: {rel} (chars={len(data)}) ---")
            for raw in snippet.splitlines():
                print(redact(raw)[:500])
            read_count += 1
    print(f"aop_files_read={read_count}")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("describe_ok=no")
        raise SystemExit(1)
