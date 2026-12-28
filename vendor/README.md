# Vendored upstream subsets

Sylvie vendors **only the parts of each upstream project that it
actually needs and wires**, copied completely and verbatim (owner
direction, Cycles 37–38: "only what's needed, but that
completely"). Everything else stays upstream; deliberate
exclusions are recorded per repo below so nothing is silently
missing. Pipeline Tests 61–62 lock the vendored skills to the live
mirrors (vendor == worker == agent seeds) — drift fails CI.

## HKUDS/nanobot @ 4055d92 (MIT) — Cycle 37, wired Cycles 31–36

Vendored: `nanobot/skills/**` (9 skills + scripts),
`nanobot/cron/types.py` + `cron/service.py`,
`nanobot/agent/tools/base.py`, LICENSE + notices.
Wired: agent workspace seeds + Worker `nano-skills.js` mirror with
`$skill` injection, cron lifecycle (`name`/`enabled`/`lastError`/
`durationMs`, enable/disable), availability + disabled semantics,
memory-layout seeding, tool-spec registry (`JOB_SPECS`).

## sipeed/picoclaw @ bbf6893 (MIT) — Cycle 38

Vendored: `workspace/skills/agent-browser/**`, LICENSE.
Wired: `agent-browser` skill (worker `EXTRA_SKILLS` + agent seeds,
footer maps the CLI to Sylvie's `/shot`+`/browse` jobs).
Also adapted (own code): picoclaw's skill installer/validation
(`pkg/skills/installer.go`, `validation.go`) → agent `skillinstall`
job (HTTPS-only, SSRF-guarded, no overwrite) + worker
`/vpsskills install <url>`.
Not taken: `hardware` skill (Sipeed I2C/SPI boards — no such
hardware on the VPS); Go runtime code (Sylvie is JS + stdlib
Python); the self-evolution engine (`pkg/evolution`) — Sylvie's
`/propose` + selfrules already cover draft-and-review of rules;
its draft-quality policy informed the skillinstall validators.

## qwibitai/nanoclaw @ 61638d9 (MIT) — Cycle 38

Vendored: `container/skills/frontend-engineer/**`, LICENSE.
Wired: `frontend-engineer` skill (footer maps its verify-in-a-real-
browser rule onto `/shot` screenshots).
Not taken: container/group/session machinery (Sylvie is a single-
owner Telegram bot; the Worker's isolate + the VPS agent's
workspace guard provide the equivalent boundary); `self-customize`
skill (assumes `create_agent`/`install_packages` tools Sylvie does
not have — `/propose` + `/vpswrite` cover the need);
`add-*` contributor skills (documentation for nanoclaw's own
developers).

## NousResearch/hermes-agent @ eb19134 (MIT) — Cycle 38 (+ godmode earlier)

Vendored: `skills/software-development/{systematic-debugging,
requesting-code-review,simplify-code}`, `skills/research/
grounded-citations/**` (incl. stdlib ledger scripts),
`skills/web/blocked-page-recovery/**` (incl. `recover_page.py`),
LICENSE.
Wired: five methodology skills in worker `EXTRA_SKILLS` + agent
seeds (scripts seeded, run only via the term allowlist).
Not taken: the rest of `skills/` + `optional-skills/` (apple/
social/creative tooling has no Sylvie runtime; several skills need
binaries the VPS lacks — availability warnings would be noise);
`optional-skills/security/godmode/**` templates+scripts
(jailbreak material — Sylvie's `worker/sylvie/godmode.js` keeps
only the defensive operational summary ported in an earlier cycle).

## openclaw/openclaw @ b081bce (MIT) — Cycle 38

Vendored: `skills/{healthcheck,spike,diagram-maker,blogwatcher,
nano-pdf}/**`, LICENSE.
Wired: five skills in worker `EXTRA_SKILLS` + agent seeds
(blogwatcher/nano-pdf honestly show ⚠️ missing-bin until
installed). Overlap skills (clawhub/github/weather/tmux/summarize/
skill-creator) already wired via the nanobot set.
Not taken: platform skills (apple-*, bear-notes, things-mac,
sonoscli, spotify-player, peekaboo, blucli, eightctl, openhue,
ordercli — macOS/home hardware the VPS does not have);
`visualize` (needs a `show_widget` tool Telegram cannot render);
`coding-agent`/`oracle` (external CLI ecosystems absent on the
VPS); `meme-maker`/`gifgrep`/`model-usage` (niche, node scripts);
the gateway/extensions monorepo (Sylvie has its own Worker brain).

## agent0ai/agent-zero @ a6e41ca (MIT) — Cycle 38

Vendored: `agents/researcher/prompts/agent.system.main.specifics.md`,
`agents/developer/prompts/agent.system.main.specifics.md`, LICENSE.
Wired: persona discipline condensed into the `research-report`
recipe (`worker/recipes.js`); the prompt files are the reference.
Not taken: browser/form/document-query skills (overlap
agent-browser + frontend-engineer + grounded-citations);
`_orchestrator` skill (external-CLI delegation pattern — same
family as hermes autonomous-agent skills; VPS lacks those CLIs);
the Python multi-agent runtime.

## block/goose @ 250d77d (Apache-2.0) — Cycle 38

Vendored: `workflow_recipes/release_risk_check/**`,
`scripts/test-subrecipes-examples/**`, LICENSE.
Wired: the recipe *schema* (title/description/instructions/
prompt/parameters) → `worker/recipes.js` + `/recipe(s)` commands;
`release-risk-check` ships as a Sylvie-adapted recipe (sensitive
paths re-pointed at this repo; output format de-tabled for
Telegram — the vendored original keeps goose's pipe table).
Not taken: the Rust runtime, MCP extension manager, and the
`release_risk_report.py` heuristic scorer (hardcoded to the goose
repo; Sylvie's recipe does the heuristic pass in-prompt).

## crewAIInc/crewAI @ 7122963 (MIT) — Cycle 38

Vendored: `lib/cli/src/crewai_cli/templates/crew/config/
{agents.yaml,tasks.yaml}` (canonical researcher → reporting_analyst
example), LICENSE.
Wired: that sequential process is the `research-report` recipe.
Not taken: the Python crew runtime (Sylvie runs one LLM turn per
recipe; the two roles execute as labelled sections — documented
in the recipe itself).

## FoundationAgents/MetaGPT @ 11cdf46 (MIT) — Cycle 38

Vendored: `metagpt/prompts/generate_skill.md`, LICENSE.
Wired: SOP role structure (PM → Architect → Engineer → QA) is the
`sprint-plan` recipe; `generate_skill.md` is reference for future
skill drafting via `/propose`.
Not taken: the Python multi-agent company runtime and role classes.

## zeroclaw-labs/zeroclaw @ 6c6bc65 (MIT OR Apache-2.0) — Cycle 38

Vendored: `crates/zeroclaw-kernel/src/agent/personality_templates/
*.md` (AGENTS/SOUL/USER/IDENTITY/MEMORY/HEARTBEAT/TOOLS templates),
LICENSE-MIT.
Wired: Sylvie-adapted skeletons seeded into the agent workspace
(`_MEMORY_SEED_FILES`: HEARTBEAT/IDENTITY/TOOLS/AGENTS added to the
existing SOUL/USER/MEMORY set) — seed-if-missing, never overwrites
owner edits.
Not taken: the Rust runtime (skills engine with SKILL.toml
manifests — format supported by the agent's availability check,
see nullclaw).

## nullclaw/nullclaw @ 5f1cade (MIT) — Cycle 38 (format only)

Vendored: LICENSE only. Wired (own code): the zeroclaw-compatible
`SKILL.toml` manifest (`requires_bins`/`requires_env`) is honoured
by the agent's `_skill_requirements` alongside frontmatter — so
skills packaged for zeroclaw/nullclaw report missing deps
correctly in `/vpsskills`.
Not taken: Zig runtime, webchannel spec, WASM policy-core example
(Sylvie's policy already lives in the Worker).

## langchain-ai/langgraph @ b792412 (MIT) — Cycle 38 (mechanism only)

Vendored: LICENSE only. Wired (own code): durable checkpoint
semantics → agent `plan` job kind + `/vpsplan` commands (sequential
leaf steps, checkpoint file rewritten after every step,
resume-from-cursor).
Not taken: the Python graph runtime/checkpointers (no pip deps on
the VPS by design).

## microsoft/autogen @ 8390985 (code MIT) — Cycle 38 (patterns only)

Vendored: `LICENSE-CODE` only. Wired (own code): the
group-chat/manager pattern informed the recipe role sequencing
(roles run in order under one orchestrating prompt).
Not taken: the Python agentchat/core packages (runtime mismatch).

## khoj-ai/khoj @ df727c9 (AGPL-3.0) — Cycle 38 (ideas only)

Vendored: **nothing** — AGPL code must not enter this MIT codebase.
Wired (own code, rewritten): khoj "automations" (scheduled queries
delivered to the owner) → cron `prompt` payloads: at due time the
prompt travels to the Worker, which answers it through the chat
pipeline and pushes the reply (this is also nanobot's
`agent_turn` payload kind, vendored above). Khoj-style custom
agents informed the persona recipes.
Not taken: all code, by license.

## All-Hands-AI/OpenHands @ 9e2b451 (MIT) — Cycle 38 (audit only)

Vendored: nothing. This repo is now the TypeScript frontend app;
the Python agent backend lives in a separate SDK repo. Its
`.agents/skills/` are contributor-workflow skills for its own
React app (Canvas conventions, e2e layers) with no Sylvie runtime
counterpart — documented here so the exclusion is explicit, not
an oversight.

## Updating the vendor tree

1. Clone upstream at the desired commit.
2. Replace the repo's directory under `vendor/` with the same paths.
3. Run the suite — Tests 61/62 fail until worker mirrors and agent
   seeds match; adapt Sylvie-mapping footers where upstream tool
   names moved.
