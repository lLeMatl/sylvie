#!/usr/bin/env bash
# Fail-closed Worker readiness gate. The staged bearer credential stays on the
# VPS; this runner only sees five fixed status fields. It never consumes updates.
set -euo pipefail
umask 077
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
: "${RUNNER_TEMP:?}" "${VPS_HOST:?}" "${VPS_USER:?}" "${VPS_SSH_KEY:?}" "${VPS_KNOWN_HOSTS:?}" "${RELAY_URL:?}"
[[ "$VPS_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ && "$VPS_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$ ]] || { echo 'Invalid SSH settings' >&2; exit 1; }
url=${RELAY_URL%/}
[[ "$url" =~ ^https://hermes-telegram-relay\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$ ]] || { echo 'Invalid relay origin' >&2; exit 1; }
scratch=$(mktemp -d "$RUNNER_TEMP/worker-gate.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
printf '%s\n' "$VPS_SSH_KEY" > "$scratch/key"
printf '%s\n' "$VPS_KNOWN_HOSTS" > "$scratch/known-hosts"
unset VPS_SSH_KEY VPS_KNOWN_HOSTS
bash "$root/deploy/autodeploy/prepare_known_hosts.sh" "$VPS_HOST" "$scratch/known-hosts"
if ! timeout 150 ssh -T -i "$scratch/key" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null -o UserKnownHostsFile="$scratch/known-hosts" -o ClearAllForwardings=yes -o ConnectTimeout=15 "$VPS_USER@$VPS_HOST" "python3 - '$url'" < "$root/deploy/autodeploy/diagnose_vps_relay.py" > "$scratch/report" 2> "$scratch/error"; then
  echo 'VPS readiness probe failed; details suppressed.' >&2
  exit 1
fi
printf '%s\n' 'vps_health_http=200' 'vps_unauthenticated_ready_http=401' 'vps_authenticated_ready_http=200' 'vps_relay_getme_http=200' 'vps_relay_getme_ok=1' > "$scratch/expected"
if ! cmp -s "$scratch/expected" "$scratch/report"; then
  echo 'VPS relay readiness check failed or returned unexpected output; details suppressed.' >&2
  exit 1
fi
echo 'VPS authenticated Worker readiness and getMe passed; no polling.'
