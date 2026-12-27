#!/usr/bin/env bash
# Optional browser agent: the combination tested with Sylvie (x86_64).
set -euo pipefail
command -v npm >/dev/null || { echo "install Node.js 20+ first"; exit 1; }
sudo npm install -g agent-browser@0.45.1
curl -fL -o /tmp/lightpanda https://github.com/lightpanda-io/browser/releases/download/nightly/lightpanda-x86_64-linux
sha256sum /tmp/lightpanda   # nightly is a moving target: record this hash after testing
sudo install -m 755 /tmp/lightpanda /usr/local/bin/lightpanda
echo "Set SYLVIE_LIGHTPANDA=/usr/local/bin/lightpanda (note: Lightpanda is AGPL-3.0)"
