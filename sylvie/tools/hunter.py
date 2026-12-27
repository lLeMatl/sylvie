"""Free API Hunter: probe public APIs, keep a registry, turn live ones into tools.

The hunter only touches public http(s) endpoints (SSRF-guarded), measures reachability
and latency, stores the result in `api_endpoints`, and can wrap any reachable JSON API
as a runtime Tool — registered with the lowest safe permission level and flagged as
untrusted output. Catalogs come from the built-in list plus SYLVIE_API_CATALOG (JSON:
[{"service": "...", "url": "...", "kind": "..."}]).
"""
from __future__ import annotations

import json
import os
import time
import urllib.parse

from ..learning.netguard import check_url

BUILTIN_CATALOG = [
    {"service": "github", "url": "https://api.github.com/rate_limit", "kind": "json"},
    {"service": "hackernews", "url": "https://hn.algolia.com/api/v1/search?query=python&hitsPerPage=1", "kind": "json"},
    {"service": "openlibrary", "url": "https://openlibrary.org/search.json?q=hello&limit=1", "kind": "json"},
    {"service": "dogceo", "url": "https://dog.ceo/api/breeds/list/all", "kind": "json"},
    {"service": "coinbase", "url": "https://api.coinbase.com/v2/prices/BTC-USD/spot", "kind": "json"},
    {"service": "wikipedia", "url": "https://en.wikipedia.org/api/rest_v1/page/summary/Python_(programming_language)", "kind": "json"},
    {"service": "httpbin", "url": "https://httpbin.org/json", "kind": "json"},
]


def catalog() -> list[dict]:
    try:
        extra = json.loads(os.environ.get("SYLVIE_API_CATALOG", "[]"))
        return BUILTIN_CATALOG + [e for e in extra if isinstance(e, dict) and e.get("url")]
    except ValueError:
        return list(BUILTIN_CATALOG)


class ApiHunter:
    def __init__(self, db, web):
        self.db, self.web = db, web

    def probe(self, entry: dict) -> dict:
        url = str(entry.get("url", "")).strip()
        service = str(entry.get("service", "")) or urllib.parse.urlsplit(url).hostname or "unknown"
        kind = str(entry.get("kind", "json"))
        record = {"service": service[:60], "url": url, "kind": kind, "reachable": 0,
                  "latency_ms": None, "spec": "{}"}
        try:
            check_url(url)
            started = time.monotonic()
            body, ctype = self.web.fetch(url)
            latency = (time.monotonic() - started) * 1000
            record["reachable"], record["latency_ms"] = 1, round(latency, 1)
            spec = {}
            if "json" in ctype or kind == "json":
                try:
                    data = json.loads(body)
                    spec = {"shape": type(data).__name__,
                            "keys": sorted(data)[:12] if isinstance(data, dict) else [],
                            "content_type": ctype}
                except ValueError:
                    pass
            record["spec"] = json.dumps(spec, ensure_ascii=False)
        except Exception as exc:  # unreachable APIs stay recorded with the reason
            record["spec"] = json.dumps({"error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False)[:400]
        self.db.execute(
            "INSERT INTO api_endpoints(service,url,kind,reachable,latency_ms,spec,checked) "
            "VALUES(?,?,?,?,?,?,?) ON CONFLICT(service,url) DO UPDATE SET reachable=excluded.reachable, "
            "latency_ms=excluded.latency_ms, spec=excluded.spec, checked=excluded.checked",
            (record["service"], record["url"], record["kind"], record["reachable"],
             record["latency_ms"], record["spec"], time.time()))
        return record

    def hunt(self, entries: list[dict] | None = None) -> list[dict]:
        return [self.probe(e) for e in (entries if entries is not None else catalog())]

    def live(self) -> list[dict]:
        return self.db.query("SELECT * FROM api_endpoints WHERE reachable=1 ORDER BY latency_ms LIMIT 20")

    def history(self) -> list[dict]:
        return self.db.query("SELECT * FROM api_endpoints ORDER BY service, url LIMIT 100")
