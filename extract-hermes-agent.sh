#!/bin/sh
set -eu

repo_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
destination=${1:-"$repo_dir/hermes-agent"}

if [ -e "$destination" ]; then
    echo "Destination already exists: $destination" >&2
    exit 1
fi

cat "$repo_dir/hermes-agent-archive/hermes-agent.tar.gz.part00" \
    "$repo_dir/hermes-agent-archive/hermes-agent.tar.gz.part01" |
    sha256sum -c "$repo_dir/hermes-agent-archive/SHA256SUMS"

mkdir -p -- "$destination"
cat "$repo_dir/hermes-agent-archive/hermes-agent.tar.gz.part00" \
    "$repo_dir/hermes-agent-archive/hermes-agent.tar.gz.part01" |
    tar -xz --strip-components=1 -C "$destination"
echo "Extracted to $destination"
