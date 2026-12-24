#!/usr/bin/env bash
# Accept either full known_hosts entries or an independently verified SHA256
# fingerprint. A scanned key is used ONLY if it matches the supplied pin.
set -euo pipefail
umask 077
host=${1:-}
known_hosts=${2:-}
[[ "$host" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$ && -f "$known_hosts" ]] || { echo 'Invalid SSH host settings' >&2; exit 1; }
pin=$(cat "$known_hosts")
if [[ ! "$pin" =~ ^SHA256:[a-zA-Z0-9+/]{43}$ ]]; then
  ssh-keygen -lf "$known_hosts" >/dev/null 2>&1 || { echo 'known_hosts must contain public host key entries or one verified SHA256 fingerprint' >&2; exit 1; }
  exit 0
fi
scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/hermes-hostkey.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
# The scan is unauthenticated. No scanned key is trusted unless its SHA256
# fingerprint exactly matches the pin provided independently by the owner.
timeout 25 ssh-keyscan -T 8 -t ed25519,ecdsa,rsa "$host" > "$scratch/scan" 2>/dev/null || true
while IFS=' ' read -r scanned_host algorithm public_key _; do
  [[ "$scanned_host" == "$host" && "$algorithm" =~ ^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521)$ && "$public_key" =~ ^[a-zA-Z0-9+/=]+$ ]] || continue
  fingerprint=$(printf '%s %s\n' "$algorithm" "$public_key" | ssh-keygen -lf - -E sha256 2>/dev/null | awk '{print $2}') || continue
  if [[ "$fingerprint" == "$pin" ]]; then
    printf '%s %s %s\n' "$host" "$algorithm" "$public_key" > "$known_hosts"
    exit 0
  fi
done < "$scratch/scan"
echo 'No scanned host key matches the independently supplied SSH fingerprint' >&2
exit 1
