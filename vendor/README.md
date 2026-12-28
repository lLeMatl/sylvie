# Vendored upstream subset: HKUDS/nanobot

Only the parts of https://github.com/HKUDS/nanobot (commit
`4055d92a336d2cb0044447574e981f0ba585a415`) that Sylvie actually
needs and wires — copied **completely and verbatim** (MIT License;
see `nanobot/LICENSE` here and the root `THIRD_PARTY_NOTICES.md`).
Everything else upstream (agent loop, channels, providers,
webui/tui/desktop frontends, the 238KB docs tree) is deliberately
**not** vendored: Sylvie has its own equivalents (Cloudflare Worker
brain, its own catalog/commands), and the owner direction for this
integration is "only what's needed, but that completely".

## Kept here (needed + wired live)

| Upstream piece | Where it runs in Sylvie |
|---|---|
| `nanobot/skills/**` — all 9 builtin skills + `skill-creator`/`tmux` scripts | Agent workspace seeds (`NANO_SEED_SKILLS`/`NANO_SEED_FILES` in `agent/sylvie_agent.py`) + Worker mirror (`worker/nano-skills.js`), each with a one-line Sylvie-mapping footer |
| `nanobot/cron/types.py` + `cron/service.py` — schedule kinds, job lifecycle, run records | Agent cron service (`cron.json`: name/enabled/state/run-history semantics) + `/vpscron` commands |
| `nanobot/agent/tools/base.py` — Tool contract (name/description/parameters) | Agent `JOB_SPECS` + `tools` job kind, `JOB_HANDLERS` registry |

Semantics adapted from the same upstream modules (not files):
`SkillsLoader` explicit `$skill` invocation + frontmatter stripping
(`agent/skills.py`), skill availability/requirements and
disabled-skill exclusion, and the file-memory layout the vendored
`memory` skill describes (seeded skeletons in the agent workspace).

Pipeline Test 61 fails if the vendored skills drift from the live
mirrors (vendor == worker == agent). To update: re-copy the files
above from a fresh upstream clone, run the suite, and adapt the
Sylvie-mapping footers where upstream tool names moved.
