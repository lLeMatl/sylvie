#!/usr/bin/env python3
"""Delete the Hermes Cloudflare Workers, by exact name only. Token is read from the environment, never printed."""
import json
import os
import re
import urllib.error
import urllib.request

API = "https://api.cloudflare.com/client/v4"
TARGET = re.compile(r"^hermes-(?:model|telegram)-relay$")


def call(method, url, token):
    request = urllib.request.Request(url, method=method, headers={"Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as error:
        return error.code, {}
    except (urllib.error.URLError, ValueError):
        return 0, {}


def main():
    token = os.environ.get("CF_TOKEN", "")
    account = os.environ.get("CF_ACCOUNT", "")
    if not token or not account:
        print("cloudflare_teardown=skipped reason=secrets-unavailable")
        return
    status, data = call("GET", f"{API}/accounts/{account}/workers/scripts", token)
    names = [str(s.get("id")) for s in (data.get("result") or [])] if status == 200 else []
    print(f"cloudflare_list_status={status} workers_total={len(names)}")
    for name in sorted(n for n in names if TARGET.match(n)):
        code, _ = call("DELETE", f"{API}/accounts/{account}/workers/scripts/{name}", token)
        print(f"cloudflare_deleted={name} status={code}")
    status, data = call("GET", f"{API}/accounts/{account}/workers/scripts", token)
    left = [str(s.get("id")) for s in (data.get("result") or [])] if status == 200 else []
    print(f"cloudflare_hermes_workers_left={sum(1 for n in left if TARGET.match(n))}")


if __name__ == "__main__":
    main()
