# Upstream provenance

This directory contains an unmodified copy of the ZeroClaw source tree, pinned to
a release, so the deployment in `deploy/zeroclaw-telegram/` can be built from and
modified in this repository.

| field | value |
| --- | --- |
| Project | ZeroClaw — https://github.com/zeroclaw-labs/zeroclaw |
| Website / docs | https://www.zeroclaw.com · https://docs.zeroclaw.com/master/en/introduction.html |
| Version | `v0.9.1` (released 2026-12-13) |
| Commit | `3dfe4a2932fcca1ba14b29137ecfdab5639ba048` |
| Source archive | https://codeload.github.com/zeroclaw-labs/zeroclaw/tar.gz/refs/tags/v0.9.1 |
| Archive SHA-256 | `7ad18f952ed474b90aa66484978da54676e95cfd39bc6fb79b758f63e4028bdf` |
| Vendored on | 2026-12-27 |
| Files | 2392 (see `MANIFEST.sha256`) |
| Uncompressed size | 86 MB |
| License | Apache-2.0 OR MIT — see `zeroclaw/LICENSE-APACHE`, `zeroclaw/LICENSE-MIT`, `zeroclaw/NOTICE` |

## What is included

The complete release archive, byte for byte: `Cargo.toml`, `Cargo.lock`,
`crates/`, `src/`, `apps/`, `web/`, `tests/`, `docs/`, `firmware/`, `scripts/`,
`xtask/`, `install.sh`, the Dockerfiles, and the licence files.

## What is not included

`docs/book/po/` is a **git submodule** in upstream
(`https://github.com/zeroclaw-labs/zeroclaw-docs-translations.git`). Release
archives never contain submodule content, so the translated documentation
catalogue is absent. Nothing in the Rust build or the container image needs it;
only rebuilding the docs book does. Fetch it with:

```sh
git clone https://github.com/zeroclaw-labs/zeroclaw-docs-translations.git \
  source/zeroclaw/docs/book/po
```

Ten files are committed with `git add -f` because upstream's own `.gitignore`
(which travels with the tree) excludes them: the `.pr-evidence/*.png` review
screenshots, `web/dist/logo.png`, and six public CA test fixtures under
`crates/zeroclaw-tls/tests/fixtures/emudhra/*.pem`. None of them contains a
private key; they are excluded upstream only because `.gitignore` treats
`*.pem`, `dist/` and evidence screenshots as local artifacts.

## Attribution

ZeroClaw is dual-licensed under Apache-2.0 and MIT. The upstream licence files
travel with this copy unchanged, which is what both licences require when
redistributing. If you publish a modified build, keep `LICENSE-APACHE`,
`LICENSE-MIT` and `NOTICE` intact and state that it is a modified version of
ZeroClaw `v0.9.1`.

## Verifying this copy

```sh
./source/verify.sh            # re-download the archive, diff it against source/zeroclaw
./source/verify.sh --manifest # check every file against MANIFEST.sha256
```

A clean run prints `identical` and exits 0. Any difference means this tree has
been modified locally — expected once changes are made here, and the diff is
then the reviewable record of exactly what changed.
