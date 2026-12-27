"""Minimal HTTP client (stdlib) with optional signed Cloudflare gateway relay."""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request

from ..security.redact import redact


class HttpError(Exception):
    def __init__(self, status: int, message: str, retry_after: float | None = None):
        super().__init__(f"HTTP {status}: {redact(message)[:400]}")
        self.status, self.retry_after = status, retry_after

    @property
    def retryable(self) -> bool:
        return self.status in (0, 408, 409, 425, 429) or self.status >= 500


def sign_request(secret: str, method: str, path: str, body: bytes,
                 ts: str | None = None, nonce: str | None = None) -> dict:
    ts = ts or str(int(time.time()))
    nonce = nonce or secrets.token_hex(16)
    message = "\n".join([method.upper(), path, ts, nonce, hashlib.sha256(body).hexdigest()])
    signature = hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()
    return {"x-sylvie-ts": ts, "x-sylvie-nonce": nonce, "x-sylvie-signature": signature}


class HttpClient:
    """`service` names a gateway target (openai, anthropic, telegram, ...)."""

    def __init__(self, timeout: int = 90, gateway_url: str = "", gateway_secret: str = ""):
        self.timeout, self.gateway_url, self.gateway_secret = timeout, gateway_url, gateway_secret

    def open(self, method: str, url: str, headers: dict | None = None, body: bytes | None = None,
             service: str | None = None, timeout: int | None = None):
        headers = dict(headers or {})
        headers.setdefault("user-agent", "Sylvie/0.1")
        if service and self.gateway_url:
            if not self.gateway_secret:
                raise HttpError(400, "SYLVIE_GATEWAY_SECRET is required when a gateway is configured")
            parsed = urllib.parse.urlsplit(url)
            path = f"/relay/{service}{parsed.path}" + (f"?{parsed.query}" if parsed.query else "")
            headers.update(sign_request(self.gateway_secret, method, path, body or b""))
            url = self.gateway_url + path
        request = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            return urllib.request.urlopen(request, timeout=timeout or self.timeout)
        except urllib.error.HTTPError as exc:
            retry = exc.headers.get("retry-after") if exc.headers else None
            raise HttpError(exc.code, exc.read(2000).decode("utf-8", "replace"),
                            float(retry) if retry and retry.isdigit() else None) from None
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as exc:
            raise HttpError(0, str(getattr(exc, "reason", exc))) from None

    def json(self, method: str, url: str, payload=None, headers: dict | None = None, **kw) -> dict:
        headers = dict(headers or {})
        body = None
        if payload is not None:
            body = json.dumps(payload).encode()
            headers["content-type"] = "application/json"
        with self.open(method, url, headers, body, **kw) as response:
            return json.loads(response.read() or b"null")
