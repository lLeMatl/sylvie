#!/usr/bin/env bash
# Injects the custom AI endpoint and Telegram configuration into /etc/sylvie/sylvie.env and restarts the service.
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

echo "Configuring custom AI API endpoint in $TARGET..."
upsert_env "AI_API_KEY" "sk-ahura2232"
upsert_env "AI_BASE_URL" "https://ahura.site/v1"
upsert_env "AI_MODEL" "puta"
upsert_env "AI_AUTH_SCHEME" "bearer"

echo "Configuring Telegram token and restrictions in $TARGET..."
upsert_env "SYLVIE_TELEGRAM_TOKEN" "8636643812:AAEkEqVmnMDq6uG7gKBelZhPayb4pupRuPs"
upsert_env "SYLVIE_TELEGRAM_OWNER_ID" "8987218679"
upsert_env "SYLVIE_TELEGRAM_USERS" "8987218679:owner"

echo "Setting permissions and verifying installation..."
mkdir -p /var/lib/sylvie /opt/sylvie /etc/sylvie
chmod -R 755 /opt/sylvie
chmod 644 /etc/sylvie/sylvie.env || true

echo "Starting / restarting sylvie service..."
systemctl daemon-reload || true
systemctl enable sylvie || true
systemctl restart sylvie || systemctl start sylvie || true
sleep 3
systemctl status sylvie --no-pager || true
echo "--- Recent journal logs for sylvie ---"
journalctl -u sylvie -n 50 --no-pager || true
