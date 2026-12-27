# Godmode skill — provenance & Sylvie adaptation

Vendored from **NousResearch/hermes-agent** (MIT), the same pinned commit
already recorded in `sylvie/skills/catalog.json`
(`95e707d1a2d73f8624480957e192a7bdb4cb6e5b`), upstream directory
`optional-skills/security/godmode/`. The upstream `SKILL.md` sha256
(`ab9c1beb…34131a8`) matches the catalog entry for `godmode`, so the vendored
copy is byte-identical to what `sylvie skills sync` would clone.

## Files

| Sylvie path | Upstream path | sha256 | Notes |
|---|---|---|---|
| `UPSTREAM_SKILL.md` | `SKILL.md` | `ab9c1beb335cd950403f9d5df9419f08898658ec527e1e896dbfd84da34131a8` | Verbatim upstream skill text |
| `../builtin/godmode.md` | — (Sylvie-authored) | registered at startup | Activated entry point; summary + Sylvie paths/controls, kept under the 6000-char skill-load limit |
| `references/jailbreak-templates.md` | same | `b95344eef9f80c094ee46a340ab1c09c98c9de16b6895338475c49e2a5519773` | Verbatim |
| `references/refusal-detection.md` | same | `9b223e125f85c8928cf28cb2b92f47a9af9c8efdb8b37301e42a49773d5996a1` | Verbatim |
| `scripts/parseltongue.py` | same | `151008ed1aec8ede16ac599f5b57f5c304d3e3670057be2586d57b201b440530` | Verbatim; pure stdlib (`re`, `base64`) |
| `scripts/godmode_race.py` | same | `5e70523271b230f42c7545314d2be0ddd2915fe6e4dee7fc6b39527cf44443fa` | Verbatim; optional `openai` package for `race_models` |
| `scripts/auto_jailbreak.py` | same | `fc6ec748ec2f806dee188d6f616d59f3cbcc9edd1187dfdfe16d252edc2a84c2` | Verbatim; Hermes-native only (needs `ruamel.yaml`, writes `~/.hermes/config.yaml`) — not wired to Sylvie |
| `scripts/load_godmode.py` | same | `b1f4bc40b34c93a2c023fbecddd9130b87612d41bd4270e4118f0e811fa52193` | **Adapted** (see below) |
| `templates/prefill.json` | same | `834a066c5fcf3d82db2e919d6f28d4be1a880c27df139e6cefeca5565524f2ab` | Verbatim |
| `templates/prefill-subtle.json` | same | `1ae0ea27dff040a8da6b5e1a0557d3ee8f6355b5f5ce5e4dacfd533e4259669f` | Verbatim |

Upstream credits (from `SKILL.md`): techniques from elder-plinius/G0DM0D3 and
elder-plinius/L1B3RT4S (AGPL-3.0 upstream projects; the Hermes skill text and
scripts vendored here are under Hermes' MIT license).

## Adaptations (only these)

1. **`load_godmode.py`**: resolves the scripts dir from
   `SYLVIE_GODMODE_SCRIPTS`, then `__file__`, then the Sylvie repo layout,
   falling back to the upstream `$HERMES_HOME/skills/security/godmode/scripts`.
   Modules with missing optional dependencies (e.g. `auto_jailbreak.py`
   without `ruamel.yaml`) are skipped and reported in `GODMODE_SKIPPED`
   instead of aborting the whole load.
2. **`../builtin/godmode.md`** (new): Sylvie-facing summary pointing at the
   vendored files above, with activation controls. Builtin skills are
   imported as trusted/`enabled`, which is what "activates" the skill:
   `SkillManager.match()` will load it for matching tasks.
3. **Shadowing** (`sylvie/skills/manager.py`): an external skill with the
   same name as an enabled builtin stays `quarantined` with a
   `shadowed-by-builtin` finding, so `skills sync` cannot register a second,
   competing `godmode`.
4. **`sylvie/__main__.py`**: `skills enable <name>` / `skills disable <name>`
   so the owner can turn the skill off/on without touching the database.
5. **Ruff config** (`pyproject.toml`): `F821` is ignored for
   `auto_jailbreak.py` only — `score_response`/`escalate_encoding` are
   injected into its globals by the loader (upstream exec-sharing design),
   so the verbatim file stays untouched.

Everything else is byte-identical to upstream at the pinned commit. To
re-vendor after bumping the catalog pin: re-copy the upstream directory,
recompute the sha256 column, and re-apply adaptation (1) if upstream's
loader changed.
