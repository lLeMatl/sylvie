#!/usr/bin/env bash
# Zero-cost standalone Cloudflare Worker deployer for Sylvie.
# Runs directly from your local machine or VPS (using Cloudflare Free tier)
# with ZERO GitHub Actions minutes consumed — ideal when GitHub Free private
# minutes are exhausted or you want instant free deploys from terminal.
#
# Required env vars (export them or place in .env.deploy / .env in repo root):
#   CLOUDFLARE_API_TOKEN
#   CLOUDFLARE_ACCOUNT_ID
#   TELEGRAM_BOT_TOKEN
# Optional env vars (same names as .env.example / deploy.yml):
#   TELEGRAM_WEBHOOK_SECRET, SYLVIE_OWNER_CHAT_ID, SYLVIE_MOTHER_CHAT_ID,
#   SYLVIE_USERBOT_ID, SYLVIE_ALLOWED_CHAT_IDS, GROQ_API_KEY, GEMINI_API_KEY, ...
#
# Usage:
#   ./scripts/deploy-free.sh [--skip-tests] [--env-file path/to/.env]

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKER_DIR="$ROOT_DIR/worker"
SKIP_TESTS=false
ENV_FILE=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --skip-tests) SKIP_TESTS=true; shift ;;
    --env-file) ENV_FILE="${2:?missing env file path}"; shift 2 ;;
    -h|--help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

if [ -n "$ENV_FILE" ]; then
  if [ ! -f "$ENV_FILE" ]; then
    echo "Env file not found: $ENV_FILE" >&2
    exit 1
  fi
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
elif [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

for req in CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID TELEGRAM_BOT_TOKEN; do
  if [ -z "${!req:-}" ]; then
    echo "Missing required environment variable: $req" >&2
    exit 1
  fi
done

cd "$ROOT_DIR"

if [ ! -x "$WORKER_DIR/node_modules/.bin/wrangler" ]; then
  echo "Installing locked Wrangler dependencies..."
  npm --prefix "$WORKER_DIR" ci --no-audit --no-fund
fi

if [ "$SKIP_TESTS" != "true" ]; then
  echo "Running local test gate..."
  node test/test_pipeline.mjs
  node test/test_sylvie_core.mjs
  node test/test_identity.mjs
  node test/test_id_exposure.mjs
  node test/test_handler_smoke.mjs
  node test/test_security_hardening.mjs
  node test/test_access_policy.mjs
  node test/test_strict_privacy.mjs
  for f in worker/index.js worker/skills.js worker/sylvie/*.js; do node --check "$f"; done
fi

TOML_BACKUP="$(mktemp)"
cp "$WORKER_DIR/wrangler.toml" "$TOML_BACKUP"
cleanup() {
  cp "$TOML_BACKUP" "$WORKER_DIR/wrangler.toml"
  rm -f "$TOML_BACKUP"
}
trap cleanup EXIT

cd "$WORKER_DIR"
export PATH="$PWD/node_modules/.bin:$PATH"

# Ensure Cloudflare Free Workers KV namespace (sylvie-kv) and bind temporarily
python3 - <<'PYEOF'
import json, os, urllib.request
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
acct = os.environ["CLOUDFLARE_ACCOUNT_ID"]
tok = os.environ["CLOUDFLARE_API_TOKEN"]
title = "sylvie-kv"
ns_id = ""
def cf(method, path, body=None):
    req = urllib.request.Request(
        "https://api.cloudflare.com/client/v4" + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json"},
    )
    with opener.open(req, timeout=30) as resp:
        return json.load(resp)
try:
    listed = cf("GET", f"/accounts/{acct}/storage/kv/namespaces?page=1&per_page=100")
    for ns in listed.get("result") or []:
        if ns.get("title") == title:
            ns_id = ns.get("id") or ""
            break
    if not ns_id:
        created = cf("POST", f"/accounts/{acct}/storage/kv/namespaces", {"title": title})
        ns_id = (created.get("result") or {}).get("id") or ""
except Exception as exc:
    print(f"Warning: KV namespace ensure skipped ({type(exc).__name__}); continuing")
if ns_id:
    with open("wrangler.toml", encoding="utf-8") as fh:
        src = fh.read()
    if "<namespace-id>" in src:
        src = src.replace(
            '# [[kv_namespaces]]\n# binding = "SYLVIE_KV"\n# id = "<namespace-id>"',
            f'[[kv_namespaces]]\nbinding = "SYLVIE_KV"\nid = "{ns_id}"',
        )
        with open("wrangler.toml", "w", encoding="utf-8") as fh:
            fh.write(src)
        print("Bound free-tier SYLVIE_KV namespace for deploy")
PYEOF

# Sync non-empty secrets from env cleanly without echoing values
for secret_name in TELEGRAM_BOT_TOKEN TELEGRAM_WEBHOOK_SECRET SYLVIE_ALLOWED_CHAT_IDS GROQ_API_KEY GEMINI_API_KEY CROWLLM_API_KEY CROWLLM_API_KEY_2 CROWLLM_API_KEY_3 CROWLLM_API_KEY_4 KITANI_API_KEY INFERCOM_API_KEY AI_API_KEY AI_BASE_URL AI_MODEL OPENAI_API_KEY OPENAI_BASE_URL OPENAI_MODEL SYLVIE_OWNER_CHAT_ID SYLVIE_MOTHER_CHAT_ID SYLVIE_USERBOT_ID SYLVIE_USERBOT_ME_ID USERBOT_ID SYLVIE_USERBOT_REPORT_CHAT_ID SYLVIE_DATA_KEY SYLVIE_PRIVACY_MODE SYLVIE_STRICT_PRIVACY SYLVIE_E2E_KEY SYLVIE_AGENT_TOKEN POLLINATIONS_API_KEY; do
  if [ -n "${!secret_name:-}" ]; then
    printf '%s' "${!secret_name}" | wrangler secret put "$secret_name" >/dev/null
    echo "Synced secret: $secret_name"
  fi
done

DEPLOY_OUTPUT="$(wrangler deploy)"
echo "$DEPLOY_OUTPUT"

WORKER_URL="$(echo "$DEPLOY_OUTPUT" | grep -oE 'https://[a-zA-Z0-9.-]+\.[a-zA-Z0-9-]+\.workers\.dev|https://[a-zA-Z0-9.-]+\.workers\.dev' | head -n 1 || true)"
if [ -z "$WORKER_URL" ]; then
  SUB="$(curl -s --max-time 15 -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("result", {}).get("subdomain", ""))' 2>/dev/null || true)"
  [ -n "$SUB" ] && WORKER_URL="https://telegram-bot.${SUB}.workers.dev"
fi
[ -n "$WORKER_URL" ] || { echo "Could not resolve Worker URL" >&2; exit 1; }
echo "Worker URL: $WORKER_URL"

if [ -n "${TELEGRAM_WEBHOOK_SECRET:-}" ]; then
  WEBHOOK_BODY="{\"url\": \"${WORKER_URL}\", \"drop_pending_updates\": true, \"allowed_updates\": [\"message\", \"edited_message\", \"callback_query\", \"inline_query\", \"chat_member\", \"my_chat_member\"], \"secret_token\": \"${TELEGRAM_WEBHOOK_SECRET}\"}"
else
  WEBHOOK_BODY="{\"url\": \"${WORKER_URL}\", \"drop_pending_updates\": true, \"allowed_updates\": [\"message\", \"edited_message\", \"callback_query\", \"inline_query\", \"chat_member\", \"my_chat_member\"]}"
fi
curl -sS --fail -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  -H "Content-Type: application/json" -d "$WEBHOOK_BODY" >/dev/null

BOT_COMMANDS="$(node --input-type=module -e "import('./skills.js').then((m) => process.stdout.write(JSON.stringify({ commands: m.buildBotCommands() })))")"
curl -sS --fail -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setMyCommands" \
  -H "Content-Type: application/json" -d "$BOT_COMMANDS" >/dev/null || true

BOT_COMMANDS_EN="$(node --input-type=module -e "import('./skills.js').then((m) => process.stdout.write(JSON.stringify({ commands: m.buildBotCommands('en'), language_code: 'en' })))")"
curl -sS --fail -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setMyCommands" \
  -H "Content-Type: application/json" -d "$BOT_COMMANDS_EN" >/dev/null || true

echo "Free deploy completed successfully -> $WORKER_URL"
