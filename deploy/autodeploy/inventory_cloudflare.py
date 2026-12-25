#!/usr/bin/env python3
"""Summarize a Cloudflare Workers script list (names only). Read-only."""
import json
import re
import sys


def main():
    raw = open(sys.argv[1], encoding="utf-8", errors="replace").read()
    try:
        data = json.loads(raw)
    except ValueError:
        print("cloudflare_query=failed")
        return
    scripts = data.get("result") or []
    print(f"cloudflare_success={data.get('success')} total_workers={len(scripts)}")
    for script in scripts:
        name = str(script.get("id", ""))
        if re.search(r"hermes|relay|telegram", name, re.IGNORECASE) and not re.search(r"aop", name, re.IGNORECASE):
            print(f"cloudflare_worker={name} modified={script.get('modified_on', '')}")


if __name__ == "__main__":
    main()
