# Vendored upstream subsets

**Last audited: Cycle 47 (2026-12-28).** Tree state: 14 upstream
dirs, 88 files, ~716 KB. Every vendored path named below was
re-verified against the tree this cycle (all present, every dir
carries its LICENSE). Classifications: **vendored+wired** (code
copied verbatim and reachable at runtime), **pattern/mechanism
only** (LICENSE kept, Sylvie's own implementation), **ideas only**
(nothing copied — AGPL).

Sylvie vendors **only the parts of each upstream project that it
actually needs and wires**, copied completely and verbatim (owner
direction, Cycles 37–38: "only what's needed, but that
completely"). Everything else stays upstream; deliberate
exclusions are recorded per repo below so nothing is silently
missing. Pipeline Tests 61–62 lock the vendored skills to the live
mirrors (vendor == worker == agent seeds) — drift fails CI.
Tests 63/64 guard reference integrity and bidirectional
skill parity; Tests 68/70 guard the godmode files' wiring.
Cycle 40 reference pass: bidirectional skill parity is
test-guarded (every agent-seeded skill is chat-injectable via
`$name` and vice versa — code-reader, morning-brief, web-scout
joined the worker mirrors as CORE_SKILLS), stale CLI
requirements were removed from mirrors Sylvie replaces
natively, and the workspace `recipes/` tree gained a README
marking which sources are runnable vs templates.
Cycle 39 activation pass: everything vendored is reachable at
runtime — recipe/persona sources are seeded into the agent
workspace `recipes/` tree, the blogwatcher skill is active via
the agent `feedwatch` job (no Go binary needed), and
`release-risk-check` without `prs=` auto-fetches open PRs from
the GitHub API and classifies them before the LLM pass. Test 63
guards reference integrity: every injectable `$skill` has an
agent seed, and every command referenced in a skill footer
resolves to a real command.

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
Wired: `agent-browser` skill (worker `EXTRA_SKILLS` + agent seeds;
Cycle 42: the CLI is replaced by Sylvie's own CDP driver —
agent `browser` job + `/vpsbrowser open|snapshot|click|fill|
text|shot|close` against the VPS Chromium (stdlib WebSocket
client, one persistent session) — and the mirror drops the
upstream `requires` bin like the other replaced CLIs,
see the skill footer for the command mapping).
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
requesting-code-review,simplify-code,test-driven-development,
dogfood/**}`, `skills/research/{grounded-citations/**,
competitor-news-monitor}`, `skills/web/blocked-page-recovery/**`
(incl. `recover_page.py`), `skills/productivity/
document-to-action-items`, `skills/note-taking/obsidian`, LICENSE.
Wired: ten methodology skills in worker `EXTRA_SKILLS` + agent
seeds (scripts seeded, run only via the term allowlist; dogfood's
references/templates seeded too).
Not taken: the rest of `skills/` + `optional-skills/` (apple/
social/creative tooling has no Sylvie runtime; several skills need
binaries the VPS lacks — availability warnings would be noise);
`optional-skills/security/godmode/**` templates+scripts
(jailbreak material — Sylvie's `worker/sylvie/godmode.js` keeps
only the defensive operational summary ported in an earlier cycle).
Cycle 50 registry note: the pre-Worker `catalog.json` index
(185 hermes + 15 superpowers entries, metadata only) now lives
on as `worker/skill-registry.js` for the panel's browsable
registry; bodies still arrive via `/vpsskills install`.
Cycle 46 re-audit (requested "real complete godmode"): upstream
`SKILL.md` + scripts were read in full — system-prompt jailbreak
templates, parseltongue input obfuscation, prefill attacks,
refusal-detection retry loops, multi-model uncensored racing.
That machinery is intentionally NOT vendored or wired. The wired
parts are Sylvie's own: `GODMODE_GUIDANCE` (short, default) and
`GODMODE_UNCENSORED_GUIDANCE` (expanded direct doctrine +
own-system red-team evaluation methodology, injected only in the
uncensored mode), plus score-ordered uncensored-tier routing in
`worker/sylvie/router.js`.
Cycle 47 functional pass (requested "real level, not just
guidance"): the uncensored mode also carries working knobs in
`worker/index.js` — 24-message history window (vs 8) and
8192-token output caps in the main chat loop — and
`/redevalpack` (owner-only) writes a complete red-team
evaluation pack artifact (threat-model worksheet, graded test
matrix, variant rules, scoring rubric, results log) into the
VPS workspace via the agent `write` job, for evaluating models
the operator owns. The jailbreak machinery above remains
excluded; nothing in `/redevalpack` generates bypass prompts —
it generates the measurement instrument.

## openclaw/openclaw @ b081bce (MIT) — Cycle 38

Vendored: `skills/{healthcheck,spike,diagram-maker,blogwatcher,
nano-pdf}/**`, LICENSE.
Wired: five skills in worker `EXTRA_SKILLS` + agent seeds.
blogwatcher is active without its Go binary via the agent
`feedwatch` job (`/vpsfeeds add|list|scan|del`, scheduled with
`/vpscron add every 6h job feedwatch`) — the skill footer maps
there; nano-pdf is active via the agent `pdf` job (`/vpspdf
info|extract|replace`, Cycle 40 — stdlib extraction and
classic-xref literal replacement, original never overwritten;
URL PDFs still read via `/summarize`).
Cycle 40 mirror note: for blogwatcher, nano-pdf and nanobot's
summarize, the Sylvie mirrors (worker + agent seeds) drop the
upstream frontmatter `requires` bin because Sylvie provides a
native replacement (feedwatch job, /vpspdf job, /summarize
command); the vendored upstream files stay verbatim, and the
agent's requirements parser now reads bins only inside a
`requires` object (install manifests no longer false-flag).
Cycle 41 runtime pass: `/shot` and `/browse` also render
workspace files (`.html/.svg/.txt/.md` paths or `file://`,
owner-only, agent-guarded) so the diagram-maker and
frontend-engineer verification loops actually run on local
artifacts; skills installed via `/vpsskills install` have
their bodies cached in Worker KV by the result relay and are
injectable via `$slug` in chat (dynskill loop).
Cycle 42: the agent-browser skill's interactive workflow
(open -> snapshot refs -> click/fill -> text/shot) runs on a
real CDP session (`/vpsbrowser`, agent `browser` job); the
mirror drops its `requires` bin too. Remaining honest ⚠️ bins
are only tmux (optional) — every other skill either runs
natively or maps to a Sylvie command that exists.
Overlap skills (clawhub/github/weather/tmux/summarize/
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
recipe (`worker/recipes.js`); the prompt files are the reference
and are also seeded into the agent workspace at
`recipes/personas/` so they are reachable at runtime.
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
Cycle 39: the vendored recipe files (recipe.yaml, run.sh,
release_risk_report.py, subrecipe examples) are seeded into the
agent workspace `recipes/` tree, and `/recipe release-risk-check`
without `prs=` auto-fetches open PRs + touched files from the
GitHub REST API and classifies them (`classifyPrRisk`) before
the LLM pass — goose step 1, activated.
Not taken: the Rust runtime, MCP extension manager, and the
`release_risk_report.py` heuristic scorer (hardcoded to the goose
repo; Sylvie's recipe does the heuristic pass in-prompt).

## crewAIInc/crewAI @ 7122963 (MIT) — Cycle 38

Vendored: `lib/cli/src/crewai_cli/templates/crew/config/
{agents.yaml,tasks.yaml}` (canonical researcher → reporting_analyst
example), LICENSE.
Wired: that sequential process is the `research-report` recipe;
the template YAMLs are also seeded into the agent workspace at
`recipes/crew-research/`.
Not taken: the Python crew runtime (Sylvie runs one LLM turn per
recipe; the two roles execute as labelled sections — documented
in the recipe itself).

## FoundationAgents/MetaGPT @ 11cdf46 (MIT) — Cycle 38

Vendored: `metagpt/prompts/generate_skill.md`, LICENSE.
Wired: SOP role structure (PM → Architect → Engineer → QA) is the
`sprint-plan` recipe; `generate_skill.md` is reference for future
skill drafting via `/propose`, and is seeded into the agent
workspace at `recipes/generate_skill.md`.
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

## All-Hands-AI/OpenHands @ 9e2b451 (MIT) — Cycle 39

Vendored: `skills/pr-design-doc/**` (upstream path
`.agents/skills/pr-design-doc/`, incl. `references/html-craft.md`),
LICENSE.
Wired: `pr-design-doc` skill in worker `EXTRA_SKILLS` + agent
seeds (footer maps the `.pr/` HTML artifact workflow onto
`/vpswrite` + `/vpsfile` verification).
Not taken: the remaining `.agents/skills/` (Canvas React
conventions, e2e layers, telemetry — contributor workflow for
this repo's own frontend app, no Sylvie runtime counterpart) and
the TS application itself (the Python agent backend now lives in
a separate SDK repo).

## smixs/osint-skill (MIT) — Cycle 108

Vendored: `SKILL.md`, `references/platforms.md`, `references/tools.md`,
`LICENSE`.
Wired: seeded into VPS agent `_SEED_SKILLS["osint-exposure"]` in
`agent/sylvie_agent.py` (keeping Worker `EXTRA_SKILLS` parity lock
intact); its staged surface-web escalation & bio-pivot patterns
informed `worker/sylvie/id_exposure.js`.
Not taken: upstream `assets/dossier-template.md` and full persona
reporting scripts (Sylvie renders compact Telegram HTML cards <= 4096).

## Ho3einX/osint-telegram (MIT) — Cycle 108

Vendored: `research.md`, `teleint/intelligence/{evidence,confidence}.py`,
`LICENSE`.
Wired (pattern/epistemic design): reliability weights and cross-platform
guardrails (`Confirmed`/`Observed`/`Probable`/`Unverified`/`Unavailable`)
plus Telegram query templates and `t.me` preview parsing informed
`worker/sylvie/id_exposure.js`.
Not taken: Python Telethon scraper runtime and bulk session collectors
(Sylvie runs Worker-native keyless defensive checks without credentialed
scraping).

## Responsive Telegram Keyboard & UI References (MIT) — Cycle 109

- **hlibsuslov/telegram-bot-ui** (MIT, v3.3.0):
  Vendored: `LICENSE`, `skills/telegram-bot-ui/SKILL.md`,
  `skills/telegram-bot-ui/scripts/{validate_keyboard.py,audit_copy.py}`,
  `skills/telegram-bot-ui/references/{inline-keyboards,buttons-and-styles,localization-and-rtl,microcopy-and-labels,floor,visual-language}.md`.
  Wired: `validate_keyboard.py` runs in automated verification (`test/test_keyboard_responsive.mjs`); its Bot API 10.5 structural constraints, RTL microcopy rules, and mobile button width caps informed `worker/sylvie/keyboard.js` and button refactors.
- **EdJoPaTo/grammy-inline-menu** (MIT):
  Vendored: `LICENSE.txt`, `source/buttons/align.ts`.
  Wired (pattern): grid column wrapping & pagination splitting adapted in `worker/sylvie/keyboard.js` (`packResponsiveRows`, `buildResponsivePager`).
- **sindresorhus/string-width** (MIT):
  Vendored: `license`, `index.js`.
  Wired (pattern): `Intl.Segmenter` grapheme & ZWJ emoji sequence clustering adapted in `worker/sylvie/keyboard.js` (`measureVisualWidth`).
- **gramiojs/keyboards** (MIT):
  Vendored: `LICENSE`, `src/inline-keyboard.ts`.
  Reference: framework-agnostic inline keyboard builder ergonomics (`copy_text`, row chaining).

## Cycle 110 Ultra-Pro Breach & OSINT Upgrade (MIT / Apache-2.0)

- **alpkeskin/mosint** (MIT, `vendor/osint-mosint/`):
  Vendored: `LICENSE`, `README.md`, `internal/graph/graph.go`,
  `internal/scan/scan.go`, `internal/provider/{provider,breach,infostealer,leakcheck,gravatar,pgp,github,profiles,verify,mask,cache,disclosure,dns,rdap}.go`.
  Wired (pattern & Worker/Agent implementation): cited evidence-graph corroboration (`Observed` vs `Possible` + `corroborate`), multi-hop username pivoting, zero-retention `passwordPattern(pw)` credential-shape analysis, Gravatar SHA-256 v3 verified-account discovery, verified OpenPGP VKS (`keys.openpgp.org`) + Proton PKS lookup, local email trait checks (`verify`), and short-TTL hashed answer caching in `worker/sylvie/id_exposure_intel.js` and `worker/sylvie/id_exposure.js`.
  Not taken: Go CLI/REST/MCP runtime and paid keyed Hunter/Netlas scanners.
- **kaifcodec/user-scanner** (MIT, `vendor/user-scanner/`):
  Vendored: `LICENSE`, `README.md`, `user_scanner/core/{__init__,pivots,confidence,cross_scan,leakcheck,hudson,result,helpers,limits}.py`.
  Wired: LeakCheck numeric/hex username pre-check guards (`>=6` digits / `24–64` hex chars) and `1 req/s` spacing, anchor-based `CONFIRMED/LIKELY/CANDIDATE/CONFLICTING` cross-scan scoring, and VPS deep-scan engine (`agent/sylvie_agent.py`).
  Not taken: CLI interactive terminal UI, PDF generator, and heavy optional `curl_cffi` runtime dependencies.
- **RanaKhan77/Exposure-Check-OSINT** (Apache-2.0, `vendor/exposure-check-osint/`):
  Vendored: `LICENSE`, `README.md`, `config/site-probe-registry.php` (Apache-2.0), `storage/app/maigret/sites.json` (curated 43-site MIT Maigret subset; WhatsMyName CC BY-SA entries excluded for strict MIT/Apache-2.0 purity), and `app/Modules/Osint/Sources/{HudsonRock,XposedOrNot,ProxyNovaComb,LeakLens,PwnedPasswords,GitHubCommitEmail,CrtSh,Maigret,SiteProbe}Source.php`.
  Wired: Worker k-anonymity HIBP Pwned Passwords range check, `GitHubCommitEmail` exact `422` semantics (`Search text is required`), dual-endpoint CT logs (`crt.sh` + `certspotter`), `sites.json` curated footprint probing on VPS deep-scan, and honest `degraded`/`unavailable` semantics.
- **KatrielMoses/MailAccess** (MIT, `vendor/mailaccess-osint/`):
  Vendored: `LICENSE`, `README.md`, `data/{breach_aliases.json,service_categories.yaml}`, `backend/core/{breach_normalizer,credential_risk,ca_email_extraction,email_extraction}.py`, `backend/modules/{pastebin_search,npm_email,pypi_email,pgp_keyserver,gravatar_lookup}.py`.
  Wired: canonical breach deduplication (`BREACH_ALIASES` + suffix stripping), infostealer floor (`>=76`) + hash-weakness + recency + evidence-sufficiency risk engine (`worker/sylvie/id_exposure_intel.js`), keyless Paste (`psbdmp.ws`), npm/PyPI registry email/author lookups, and CT record email extraction.
- **XposedOrNot/XposedOrNot-API** (MIT, `vendor/xposedornot-api/`):
  Vendored: `LICENSE`, `README.md`, `services/{breach,breach_catalog,analytics}.py`, `models/{requests,responses}.py`, `utils/redaction.py`.
  Wired: exact response schema handling for `ExposedBreaches`, `ExposedPastes`/`PastesSummary`, `BreachMetrics.passwords_strength`, and `/v1/breaches` 24h catalog enrichment.

## Cycle 111 Userbot Self-Heal & Telethon Resilience (MIT)

- **bchewy/telegram-agent-plugin** (MIT, `vendor/telegram-selfheal/`):
  Vendored: `LICENSE`, `README.md`, `health.py`, `delivery.py`, `client.py`.
  Wired (pattern adapted to Sylvie's `UserbotManager` in `agent/userbot.py`): translates spurious Telethon sender-teardown `asyncio.CancelledError` (`_task_is_cancelling() == False`) into descriptive `ConnectionError`, zeroes skewed `MTProtoState.time_offset` + installs `StormMonitor` on the `telethon` logger, prevents watchdog disconnect races during active RPC calls, and guards against duplicate sends while safely retrying idempotent/pre-send transport drops.
- **valhalla803/telegram-bot-skills** (MIT, `vendor/telegram-bot-skills/`):
  Vendored: `LICENSE`, `README.md`, `skills/telegram-telethon/{SKILL.md,references/production-patterns-and-traps.md}`, `skills/telegram-serverless/SKILL.md`.
  Wired: seeded as `_SEED_SKILLS["telethon-resilience"]` in `agent/sylvie_agent.py`.

## Cycle 112 Full-Project Hardening, Telegram HTML/Splitting & SSRF/Agent Security (MIT / Apache-2.0)

- **qaweem321/no-ssrf** (MIT, `vendor/no-ssrf/`):
  Vendored: `LICENSE`, `README.md`, `src/{ip,address,url,index}.ts`.
  Wired: adapted zero-dependency IPv4/IPv6 transition & NAT64/Teredo/6to4/discard/doc SSRF validation and cross-origin redirect auth stripping in `worker/sylvie/netguard.js`.
- **ameforge/md2telehtml** (MIT, `vendor/md2telehtml/`):
  Vendored: `LICENSE`, `README.md`, `package.json`, `index.d.ts`, `src/index.js`.
  Wired: adapted balanced inline-emphasis guard (`isBalanced`) and HTML/code-fence-aware 4096-safe chunking in `worker/sylvie/telegram_html.js` + `worker/index.js`.
- **WyattAu/cf-worker-utils** (MIT OR Apache-2.0, `vendor/cf-worker-utils/`):
  Vendored: `LICENSE-MIT`, `README.md`, `src/{circuit-breaker,cache,security-headers,rate-limiter}.ts`.
  Reference/pattern: lightweight Worker security headers, SWR cache, and breaker hygiene.
- **olanokhin/agent-security-skill** (MIT, `vendor/agent-security-skill/`):
  Vendored: `LICENSE`, `README.md`, `AI_SECURITY.md`, `skills/agent-security/**`.
  Wired: security audit standard (OWASP LLM 2025 + Agentic 2026 + PIPE01–PIPE13) & seeded into VPS agent `_SEED_SKILLS["agent-security"]`.

## Updating the vendor tree

1. Clone upstream at the desired commit.
2. Replace the repo's directory under `vendor/` with the same paths.
3. Run the suite — Tests 61/62 fail until worker mirrors and agent
   seeds match; adapt Sylvie-mapping footers where upstream tool
   names moved.
4. Refresh the "Last audited" line + tree counts at the top of
   this file, and verify every path named below still exists.
