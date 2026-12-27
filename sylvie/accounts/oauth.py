"""OAuth2 authorization-code flow (stdlib): Google, GitHub, Microsoft.

State values are single-use, expire after 10 minutes and are stored server-side in the
`kv` table. Client secrets stay in the environment (SYLVIE_OAUTH_<PROVIDER>_SECRET);
tokens are returned to the caller and may be persisted via accounts.vault, never
written to the database in plain text.
"""
from __future__ import annotations

import base64
import json
import secrets
import time
import urllib.parse

from ..core.http import HttpClient, HttpError

STATE_TTL = 600

PROVIDERS = {
    "google": {"auth": "https://accounts.google.com/o/oauth2/v2/auth",
               "token": "https://oauth2.googleapis.com/token",
               "scope": "openid email profile", "env": "GOOGLE"},
    "github": {"auth": "https://github.com/login/oauth/authorize",
               "token": "https://github.com/login/oauth/access_token",
               "scope": "repo read:user", "env": "GITHUB"},
    "microsoft": {"auth": "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
                  "token": "https://login.microsoftonline.com/common/oauth2/v2.0/token",
                  "scope": "openid email profile offline_access", "env": "MICROSOFT"},
}


class OAuthError(ValueError):
    pass


def client_id(provider: str) -> str:
    import os

    if provider not in PROVIDERS:
        raise OAuthError(f"unknown provider '{provider}'; known: {', '.join(PROVIDERS)}")
    return os.environ.get(f"SYLVIE_OAUTH_{PROVIDERS[provider]['env']}_CLIENT_ID", "")


class OAuthFlow:
    def __init__(self, db, http: HttpClient | None = None):
        self.db, self.http = db, http or HttpClient(timeout=30)

    def begin(self, provider: str, redirect_uri: str) -> str:
        if provider not in PROVIDERS:
            raise OAuthError(f"unknown provider '{provider}'; known: {', '.join(PROVIDERS)}")
        if not client_id(provider):
            raise OAuthError(f"SYLVIE_OAUTH_{PROVIDERS[provider]['env']}_CLIENT_ID is not set")
        state = secrets.token_urlsafe(24)
        self.db.execute("INSERT OR REPLACE INTO kv(key,value) VALUES(?,?)",
                        (f"oauth_state_{state}", f"{provider}:{int(time.time())}"))
        cfg = PROVIDERS[provider]
        query = urllib.parse.urlencode({"client_id": client_id(provider), "redirect_uri": redirect_uri,
                                        "response_type": "code", "scope": cfg["scope"],
                                        "state": state, "access_type": "offline", "prompt": "consent"})
        return f"{cfg['auth']}?{query}"

    def consume_state(self, state: str) -> str | None:
        row = self.db.one("SELECT value, rowid FROM kv WHERE key=?", (f"oauth_state_{state}",))
        if not row:
            return None
        self.db.execute("DELETE FROM kv WHERE key=?", (f"oauth_state_{state}",))
        # Value is "provider:issued_unix_ts" (see begin). Legacy rows without a
        # timestamp, unknown providers and expired states are rejected (fail closed):
        # STATE_TTL was previously defined but never enforced, so states never expired.
        provider, sep, issued = row["value"].rpartition(":")
        if not sep or provider not in PROVIDERS:
            return None
        try:
            age = time.time() - int(issued)
        except ValueError:
            return None
        if age < 0 or age > STATE_TTL:
            return None
        return provider

    def exchange(self, provider: str, code: str, redirect_uri: str) -> dict:
        import os

        cfg = PROVIDERS.get(provider)
        if not cfg:
            raise OAuthError(f"unknown provider '{provider}'")
        secret = os.environ.get(f"SYLVIE_OAUTH_{cfg['env']}_SECRET", "")
        if not secret:
            raise OAuthError(f"SYLVIE_OAUTH_{cfg['env']}_SECRET is not set")
        body = urllib.parse.urlencode({"client_id": client_id(provider), "client_secret": secret,
                                       "code": code, "redirect_uri": redirect_uri,
                                       "grant_type": "authorization_code"}).encode()
        try:
            with self.http.open("POST", cfg["token"], {"content-type": "application/x-www-form-urlencoded",
                                                       "accept": "application/json"}, body) as resp:
                data = json.loads(resp.read())
        except HttpError as exc:
            raise OAuthError(f"token exchange failed: {exc}") from None
        if "access_token" not in data:
            raise OAuthError(f"token exchange rejected: {str(data)[:200]}")
        return data


def encode_state_hint(state: str) -> str:
    """Keep a non-secret hint so a callback can find its pending flow (state stays in kv)."""
    return base64.urlsafe_b64encode(state.encode()).decode()
