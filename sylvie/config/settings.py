"""Configuration from environment variables and an optional .env file.

Secrets are only ever read from the environment; they are never persisted to the database.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def load_env_file(path: Path) -> None:
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def _bool(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).lower() in ("1", "true", "yes", "on")


@dataclass
class Settings:
    data_dir: Path
    api_host: str = "127.0.0.1"
    api_port: int = 8080
    api_tokens: dict = field(default_factory=dict)  # token -> (role, user)
    telegram_token: str = ""
    telegram_owner_id: int = 0
    telegram_users: dict = field(default_factory=dict)  # id -> role
    gateway_url: str = ""
    gateway_secret: str = ""
    telegram_api: str = "https://api.telegram.org"
    tts_voice: str = "alloy"
    workers: int = 2
    max_parallel_requests: int = 4
    request_timeout: int = 90
    allow_weak_sandbox: bool = False
    persona: str = "default"
    webhook_url: str = ""

    @classmethod
    def load(cls, env_file: str | None = None) -> "Settings":
        load_env_file(Path(env_file or os.environ.get("SYLVIE_ENV_FILE", ".env")))
        tokens = {}
        for item in filter(None, os.environ.get("SYLVIE_API_TOKENS", "").split(",")):
            parts = item.strip().split(":")
            if len(parts[0]) < 24:
                raise ValueError("Every API token must be at least 24 characters long")
            tokens[parts[0]] = (parts[1] if len(parts) > 1 else "viewer",
                                parts[2] if len(parts) > 2 else "api")
        users = {}
        for item in filter(None, os.environ.get("SYLVIE_TELEGRAM_USERS", "").split(",")):
            uid, _, role = item.partition(":")
            users[int(uid)] = role or "viewer"
        owner = int(os.environ.get("SYLVIE_TELEGRAM_OWNER_ID", "0") or 0)
        if owner:
            users[owner] = "owner"
        settings = cls(
            data_dir=Path(os.environ.get("SYLVIE_DATA_DIR", "./data")).resolve(),
            api_host=os.environ.get("SYLVIE_API_HOST", "127.0.0.1"),
            api_port=int(os.environ.get("SYLVIE_API_PORT", "8080")),
            api_tokens=tokens,
            telegram_token=os.environ.get("SYLVIE_TELEGRAM_TOKEN", ""),
            telegram_owner_id=owner,
            telegram_users=users,
            gateway_url=os.environ.get("SYLVIE_GATEWAY_URL", "").rstrip("/"),
            gateway_secret=os.environ.get("SYLVIE_GATEWAY_SECRET", ""),
            telegram_api=os.environ.get("SYLVIE_TELEGRAM_API", "https://api.telegram.org").rstrip("/") or "https://api.telegram.org",
            tts_voice=os.environ.get("SYLVIE_TTS_VOICE", "alloy"),
            workers=int(os.environ.get("SYLVIE_WORKERS", "2")),
            max_parallel_requests=int(os.environ.get("SYLVIE_MAX_PARALLEL", "4")),
            request_timeout=int(os.environ.get("SYLVIE_TIMEOUT", "90")),
            allow_weak_sandbox=_bool("SYLVIE_ALLOW_WEAK_SANDBOX"),
            persona=os.environ.get("SYLVIE_PERSONA", "default"),
            webhook_url=os.environ.get("SYLVIE_WEBHOOK_URL", ""),
        )
        settings.ensure_dirs()
        return settings

    def ensure_dirs(self) -> None:
        for sub in ("", "files", "workspace", "backups", "skills", "models", "releases"):
            path = self.data_dir / sub
            path.mkdir(parents=True, exist_ok=True)
            os.chmod(path, 0o700)
