#!/usr/bin/env python3
"""Emit a bounded report file as chunked GitHub notice annotations (read-only helper)."""
import sys


def emit(text, number, title):
    body = text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    print(f"::notice title={title} {number}::{body}")


def main():
    title = sys.argv[2] if len(sys.argv) > 2 else "Report"
    with open(sys.argv[1], encoding="utf-8", errors="replace") as handle:
        lines = [line.rstrip("\r\n") for line in handle if line.strip()]
    chunk, size, number = [], 0, 0
    for line in lines:
        if size + len(line) > 3000 and chunk:
            number += 1
            emit("\n".join(chunk), number, title)
            chunk, size = [], 0
        chunk.append(line)
        size += len(line) + 1
    if chunk:
        number += 1
        emit("\n".join(chunk), number, title)
    print(f"chunks={number}")


if __name__ == "__main__":
    main()
