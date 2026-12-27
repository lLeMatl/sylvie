"""Account & Connector Manager: stores only *references* (env var names), never secret values."""
from __future__ import annotations

import os

CONNECTORS = {
    "openai": ["OPENAI_API_KEY"], "anthropic": ["ANTHROPIC_API_KEY"], "deepseek": ["DEEPSEEK_API_KEY"],
    "huggingface": ["HUGGINGFACE_API_KEY"], "openrouter": ["OPENROUTER_API_KEY"], "github": ["GITHUB_TOKEN"],
    "telegram": ["SYLVIE_TELEGRAM_TOKEN", "SYLVIE_TELEGRAM_OWNER_ID"],
    "cloudflare-gateway": ["SYLVIE_GATEWAY_URL", "SYLVIE_GATEWAY_SECRET"],
    "email": ["SYLVIE_EMAIL_USER", "SYLVIE_EMAIL_PASSWORD"],
}


def status() -> list[dict]:
    return [{"connector": name, "configured": all(os.environ.get(v) for v in names),
             "missing": [v for v in names if not os.environ.get(v)]} for name, names in CONNECTORS.items()]
