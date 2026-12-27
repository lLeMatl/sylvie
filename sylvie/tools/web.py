"""SSRF-guarded web access: only public http(s) addresses, every redirect re-checked."""
from __future__ import annotations

import urllib.request

from ..learning.ingest import html_to_text
from ..learning.netguard import BlockedURL, check_url  # noqa: F401


class _Guard(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class WebClient:
    def __init__(self, timeout: int = 20, max_bytes: int = 3_000_000):
        self.timeout, self.max_bytes = timeout, max_bytes
        self.opener = urllib.request.build_opener(_Guard)

    def fetch(self, url: str) -> tuple[str, str]:
        check_url(url)
        request = urllib.request.Request(url, headers={"user-agent": "Sylvie/0.1 (research agent)"})
        with self.opener.open(request, timeout=self.timeout) as response:
            ctype = response.headers.get_content_type()
            charset = response.headers.get_content_charset() or "utf-8"
            return response.read(self.max_bytes).decode(charset, "replace"), ctype

    def fetch_text(self, url: str) -> str:
        body, ctype = self.fetch(url)
        return html_to_text(body) if "html" in ctype else body
