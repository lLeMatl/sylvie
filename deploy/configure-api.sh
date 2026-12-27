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
  echo "Calling Telegram API to reset bot description and drop any rogue webhooks..."
  python3 -c "
import json, urllib.request, os
token = os.environ.get('TELEGRAM_BOT_TOKEN', '').strip()
if token:
    for method, payload in [
        ('deleteWebhook', {'drop_pending_updates': True}),
        ('setMyDescription', {'description': 'سلام! من Sylvie هستم 🌱 دستیار هوش مصنوعی شخصی شما.'}),
        ('setMyShortDescription', {'short_description': 'دستیار هوش مصنوعی شخصی Sylvie 🌱'}),
    ]:
        try:
            req = urllib.request.Request(
                f'https://api.telegram.org/bot{token}/{method}',
                data=json.dumps(payload).encode(),
                headers={'content-type': 'application/json', 'user-agent': 'Sylvie/0.2'}
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                print(f'Telegram {method}:', resp.status, resp.read().decode()[:100])
        except Exception as e:
            print(f'Telegram {method} error:', e)
" || true
else
  echo "WARNING: TELEGRAM_BOT_TOKEN environment variable is EMPTY in GitHub Actions runner!"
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
