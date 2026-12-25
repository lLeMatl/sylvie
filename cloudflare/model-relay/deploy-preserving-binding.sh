#!/usr/bin/env bash
# A later deployment must re-declare the existing account Secrets Store binding.
set -euo pipefail
cd -- "$(dirname -- "$0")"
umask 077
scratch=$(mktemp -d "${TMPDIR:-/tmp}/hermes-model-deploy.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
python3 build_bound_config.py "$PWD/src/index.js" "$scratch/wrangler.toml"
npx wrangler deploy --config "$scratch/wrangler.toml" --keep-vars
