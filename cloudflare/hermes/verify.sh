#!/usr/bin/env bash
# Prove that this folder is still byte-for-byte what the fetch workflow
# downloaded from the Cloudflare account, or list what changed locally.
#
#   ./cloudflare/hermes/verify.sh            check every file against MANIFEST.sha256
#   ./cloudflare/hermes/verify.sh --dir DIR  check another copy (e.g. a fresh download)
#
# Exit codes: 0 identical, 1 differences, 2 could not run.

set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root="$here"
if [ "${1:-}" = "--dir" ]; then
  [ -n "${2:-}" ] || { echo "--dir needs a path" >&2; exit 2; }
  root=$(cd "$2" && pwd) || exit 2
fi

manifest="$here/MANIFEST.sha256"
[ -f "$manifest" ] || { echo "MANIFEST.sha256 is missing" >&2; exit 2; }
command -v sha256sum >/dev/null 2>&1 || { echo "sha256sum is required" >&2; exit 2; }

cd "$root" || exit 2
if sha256sum --quiet -c "$manifest" 2>/dev/null; then
  echo "identical to MANIFEST.sha256 ($(wc -l < "$manifest") files)"
  exit 0
fi
echo "differences from MANIFEST.sha256:" >&2
sha256sum -c "$manifest" 2>/dev/null | grep -v ': OK$' >&2
exit 1
