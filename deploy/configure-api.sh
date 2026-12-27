#!/usr/bin/env bash
# Injects configuration into /etc/sylvie/sylvie.env and restarts the service.
# NOTE: Secrets must be passed via environment variables (e.g. from GitHub Secrets), NEVER hardcoded!
set -euo pipefail

TARGET="/etc/sylvie/sylvie.env"
if [ ! -f "$TARGET" ]; then
  if [ -f "./data/.env" ]; then
    TARGET="./data/.env"
  elif [ -f "./.env" ]; then
    TARGET="./.env"
  else
    echo "Notice: /etc/sylvie/sylvie.env not found yet, creating /etc/sylvie/sylvie.env"
    mkdir -p /etc/sylvie
    touch "$TARGET"
  fi
fi

# Function to upsert variable
upsert_env() {
  local key="$1"
  local val="$2"
  if grep -q "^${key}=" "$TARGET" 2>/dev/null; then
    sed -i "s|^${key}=.*|${key}=${val}|" "$TARGET"
  else
    echo "${key}=${val}" >> "$TARGET"
  fi
}

echo "Configuring environment in $TARGET from secure runtime variables..."

if [ -n "${AI_API_KEY:-}" ]; then
  upsert_env "AI_API_KEY" "$AI_API_KEY"
fi
if [ -n "${AI_BASE_URL:-}" ]; then
  upsert_env "AI_BASE_URL" "$AI_BASE_URL"
fi
if [ -n "${AI_MODEL:-}" ]; then
  upsert_env "AI_MODEL" "$AI_MODEL"
fi
if [ -n "${AI_AUTH_SCHEME:-}" ]; then
  upsert_env "AI_AUTH_SCHEME" "$AI_AUTH_SCHEME"
fi

if [ -n "${TELEGRAM_BOT_TOKEN:-}" ]; then
  upsert_env "SYLVIE_TELEGRAM_TOKEN" "$TELEGRAM_BOT_TOKEN"
fi

if [ -n "${TELEGRAM_OWNER_ID:-}" ]; then
  upsert_env "SYLVIE_TELEGRAM_OWNER_ID" "$TELEGRAM_OWNER_ID"
  upsert_env "SYLVIE_TELEGRAM_USERS" "${TELEGRAM_OWNER_ID}:owner"
fi

echo "Setting permissions and verifying installation..."
mkdir -p /var/lib/sylvie /opt/sylvie /etc/sylvie
chmod -R 755 /opt/sylvie
chmod 600 /etc/sylvie/sylvie.env || true

echo "Starting / restarting sylvie service..."
systemctl daemon-reload || true
systemctl enable sylvie || true
systemctl restart sylvie || systemctl start sylvie || true
sleep 3
systemctl status sylvie --no-pager || true
