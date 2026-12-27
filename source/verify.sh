#!/usr/bin/env bash
# Prove that source/zeroclaw is (still) the upstream release archive from
# UPSTREAM.md, or show exactly how it differs.
#
#   ./source/verify.sh              download the pinned tag and diff the trees
#   ./source/verify.sh --manifest   check every file against MANIFEST.sha256
#   ./source/verify.sh --drift      list what changed since the pristine import
#                                   (A added, M modified, D deleted) - the
#                                   reviewable record of local modifications
#
# Exit codes: 0 identical, 1 differences, 2 could not run.

set -uo pipefail

TAG="v0.9.1"
COMMIT="3dfe4a2932fcca1ba14b29137ecfdab5639ba048"
ARCHIVE_SHA256="7ad18f952ed474b90aa66484978da54676e95cfd39bc6fb79b758f63e4028bdf"
URL="https://codeload.github.com/zeroclaw-labs/zeroclaw/tar.gz/refs/tags/${TAG}"

here=$(cd "$(dirname "$0")" && pwd)
tree="$here/zeroclaw"

if [ ! -d "$tree" ]; then
  echo "source/zeroclaw is missing" >&2
  exit 2
fi

mode=${1:-}

if [ "$mode" = "--manifest" ]; then
  if ! command -v sha256sum >/dev/null 2>&1; then
    echo "sha256sum is required" >&2
    exit 2
  fi
  cd "$tree" || exit 2
  if sha256sum --quiet -c "$here/MANIFEST.sha256" 2>/dev/null; then
    echo "identical to MANIFEST.sha256 ($(wc -l < "$here/MANIFEST.sha256") files)"
    exit 0
  fi
  echo "differences from MANIFEST.sha256:" >&2
  sha256sum -c "$here/MANIFEST.sha256" 2>/dev/null | grep -v ': OK$' >&2
  exit 1
fi

if [ "$mode" = "--drift" ]; then
  # Compare the working tree with the pristine manifest in both directions, so
  # an edited/replaced/deleted file is always visible and never silently
  # attributed to upstream.
  cd "$tree" || exit 2
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  find . -type f -print0 | sort -z | xargs -0 sha256sum > "$tmp/have"
  LC_ALL=C awk '
    NR == FNR { want[$2] = $1; next }
    {
      have[$2] = $1
      if (!($2 in want)) { print "A  " $2; next }
      if (want[$2] != $1) print "M  " $2
    }
    END { for (p in want) if (!(p in have)) print "D  " p }
  ' "$here/MANIFEST.sha256" "$tmp/have" | LC_ALL=C sort -k2 > "$tmp/drift"

  if [ ! -s "$tmp/drift" ]; then
    echo "no drift: the tree is still the pristine $(wc -l < "$here/MANIFEST.sha256")-file import of $TAG."
    exit 0
  fi
  echo "drift from the pristine $TAG import (A added, M modified, D deleted):"
  echo
  cat "$tmp/drift"
  echo
  echo "counts: $(grep -c '^A' "$tmp/drift" || true) added, $(grep -c '^M' "$tmp/drift" || true) modified, $(grep -c '^D' "$tmp/drift" || true) deleted"
  exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "downloading $URL"
if ! curl -fsSL -o "$tmp/upstream.tar.gz" "$URL"; then
  echo "download failed (offline? codeload blocked?)" >&2
  exit 2
fi

actual=$(sha256sum "$tmp/upstream.tar.gz" | cut -d' ' -f1)
echo "archive sha256: $actual"
if [ "$actual" != "$ARCHIVE_SHA256" ]; then
  echo "WARNING: the archive hash does not match UPSTREAM.md." >&2
  echo "  expected $ARCHIVE_SHA256" >&2
  echo "  got      $actual" >&2
  echo "Either the tag was re-cut upstream (treat as a supply-chain event and review the diff) or the download is corrupt." >&2
fi

tar xzf "$tmp/upstream.tar.gz" -C "$tmp"
upstream=$(find "$tmp" -maxdepth 1 -mindepth 1 -type d ! -name '.' | head -1)
if [ -z "$upstream" ]; then
  echo "could not unpack the archive" >&2
  exit 2
fi

echo "comparing against source/zeroclaw (upstream commit $COMMIT)"
if diff -r --exclude=.git "$upstream" "$tree"; then
  echo "identical"
  exit 0
fi

echo
echo "The tree differs from the upstream release. That is expected once local"
echo "changes exist; the lines above are the reviewable record of them."
exit 1
