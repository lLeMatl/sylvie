# Third-Party Notices

This project incorporates/adapts material from the following open-source project, under the terms below.

## Cognitive Architecture — fly-brain-inspired core (MIT / BSD-3-Clause references, Cycle 113, 2026-12-31)

- **snedea/flybrain** (MIT License, Copyright (c) 2017 Seth Miller; fork of heyseth/worm-sim) — the leaky integrate-and-fire scheme and default constants (leak 0.95, threshold 1.0, refractory 3 ticks, one-tick synaptic delay, weight clamping) from `js/sim-worker.js` were re-implemented independently in `worker/sylvie/cognitive/neural-core.js`. No file is copied verbatim. The FlyWire-derived connectome data and the 68 MB bundle are NOT vendored or used.
- **jppaquet/flybrain** (MIT License, Copyright (c) 2026 jppaquet) — reference only: synapse-only action / downstream-observation discipline (`flyenv.py`) and the `Stepper` delay/weight semantics (`engine.py`). No code vendored.
- **FlyBrainLab/FlyBrainLab** (BSD-3-Clause, Copyright (c) 2018 FlyBrainLab) — scientific reference only (eLife 2021, doi:10.7554/eLife.62362). No code vendored; the org's NOASSERTION repositories were not used.
- **Dorkenwald et al., 2024** (FlyWire, *Nature* 634:124–138, doi:10.1038/s41586-024-07558-y) — cited as the source of the biological architecture; no dataset is bundled.

## Cycle 112 Full-Project Hardening, Telegram HTML/Splitting & SSRF/Agent Security (2026-12-30)

- **qaweem321/no-ssrf** (MIT License, Copyright (c) 2026 Qaweem Ahmad, `vendor/no-ssrf/`) —
  edge-runtime zero-dependency SSRF IP/URL validator adapted into `worker/sylvie/netguard.js`
  (IPv4-mapped `::ffff:0:0/96`, IPv4-translated `::ffff:0:0:0/96`, deprecated IPv4-compatible `::/96`,
  NAT64 `64:ff9b::/96` & `64:ff9b:1::/48`, 6to4 `2002::/16`, Teredo `2001::/32`, discard `100::/64`,
  documentation `2001:db8::/32` & `3fff::/20`, internal suffixes, and cross-origin redirect header stripping).
- **ameforge/md2telehtml** (MIT License, Copyright (c) 2026 ameforge, `vendor/md2telehtml/`) —
  balanced Telegram HTML conversion and entity/tag-safe chunking patterns adapted into `worker/sylvie/telegram_html.js`
  and wired into `worker/index.js` (`markdownToTelegramHtml`, `deliverFinalResponse`, `sendHtmlSafe`).
- **WyattAu/cf-worker-utils** (MIT OR Apache-2.0, Copyright (c) 2026 WyattAu, `vendor/cf-worker-utils/`) —
  lightweight Cloudflare Workers circuit breaker, SWR cache, and security header patterns.
- **olanokhin/agent-security-skill** (MIT License, Copyright (c) 2026 Oleg Anokhin, `vendor/agent-security-skill/`) —
  OWASP LLM Top 10 (2025), OWASP Agentic Top 10 (2026), and applied RAG/MCP/tool pipeline audit checklist
  (`AI_SECURITY.md`, `skills/agent-security/`) used as the project security-audit baseline and agent seed.

## Cycle 111 Userbot Relay Resilience, Telethon Self-Heal & Skills (2026-12-30)

- **bchewy/telegram-agent-plugin** (MIT License, Copyright (c) 2026 Brian Chew, `vendor/telegram-selfheal/`) —
  patterns for translating spurious Telethon `disconnect()` `asyncio.CancelledError` into retryable connection
  errors (`_task_is_cancelling()` distinction), zeroing skewed `MTProtoState.time_offset` (`StormMonitor`),
  client generation tracking, and mutating-tool `delivery unknown` duplicate-send guards.
- **valhalla803/telegram-bot-skills** (MIT License, Copyright (c) 2026 Ahmed d. Ismail, `vendor/telegram-bot-skills/`) —
  Telethon v1.46+ / MTProto Layer 233 engineering reference & production traps (`SKILL.md` +
  `production-patterns-and-traps.md`) seeded into VPS agent `_SEED_SKILLS["telethon-resilience"]`.
- **Flowseal/tg-ws-proxy** & **Cloudflare `cloudflare:sockets` DO patterns** (MIT / docs reference) —
  WebSocket-to-TCP relay close-code hygiene and unhandled socket/reader promise protection.

## Cycle 110 Pro Telegram ID Inspector & Breach OSINT Upgrade (2026-12-29)

- **MasterGroosha/my-id-bot** (MIT License) — patterns for
  personal inline-query ID cards (`is_personal: true`), `sender_chat`,
  `via_bot`, forum `message_thread_id`, and sticker `file_id` reporting.
- **RoxyBasicNeedBot/Telegram-ID-User-Info-Quick-ID-Bot** (MIT License) —
  structured Telegram `<blockquote>` card layout and dedicated user/bot/group/channel
  picker button organization (`request_users` / `request_chat`).
- **vi2k6/Info-Bot** (MIT License) — compact vs detailed profile card field structure
  (`first_name`, `username`, numeric ID, `tg://user?id=` profile link).

## Cycle 105 Telegram ID & identity lookup references (2026-12-29)

- **EvilNeko/TGID_bot** (MIT License, Copyright (c) 2026 EvilNeko) —
  `worker/sylvie/identity.js` adapts its Bot API 7.0+ `forward_origin`
  (`MessageOrigin`: `user`/`channel`/`chat`/`hidden_user`) + legacy
  forward metadata extraction patterns, `reply_to_message` identity
  formatting, HTML escaping, and plain-text fallback strategy.
- **Telegram Bot API (`KeyboardButtonRequestUsers`, `KeyboardButtonRequestChat`, `users_shared`, `chat_shared`, `getChat`, `getChatAdministrators`)** —
  official Bot API patterns for private-chat native user/group/channel
  picker selection and live admin/public-handle resolution.

## Cycle 80 userbot transport (2026-12-29)

- **LonamiWebs/Telethon** (MIT License) — the VPS agent's optional
  MTProto client (`agent/userbot.py`), installed into the agent venv
  by the deploy workflow. Telethon is used as a library only; no
  Telethon code is vendored into this repository. The session file
  it creates stays on the VPS (0600, workspace `.userbot/`).

## Cycle 78 self-heal design references (2026-12-29)

No code was vendored this cycle. `worker/sylvie/selfheal.js` implements
well-known published patterns from scratch: the MAPE-K autonomic loop
(Kephart & Chess, IBM), Sentry-style issue fingerprinting/grouping, and
gradient-style adaptive timeouts (cf. Netflix concurrency-limits).
Compression uses the runtime-native CompressionStream (gzip).

## Cycle 77 register engine (2026-12-29)

- **KalimIzy/persian-colloquial-skill** (MIT License, Copyright (c)
  2026 Ehsan) — `worker/sylvie/persian.js`: formal→colloquial verb
  and word mappings adapted from its verb tables (upstream forms
  generated with the shekar Conjugator and checked by hand) and
  word pairs, plus its five-level register model (we target level 4,
  «محاوره‌ای ملایم») and mirroring rule. Number-to-words and
  normalization rules follow standard Persian conventions
  (cf. roshan-research/hazm).

## Cycle 80 group-UX design references (2026-12-29)

- **deadronos/pi-durable-phoenix** (issue #23, MIT) and
  **grinev/opencode-telegram-bot** (issue #268) — no code vendored.
  Their battle-tested streaming rules (commit previews at ≥1s
  intervals, skip edits under ~80 new chars, ignore
  "message is not modified", adaptive throttle to avoid
  Telegram 429s) were reimplemented in `worker/index.js`
  (`queueEdit` delta guard, `editWithStop73` not-modified
  tolerance), in this repo's own idiom.
- **Telegram Bot API documentation**, **GramIO UX patterns guide**
  and a public Telegram streaming explainer (tgway.com) — the
  "quiet guest in shared rooms" pattern (silent one-line
  placeholder, no token-drip edits in groups, single clean final
  edit, `reply_to_message_id` threading) was reimplemented; these
  are documentation references, not code.
- Bot API 9.3/10.x `sendMessageDraft` native streaming: wired
  (Cycle 86, 2026-12-29) behind the non-secret flag
  `SYLVIE_DRAFT_PREVIEW` (default off, private chats only, hard
  fallback to the edit path on any error). Reviewed against the
  Bot API timeline (9.3 drafts introduced, 9.5 opened to all bots,
  10.0 empty-text drafts, 10.1 rich-message drafts). A live
  round trip could not be performed from this workspace, so the
  flag ships disabled until the owner verifies one real chat.

## Cycle 38 multi-repo additions (2026-12-28)

Audited upstream projects whose needed subsets are vendored
verbatim under `vendor/` (per-repo provenance, wiring map, and
deliberate exclusions in `vendor/README.md`):

- **sipeed/picoclaw** (MIT) — `workspace/skills/agent-browser`.
- **qwibitai/nanoclaw** (MIT) — `container/skills/frontend-engineer`.
- **NousResearch/hermes-agent** (MIT, Nous Research) —
  `skills/software-development/{systematic-debugging,
  requesting-code-review,simplify-code,test-driven-development,
  dogfood/**}`, `skills/research/{grounded-citations/**,
  competitor-news-monitor}`, `skills/web/blocked-page-recovery/**`,
  `skills/productivity/document-to-action-items`,
  `skills/note-taking/obsidian`.
- **openclaw/openclaw** (MIT, OpenClaw Foundation) —
  `skills/{healthcheck,spike,diagram-maker,blogwatcher,nano-pdf}`.
- **agent0ai/agent-zero** (MIT, Agent Zero s.r.o) — researcher and
  developer agent prompt fragments.
- **block/goose** (Apache-2.0) — `workflow_recipes/release_risk_check`
  and subrecipe examples; recipe schema adapted in
  `worker/recipes.js`.
- **crewAIInc/crewai** (MIT) — canonical crew config templates
  (`agents.yaml`/`tasks.yaml`).
- **FoundationAgents/MetaGPT** (MIT) — `metagpt/prompts/generate_skill.md`.
- **zeroclaw-labs/zeroclaw** (MIT OR Apache-2.0; MIT text vendored) —
  workspace personality templates.
- **nullclaw/nullclaw**, **langchain-ai/langgraph**,
  **microsoft/autogen** (code MIT) — LICENSE files vendored only;
  their mechanisms (SKILL.toml manifests, checkpointed plans,
  group-chat sequencing) are reimplemented in Sylvie's own code.
- **khoj-ai/khoj** (AGPL-3.0) — nothing vendored; the scheduled-
  query automation idea is reimplemented as cron `prompt`
  payloads in Sylvie's own words/code.
- **All-Hands-AI/OpenHands** (MIT) — `skills/pr-design-doc/**`
  vendored (Cycle 39); the rest of this repo is a TS frontend app
  whose remaining skills target its own contributor workflow.

Each vendored skill body carries a one-line "Sylvie mapping"
footer adapting upstream tool names to Sylvie commands, exactly
like the nanobot set below.

## HKUDS/nanobot

- Source: https://github.com/HKUDS/nanobot
- License: MIT License
- Copyright (c) 2025-present Xubin Ren and the nanobot contributors

In Cycle 37 the needed upstream subset (commit `4055d92`: the
`nanobot/skills/` tree, `nanobot/cron/types.py` +
`cron/service.py`, and `nanobot/agent/tools/base.py`, plus
LICENSE/notices — see `vendor/README.md` there) was also vendored
verbatim under `vendor/nanobot/`; a pipeline parity test locks the
vendored skills to the live mirrors below. The runtime adaptations:

What was adapted into Sylvie (Cycle 31, v1.26.0), rewritten for the
stdlib-only VPS agent (`agent/sylvie_agent.py`) and the Cloudflare
Worker surface (`worker/index.js`, `worker/skills.js`):

- The `SKILL.md` workspace-skill convention with YAML frontmatter
  (`name`, `description`, `metadata`) from `nanobot/agent/skills.py`,
  adapted with a small stdlib frontmatter parser (no PyYAML) and
  mapped to Sylvie's `/vpsskills` command and seed skills.
- The cron schedule model (`at` / `every` / `cron`-expression kinds)
  from `nanobot/cron/types.py`, adapted with a small stdlib 5-field
  cron evaluator and a `daily` shorthand, exposed via `/vpscron`.
- The tool-kind dispatch/registry shape from `nanobot/agent/tools/base.py`,
  adapted as the agent's `JOB_HANDLERS` registry.
- All nine builtin skill packages from `nanobot/skills/` (clawhub,
  github, image-generation, memory, nanobot-document, skill-creator
  incl. its `scripts/`, summarize, tmux incl. its `scripts/`,
  weather), copied verbatim plus a one-line Sylvie-mapping footer
  each, as agent seeds (`NANO_SEED_SKILLS`/`NANO_SEED_FILES` in
  `agent/sylvie_agent.py`) and mirrored in `worker/nano-skills.js`.
- The explicit `$skill` invocation mechanic (`get_explicitly_invoked_skills`
  + `load_skills_for_context`) from `nanobot/agent/skills.py`,
  adapted in `worker/nano-skills.js` and wired into the chat system
  prompt in `worker/index.js`.
- (Cycle 31 items above remain: SKILL.md convention, cron schedule
  model, `JOB_HANDLERS` registry.)
- CronJob parity fields and lifecycle from `nanobot/cron/types.py`
  (name, enabled, state/run-history semantics) and skill
  availability/requirements semantics from
  `nanobot/agent/skills.py` (`get_skill_availability`,
  disabled-skill exclusion), adapted in Cycle 36.
- The file-memory layout described by the vendored `memory` skill
  (MEMORY.md / SOUL.md / USER.md / wiki / history.jsonl), seeded as
  empty skeletons in the agent workspace.
- The `nanobot-document` skill's `references/` are seeded as a URL
  index to the upstream docs (the upstream doc files themselves,
  ~238KB, are not vendored).
- Deliberately NOT vendored (Sylvie has its own equivalents):
  nanobot's agent loop, channels, providers, web UI/TUI/desktop,
  and the CLI-app skill-alias machinery.

Sylvie does not include nanobot's agent loop, channels, web UI, or
third-party Python dependencies. Tool names, commands, and guard rails
(Sylvie's term allowlist, workspace path guards, owner gate) are
Sylvie's own.

### MIT License

```
MIT License

Copyright (c) 2025-present Xubin Ren and the nanobot contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Design references — Cycle 67 «سیاست پدر» (2026-12-28)

- Source: https://github.com/grammyjs/chat-members (grammY chat-members plugin) and https://github.com/aiogram/aiogram (aiogram framework) plus the Telegram Bot API documentation
- License: MIT (both projects)

No code was vendored. The owner-presence mechanism — a membership
ledger updated in real time by `chat_member` webhook updates,
short-TTL caching, and a getChatMember → getChatAdministrators
probe fallback with status semantics (`creator|administrator|member`,
restricted users via `is_member`) — was reimplemented from the
documented behavior of the two frameworks and the Bot API in
`worker/sylvie/access.js` and `worker/index.js`, in this repo's own
idiom (plain fetch against the Bot API, no dependencies). The
"member not found ⇒ absent / PARTICIPANT_ID_INVALID ⇒ ambiguous"
split follows the December 2026 Smolevich/alta-bankruptcy incident
report (public PR #313). Access-policy decisions themselves are
Sylvie's own.

## Self-Hosted Voice & Speech Stack (Optional Runtime Tools on VPS)

No third-party speech binaries or model weights are vendored into this repository. `agent/voice_engine.py` and `.github/workflows/deploy-agent.yml` optionally invoke external open-source tools on the operator's VPS via subprocesses:

- **OHF-Voice/piper1-gpl** (GPL-3.0) — optional neural TTS CLI/runtime invoked via subprocess for self-hosted voice synthesis.
- **ggml-org/whisper.cpp** (MIT) — optional local `whisper-cli` / `pywhispercpp` runtime invoked via subprocess for self-hosted STT transcription.
- **FFmpeg** (LGPL-2.1+ / GPL) — optional system media utility invoked via subprocess for 16 kHz mono WAV decoding and OGG/Opus voice-bubble encoding.
- **Model weights downloaded on the VPS at operator option:** `MahtaFetrat/Mana-Persian-Piper` (MIT / Mana-TTS CC0), `rhasspy/piper-voices` & `gyroing/Persian-Piper-Model-gyro` (MIT / upstream model licenses), `ggerganov/whisper.cpp` GGML models (MIT), and `ferkapola/whisper-large-v3-turbo-persian-v6-ggml`.

## Free-LLM (MIT)

- Source: https://github.com/nejib1/Free-LLM
- License: MIT (`Copyright (c) 2026 Free-LLM`, verbatim copy in `vendor/free-llm/LICENSE`)
- Files vendored / adapted:
  - `vendor/free-llm/skills/free-llm-apis/SKILL.md` (free-tier LLM provider catalog, seeded into VPS skills via `agent/sylvie_agent.py`)
  - `createThinkStripper` and `stripThinkingTokens` in `worker/sylvie/router.js`, adapted from `router/src/filters.js` (`thinkStripper`) to strip `<think>`/`<thinking>` reasoning blocks from free reasoning models in streaming and buffered replies.

## product-engineer-skills (MIT)

- Source: https://github.com/Trystan-SA/product-engineer-skills
- License: MIT (`Copyright (c) 2026 Trystan Sarrade`, verbatim copy in `vendor/product-engineer-skills/LICENSE`)
- Files vendored:
  - `vendor/product-engineer-skills/skills/happy-path-audit/SKILL.md`
  - `vendor/product-engineer-skills/skills/ux-review/SKILL.md`
  - `vendor/product-engineer-skills/skills/unhappy-paths/SKILL.md`

## Telegram-ID-User-Info-Quick-ID-Bot (MIT, design reference)

- Source: https://github.com/RoxyBasicNeedBot/Telegram-ID-User-Info-Quick-ID-Bot
- License: MIT
- Design pattern referenced (no upstream Python code vendored): Telegram HTML `<blockquote>` card formatting and native peer-picker keyboard workflow reimplemented in `worker/sylvie/identity.js`.

## Multi-Source ID Exposure & OSINT References (MIT / Apache-2.0 / Unlicense)

- **smixs/osint-skill** (MIT License, verbatim copy in `vendor/osint-skill/LICENSE`)
  - Files vendored: `vendor/osint-skill/SKILL.md`, `vendor/osint-skill/references/platforms.md`, `vendor/osint-skill/references/tools.md`; exposure investigation skill seeded for VPS via `agent/sylvie_agent.py`.
- **Ho3einX/osint-telegram** (MIT License, verbatim copy in `vendor/osint-telegram/LICENSE`)
  - Files vendored: `vendor/osint-telegram/research.md`, `vendor/osint-telegram/teleint/intelligence/{evidence.py,confidence.py}` — evidence-classification tiering (`Confirmed`/`Observed`/`Probable`/`Unverified`/`Unavailable`), surface-web Telegram query templates, and cross-platform anti-merge guardrails reimplemented in `worker/sylvie/id_exposure.js`.
- **RanaKhan77/Exposure-Check-OSINT** (Apache-2.0 License, design & source-lane reference) — keyless breach/infostealer parsing semantics (Hudson Rock Cavalier, XposedOrNot, ProxyNova COMB exact-match filtering, LeakLens MCP `degraded` honesty rule, GitHub commit-email `422` semantics, Keybase `state=1` verified proofs, Bluesky, Hacker News) reimplemented in JS for Cloudflare Workers in `worker/sylvie/id_exposure.js`.
- **BillyBobMcgee/footprint-osint** (MIT License, scoring/remediation design reference) — deterministic additive `0–100` risk scoring and data-class prioritized remediation rules adapted in `worker/sylvie/id_exposure.js`.
- **haltman-io/search-leaks** (Unlicense, design reference) — statistics-only infostealer querying without retaining raw leaked payloads.

## Responsive Telegram Keyboard & UI Stack (MIT, Cycle 109, 2026-12-30)

- **hlibsuslov/telegram-bot-ui** (MIT License, verbatim copy in `vendor/telegram-bot-ui/LICENSE`) — Bot API 10.5 keyboard validator (`vendor/telegram-bot-ui/skills/telegram-bot-ui/scripts/validate_keyboard.py`), copy auditor (`audit_copy.py`), and RTL/mobile button layout guidelines (`references/`).
- **EdJoPaTo/grammy-inline-menu** (MIT License, verbatim copy in `vendor/grammy-inline-menu/LICENSE.txt`) — responsive column packing & pagination architecture (`source/buttons/align.ts`) adapted for JS Workers in `worker/sylvie/keyboard.js`.
- **sindresorhus/string-width** (MIT License, verbatim copy in `vendor/string-width/license`) — `Intl.Segmenter` grapheme and ZWJ emoji width clustering pattern (`index.js`) adapted with proportional Persian/Latin glyph weights in `worker/sylvie/keyboard.js`.
- **adambisek/string-pixel-width** (MIT License, design reference) — proportional per-glyph width calibration logic adapted for mobile Telegram fonts.
- **gramiojs/keyboards** (MIT License, verbatim copy in `vendor/gramio-keyboards/LICENSE`) — framework-agnostic `InlineKeyboard` button structure reference (`src/inline-keyboard.ts`).

## Ultra-Pro Breach & OSINT Stack (MIT / Apache-2.0, Cycle 110, 2026-12-30)

- **alpkeskin/mosint** (MIT License, verbatim copy in `vendor/osint-mosint/LICENSE`) — evidence-graph corroboration, multi-hop username pivoting, `passwordPattern` shape masking without value retention, Gravatar SHA-256 v3, verified OpenPGP VKS + Proton PKS parsing, and hashed TTL caching (`worker/sylvie/id_exposure_intel.js`, `worker/sylvie/id_exposure.js`).
- **kaifcodec/user-scanner** (MIT License, verbatim copy in `vendor/user-scanner/LICENSE`) — cross-scan pivot extraction, anchor-based confidence scoring (`Confirmed`/`Likely`/`Candidate`/`Conflicting`), LeakCheck numeric/hex guard & pacing, and VPS deep-scan engine (`agent/sylvie_agent.py`).
- **RanaKhan77/Exposure-Check-OSINT** (Apache-2.0 License, verbatim copy in `vendor/exposure-check-osint/LICENSE`) — keyless k-anonymity HIBP Pwned Passwords range check, GitHub commit-email `422` semantics, dual `crt.sh`+`certspotter` CT discovery, Apache-2.0 `config/site-probe-registry.php`, and the 43-site MIT Maigret subset in `storage/app/maigret/sites.json` (WhatsMyName CC BY-SA entries omitted for strict MIT/Apache-2.0 license purity).
- **KatrielMoses/MailAccess** (MIT License, verbatim copy in `vendor/mailaccess-osint/LICENSE`) — canonical breach deduplication (`breach_aliases.json`), infostealer-floor & hash-strength risk model, Paste (`psbdmp.ws`), npm/PyPI package author lookups, and CT subject email extraction.
- **XposedOrNot/XposedOrNot-API** (MIT License, verbatim copy in `vendor/xposedornot-api/LICENSE`) — schema parity for `ExposedBreaches`, `ExposedPastes`/`PastesSummary`, `BreachMetrics`, and `/v1/breaches` catalog enrichment.

