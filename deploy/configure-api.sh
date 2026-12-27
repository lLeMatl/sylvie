#!/usr/bin/env bash
# Injects configuration into /etc/sylvie/sylvie.env and restarts the service.
set -euo pipefail

TARGET="/etc/sylvie/sylvie.env"
if [ ! -f "$TARGET" ]; then
  mkdir -p /etc/sylvie
  touch "$TARGET"
fi

upsert_env() {
  local key="$1"
  local val="$2"
  if grep -q "^${key}=" "$TARGET" 2>/dev/null; then
    sed -i "s|^${key}=.*|${key}=${val}|" "$TARGET"
  else
    echo "${key}=${val}" >> "$TARGET"
  fi
}

echo "Configuring environment in $TARGET..."

# AI Provider Settings
upsert_env "AI_API_KEY" "${AI_API_KEY:-sk-ahura2232}"
upsert_env "AI_BASE_URL" "${AI_BASE_URL:-https://ahura.site/v1}"
upsert_env "AI_MODEL" "${AI_MODEL:-puta}"
upsert_env "AI_AUTH_SCHEME" "${AI_AUTH_SCHEME:-bearer}"

# Telegram Settings
if [ -n "${TELEGRAM_BOT_TOKEN:-}" ]; then
  upsert_env "SYLVIE_TELEGRAM_TOKEN" "$TELEGRAM_BOT_TOKEN"
fi

upsert_env "SYLVIE_TELEGRAM_OWNER_ID" "8987218679"
upsert_env "SYLVIE_TELEGRAM_USERS" "8987218679:owner"

echo "Setting file permissions..."
mkdir -p /var/lib/sylvie /opt/sylvie /etc/sylvie
chmod -R 755 /opt/sylvie
chmod 600 /etc/sylvie/sylvie.env || true

echo "Starting/Restarting Sylvie service..."
systemctl daemon-reload || true
systemctl enable sylvie || true
systemctl restart sylvie || systemctl start sylvie || true
sleep 3
systemctl status sylvie --no-pager || true
