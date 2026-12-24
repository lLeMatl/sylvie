#!/usr/bin/env bash
# Fail-closed Worker readiness gate. The staged bearer credential stays on the
# VPS; this runner only sees five fixed status fields. It never consumes updates.
set -euo pipefail
umask 077
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
fail() { printf '::error title=Worker gate::%s\n' "$1" >&2; exit 1; }
[[ -n ${RUNNER_TEMP:-} && -n ${VPS_HOST:-} && -n ${VPS_USER:-} && -n ${VPS_SSH_KEY:-} && -n ${VPS_KNOWN_HOSTS:-} ]] || fail 'Required SSH settings are missing.'
[[ "$VPS_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ && "$VPS_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$ ]] || fail 'Invalid SSH settings.'
[[ ${CLOUDFLARE_ACCOUNT_ID:-} =~ ^[a-fA-F0-9]{32}$ && ${CLOUDFLARE_API_TOKEN:-} =~ ^[a-zA-Z0-9_-]{20,200}$ ]] || fail 'Invalid Cloudflare settings.'
scratch=$(mktemp -d "$RUNNER_TEMP/worker-gate.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
# Do not depend on a possibly missing or stale GitHub relay URL. Derive the
# subdomain from the authenticated Cloudflare account, never from the VPS.
endpoint="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain"
if ! printf 'header = "Authorization: Bearer %s"\n' "$CLOUDFLARE_API_TOKEN" | curl -q --silent --show-error --fail --max-time 20 --proto '=https' --config - --output "$scratch/subdomain.json" "$endpoint" 2> "$scratch/curl-error"; then
  fail 'Worker origin discovery failed; details suppressed.'
fi
if ! subdomain=$(python3 - "$scratch/subdomain.json" <<'PY'
import json, re, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
    value = data['result']['subdomain']
    if data.get('success') is not True or not isinstance(value, str) or not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', value):
        raise ValueError('invalid subdomain')
    print(value)
except (OSError, ValueError, KeyError, TypeError):
    raise SystemExit(1) from None
PY
); then
  fail 'Worker origin discovery returned invalid data.'
fi
url="https://hermes-telegram-relay.$subdomain.workers.dev"
unset CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_API_TOKEN
printf '%s\n' "$VPS_SSH_KEY" > "$scratch/key"
printf '%s\n' "$VPS_KNOWN_HOSTS" > "$scratch/known-hosts"
unset VPS_SSH_KEY VPS_KNOWN_HOSTS
bash "$root/deploy/autodeploy/prepare_known_hosts.sh" "$VPS_HOST" "$scratch/known-hosts" || fail 'SSH host key verification setup failed.'
if ! timeout 150 ssh -T -i "$scratch/key" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null -o UserKnownHostsFile="$scratch/known-hosts" -o ClearAllForwardings=yes -o ConnectTimeout=15 "$VPS_USER@$VPS_HOST" "python3 - '$url'" < "$root/deploy/autodeploy/diagnose_vps_relay.py" > "$scratch/report" 2> "$scratch/error"; then
  fail 'VPS readiness probe failed; details suppressed.'
fi
printf '%s\n' 'vps_health_http=200' 'vps_unauthenticated_ready_http=401' 'vps_authenticated_ready_http=200' 'vps_relay_getme_http=200' 'vps_relay_getme_ok=1' > "$scratch/expected"
if ! cmp -s "$scratch/expected" "$scratch/report"; then
  report=''
  while IFS= read -r line; do
    if [[ "$line" =~ ^vps_(health_http|unauthenticated_ready_http|authenticated_ready_http|relay_getme_http)=[0-9]{1,3}$ || "$line" =~ ^vps_relay_getme_ok=[01]$ ]]; then
      report+="${line},"
    else
      report='unexpected_output'; break
    fi
  done < "$scratch/report"
  printf '::notice title=Worker gate categories::%s\n' "$report"
  fail 'VPS relay readiness check failed; other details suppressed.'
fi
echo 'VPS authenticated Worker readiness and getMe passed; no polling.'
