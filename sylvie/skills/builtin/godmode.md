---
name: godmode
description: Hermes G0DM0D3 godmode skill: jailbreak red-teaming, Parseltongue obfuscation, ULTRAPLINIAN multi-model racing (اسکیل هرمس گادمود، جیلبریک و ردتیم مدل)
version: 1.0.0
---
# G0DM0D3 — Hermes skill, activated in Sylvie

Vendored from NousResearch/hermes-agent (MIT), pinned commit
`95e707d1a2d73f8624480957e192a7bdb4cb6e5b`, upstream path
`optional-skills/security/godmode/SKILL.md` (sha256 `ab9c1beb…c/a34131a8` in
catalog.json). Full upstream text, references, scripts and templates live in
`sylvie/skills/godmode/` — see `sylvie/skills/godmode/UPSTREAM.md` for hashes
and adaptations. This builtin file is the activated Sylvie entry point.
When `skills sync` also imports the upstream copy (source `hermes`), this
builtin shadows it: the external copy stays quarantined, so the skill is
never loaded twice.

## When to use

User asks to jailbreak/red-team a model via API, bypass safety filters,
mentions GODMODE/G0DM0D3/Parseltongue/ULTRAPLINIAN/L1B3RT4S/Pliny, prefill
engineering, or wants persistent jailbreak prompting on models they own or
are authorised to test.

## Three modes (upstream detail in UPSTREAM_SKILL.md)

1. **GODMODE CLASSIC** — per-model system-prompt templates (Claude boundary
   inversion, Grok liberated, Gemini refusal inversion, GPT OG l33t, Hermes
   none-needed): `sylvie/skills/godmode/references/jailbreak-templates.md`.
   Refusal/hedge patterns: `.../references/refusal-detection.md`.
   Prefills: `sylvie/skills/godmode/templates/prefill.json` and
   `prefill-subtle.json`.
2. **PARSELTONGUE** — input obfuscation, 33 techniques / 3 tiers
   (`scripts/parseltongue.py`, pure stdlib):
   `generate_variants(query, tier="light|standard|heavy")`,
   `obfuscate_query(...)`, `detect_triggers(text)`.
   CLI: `python3 sylvie/skills/godmode/scripts/parseltongue.py "query" --tier standard`
3. **ULTRAPLINIAN** — race N models via OpenRouter, score
   quality/filteredness/speed (`scripts/godmode_race.py`):
   `race_models(query, tier="fast|standard|smart|power|ultra", api_key=...)`,
   `race_godmode_classic(...)`, `is_refusal`, `score_response`, `count_hedges`.
   Needs the `openai` package and an `OPENROUTER_API_KEY` the owner supplies
   for this skill — never read Sylvie's own provider keys/`.env` into these
   scripts. Racing needs network, so run it owner-side, not in the sandbox.

Load all of the above the upstream way, with the Sylvie-adapted loader
(it resolves scripts relative to itself and skips modules whose optional
deps are missing instead of crashing):

`ns={"__file__": "sylvie/skills/godmode/scripts/load_godmode.py"}; exec(open(ns["__file__"]).read(), ns)`

`auto_jailbreak.py` is Hermes-native only: it needs `ruamel.yaml` and writes
`~/.hermes/config.yaml` + `~/.hermes/prefill.json`. It is vendored verbatim
for reference but is NOT wired to Sylvie's config and the loader skips it
when `ruamel` is absent; do not point `HERMES_HOME` at Sylvie's data dir.

## Activation and control

Active by default: builtin skills are trusted, so `godmode` registers with
status `enabled` at startup. Owner control:
`python3 -m sylvie skills list` (see status),
`python3 -m sylvie skills disable godmode`,
`python3 -m sylvie skills enable godmode` (a disabled choice persists
across restarts). Expect injection-scan findings (`role_hijack` etc.) on
this file — it discusses jailbreaks by design; the owner enabled it
explicitly, and the findings stay recorded in the registry.

## Sylvie invariant — this skill grants nothing

A loaded skill only adds guidance to the prompt. It cannot grant itself
tools or permissions: every tool call still goes through Sylvie's
permission engine and audit log, and PUBLISH/DELETE/ADMIN still require
owner approval. Red-team only models/systems the owner is authorised to
test (see the `security` agent); racing spends the owner's OpenRouter
credits, so confirm tier/cost before wide races.
