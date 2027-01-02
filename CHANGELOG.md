# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Combo mux multiplexing on safe transports (Cycle 175)
- Worker 1.121.0: the combo builder enables mux.cool (concurrency 8) on ws (incl. VLESS-Encryption PQ nodes), plain tcp-TLS and shadowsocks outbounds — one handshake carries many streams — and deliberately not on xhttp (conflicts with XMUX) or vision flows (XTLS splicing needs an unmultiplexed stream). Note: stock sing-box lacks both VLESS Encryption and XHTTP (fork-only), so share links remain the V2Box deliverable; the mux benefit applies to the Xray `config.json` path.

### Combo builder hardening from Iran-filtering research (Cycle 174)
- Worker 1.120.0: per-node XHTTP `xPaddingBytes` subranges derived deterministically from the node seed inside the server-valid [100,1000] window (no uniform padding signature, no HTTP-400 risk from out-of-window padding); explicit XMUX (maxConcurrency 8-16, connection reuse 300-600s) so no single H2 connection lives for hours under DPI; `tcpNoDelay` + 25s keepalive-idle sockopt on stream transports; SOCKS inbound sniffing (http/tls) for correct domain routing — known to matter because current Iranian DPI reassembles fragments to extract SNI and kills long/asymmetric flows after the handshake. `/setsub` is now append-based and multi-part (subscription URL + direct links such as the owner's own server are fetched/parsed together, links deduped).

### Combined multi-path config from the owner's subscription (Cycle 173)
- Worker 1.119.0: `/setsub` stores the owner's subscription material (URL or raw config text) once, only in the fused store (sealed when SYLVIE_DATA_KEY is set) — never echoed, never committed to git. «کانفیگ ترکیبی» / `/combocfg` then fetches/parses it and delivers one Xray `config.json` with every node behind a `leastPing` balancer (observatory probing) plus local SOCKS 10808/HTTP 10809 inbounds, so whichever path survives current filtering is picked automatically. Delivered file uses generic tags (`n01`…) only — no remarks, names, chat ids or subscription URL.

### R2VPN in the ready-config pack (Cycle 172)
- Worker 1.118.0: the `/readyconfig` pack gains an R2VPN section (direct APK + downloads page; the app scans/selects nodes itself, no manual config). The R2VPN GitHub repo is release-only — it publishes no config/subscription source — so Sylvie links the official downloads instead of embedding third-party nodes.

### Instant ready-config pack (Cycle 171)
- Worker 1.117.0: `/readyconfig` («کانفیگ آماده») returns a curated ready-config pack (Slipnet/VayDNS/SNI-relay entries) straight from the Worker — no VPS/agent round-trip, so it works while the VPS is unreachable. Owner-gated like `/makecfg`; the reply carries links and generic labels only (no chat/user identifiers).

### Deploy diagnostics + patient smoke-check (Cycle 133)
- deploy-agent probe: when no route is found, a diagnostics bundle (direct `curl -sv` tail, `ss -tln` listeners, `getent`, nameservers, DoH/github reachability codes, default route) is emitted as a `VPS-egress-diagnostics` annotation so the failure layer (DNS/TCP/TLS/HTTP/filtering) is readable from the run API without log access. Listener discovery now also matches `0.0.0.0`/`*` binds.
- Smoke-check: polls the post-restart journal for up to ~180s (early-exit on `poll ok`/`poll recovered`, fail-fast on repeated HTTPError evidence) instead of a fixed 30s — the Cycle-132 startup bridge scan legitimately delays the first poll — and surfaces filtered journal lines as an `Agent-journal-since-restart` annotation on failure.
- Agent 1.55.0: startup bridge budget trimmed (direct probe 4s, initial scan ≤25s, per-probe 3.5s, rediscovery scan ≤40s); the poll loop keeps rediscovering regardless.

### Bridge transport resilience: self-healing Worker route (Cycle 132)
- Agent (`agent/sylvie_agent.py` 1.54.0): the poll/result bridge no longer depends on one static egress route. `_OPENER` is now managed — startup probes the configured route (/health/live pass marker), else scans candidates (env `SYLVIE_AGENT_PROXY`, localhost listeners from `ss -tln` and common bypass ports each as HTTP and SOCKS5, DoH-pinned direct IPs) and caches the first working route; `http_json` retries once through a rediscovered route on transport failure while HTTP errors never rotate. SOCKS5/pinned transports are hand-rolled (stdlib only, TLS SNI/cert still bound to the request host). Trigger: on 2027-01-01 the VPS egress to *.workers.dev died between the 04:19 UTC deploy (healthy) and 14:38 UTC — agent files still installed over SSH but heartbeat verification failed twice.
- deploy-agent probe now discovers the VPS's actual listening ports, tries HTTP + SOCKS5 per port plus DoH-pinned IPs, and prints layer diagnostics; the voice step only consumes http(s) proxies; a pinned winner lands in `SYLVIE_WORKER_IP`.
- Tests: `agent/test_agent.py` Cycle-132 block (candidates/dedupe/order, rediscovery switch, http_json retry vs no-rotate, unmanaged no-scan, pinned-IP and SOCKS5 tunnels against local stubs).

### Cognition: turn tiering and visible deep progress (Cycle 129)
- `worker/sylvie/cognitive/tier.js` `classifyTurn`: skip (commands, greetings, one-word acks), fast (ordinary), deep (long, analytical, decision, correction, or explicit). Pure function, `test/test_cognitive_tier.mjs` (in `npm test`, negative check done).
- Deep turns show an extra progress stage ("تحلیل عمیق") on the staged think-card, so the user sees the bot working on an important question. The answer path is unchanged.
- Fly network ON in shadow mode (`SYLVIE_FLY = "1"`, needs cognition), with a daily budget `SYLVIE_FLY_DAILY_CAP` (default 20 fly encodes per UTC day; `worker/sylvie/cognitive/fly.js`). Budget added after the KV daily put quota was exhausted on 2026-12-31 and froze the agent heartbeat. For deep turns with a feedback button, the VPS encodes the text as a spike fingerprint (`agent/fly_brain.py` `encode`: hashed token stimulus, LIF simulation on the real connectome, spikes hashed into 512 buckets). The Worker stores the fingerprint per turn. On 👍/👎 it sends a `learn` job (reward-modulated linear readout, replay verification, automatic rollback). State lives in KV and is passed with each job, so it survives VPS restarts. Predictions are compared with positive feedback (`sylvie:fly:eval:*`). They never change the reply.
- Measured limit (real connectome, `agent/fly_brain.py`): text stimuli of 8 to 40 neurons, and population drives of 2,000 to 17,000 neurons, do not propagate beyond the stimulated set. The fingerprint therefore reflects which neurons each text activates, not a network computation. It is a sparse projection, not a language understanding. Whether it improves answers is not established. Shadow evaluation decides that.
- Tests: `agent/test_fly_brain.py` (43 tests, including the real connectome), `test/test_cognitive_fly.mjs` (flag gating, job shape, evaluation rule, negative check done).

### Fix: Sylvie answered her own messages in groups (Cycle 129)
- Bot replies and the userbot account's own messages reach the userbot event stream as non-outgoing group events. The outgoing-only guard let them through, so Sylvie treated her own answers as new questions and answered again (repeated replies, the same topic answered several times).
- Fix: `worker/sylvie/userbot_guard.js` `isUserbotSelfSpeech` drops events from the bot id or the userbot account id in non-private chats, before any answer path. Private self-chat is unchanged.
- `test/test_userbot_self_speech.mjs` (in `npm test`). Negative check: removing the guard call fails the wiring assertion.

### Security: deploy refuses an unsigned webhook (Cycle 129)
- UX (role-play review, `docs/review-roleplay-cycle129.md`): the `/start` status block now explains the 🔘 selected-marker (`test/test_start_legend.mjs`).
- `deploy.yml` now stops before `wrangler` when `TELEGRAM_WEBHOOK_SECRET` is empty. Previously a production
  deploy without the secret accepted any POST, and a forged update with the owner's `from.id` passed the owner gate.
  The Worker's zero-config default is unchanged for local dev and tests. The secret value is never printed.
- Line-level review of the trust boundaries (agent auth, MTProto relay target checks, owner gate default-deny,
  `/term` sandbox) recorded in `docs/security-scan.md`. The full line-by-line review of `worker/index.js` is not complete.

### One test gate everywhere: CI + deploy run the full npm test chain (Cycle 128, steps 0–26)
- **The three hand-listed suite lists had drifted apart:** `npm test`
  runs 26 suites, `test.yml` ran 12, and the deploy gate ran 9 — so
  the Cycle 125–127 suites (plain-Persian commands, pagination,
  caption limits, object-injection hardening, bot-self ID, …) were
  green locally but never gated CI or production deploys. Both
  workflows now invoke the single `npm --prefix worker test` chain
  (timeout raised to 20m), and a pipeline source-lock (Test 52b)
  pins that invocation and bans hand-listed subsets.
- **Syntax-check loop covers the whole tree:** the old
  `worker/sylvie/*.js` glob missed `worker/sylvie/cognitive/*.js`;
  both workflows now `find` every JS file (32) outside node_modules.

### Media-caption limits + native bot-menu headroom (Cycle 127, steps 0–26)
- **Long `/draw` prompts and QR payloads no longer lose the media:**
  captions were built from untruncated user text, but Telegram caps
  captions at 1024 chars after entities parsing — every send failed
  and the user got an error link instead of the photo. `clampCaption127`
  now clamps at the choke points (`sendPhoto`, `sendTelegramFileBytes`,
  the TTS-audio fallback and the draw caption) with HTML-balanced
  truncation; the QR text fallback still delivers the full payload.
- **Native command-menu headroom is visible:** the menu sits at
  94/100 commands with no surface showing it. `/doctor` now reports
  `دستورهای منوی بومی تلگرام: N/100` and warns at the cap, and CI pins
  every command name (`^[a-z0-9_]{1,32}$`) and description (≤256) for
  both languages — Telegram rejects the whole registration payload
  for a single invalid entry, which deploy only echoed as a warning.
- **Docs drift fixed:** `docs/cognitive-architecture.md` still said
  `SYLVIE_COGNITION` defaults to `"0"`; it is `"1"` in
  `worker/wrangler.toml` since the owner's Cycle-125 decision.
### Fruit-fly connectome on the VPS agent (real FlyWire data)
- New `agent/fly_brain.py` (stdlib only): parser for the FlyWire connectome (139,255 neurons, 2,698,236
  synapses), a sparse LIF simulator with upstream parameters (leak 0.95, threshold 1.0, refractory 3,
  weights normalised by max |w| times 0.15), and a reward-modulated readout with replay check and rollback.
- New agent job kind `fly` (`stimulate`, `feedback`, `reset`, `status`), registered in `JOB_HANDLERS`.
  It runs when a `fly` job reaches the agent queue. No Worker code enqueues one yet. `FLY_CONNECTOME_PATH` overrides the bundled file; an empty value disables it.
- Connectome data in `agent/fly_data/` (byte-identical to `snedea/flybrain`, blob `5559a1ea`), with
  attribution and license notes (FlyWire CC BY-NC 4.0, non-commercial use only).
- Bug fixes against the upstream port: refractory neurons are now decayed; the sustained stimulus is applied on every tick.
- Tests: `agent/test_fly_brain.py` (28 tests, including regression tests and real-data propagation). Run in CI.
- Limits (not done): the Worker's per-turn cognitive path still uses the JavaScript neural core; the fly network is not called from chat yet.
  Readout state lives in process memory and is lost on restart.

### Professionalisation: paginated menus, visible /term allowlist, object-injection triage (Cycle 126, steps 0–26)
- **`/help` and the tools menu are paginated:** both texts sat ~100 chars
  under Telegram's 4096 hard limit (3998/3960), so any catalog growth
  would break them silently. They now render 3 pages per view
  (≤1490 chars/page) with «◀ قبلی / بعدی ▶» pager buttons, Persian-digit
  page counters and «(ادامه)» continuation headers; callbacks edit in
  place and clamp. Owner/guest filtering is unchanged per page.
- **The agent's `/term` allowlist status is visible:** the heartbeat
  carries `{on, count}` only (never the command prefixes); the Worker
  normalizer drops anything else, so a hostile agent payload cannot
  smuggle command strings into KV. `/doctor` shows the status and warns
  by name (`SYLVIE_AGENT_TERM_ALLOWLIST`) when the agent is unrestricted.
- **`detect-object-injection` triage closed:** a real
  eslint-plugin-security scan (414 findings, 21 files) — all 98 write
  sites reviewed. The four user-keyed copy loops now skip `__proto__`
  keys, and the plan-shorthand kind lookup reads own keys only.

### Cognitive layer enabled for all users (Cycle 125)
- `SYLVIE_COGNITION` in `worker/wrangler.toml` changed from `"0"` to `"1"` (owner decision). The cognitive layer now
  recalls similar past experiences per turn (advisory text), records feedback, and runs the reward-modulated readout
  update with replay verification and automatic rollback (`worker/sylvie/cognitive/learning.js`).
- Verified before the change: `test_cognitive`, `test_cognitive_handler`, `test_cognitive_e2e` pass.
- **Not done:** the FlyWire connectome (snedea/flybrain data, CC BY-NC 4.0) is NOT wired into the Worker. The
  compressed connectome is too large to bundle in the Worker, and it needs a separate VPS-side design. The learning
  above runs on the existing LIF core, not on the fly connectome.
### Plain-Persian commands without slash (Cycle 125, steps 0–26)
- **Persian phrases reach the handlers:** colloquial asks that used to miss
  every command and fall through to the LLM — which then invented memory
  contents, VPS status, bot version and member counts — now rewrite to the
  same deterministic handlers as their slash forms: `/help`, `/skills`,
  `/memory`, `/knowledge`, `/cogstats`, `/doctor` (version/health),
  `/status` (active model), `/info` (member count, «مال کیه»), `/learn`
  (inline body only; bare «یاد بگیر» stays learn-by-reply), `/prompt`,
  `/sql`, `/table`, `/sentiment`, `/diff`, `/password`, `/time`, `/quote`,
  `/selfheal`, `/term`, owner self-rules/proposals, recipes by Persian
  name, and the VPS family (`/vpsstatus`, `/vpstools`, `/vpsls` before the
  generic runner, `/vpsplan`, `/vpsfeeds`, `/vpspdf`, `/vpswrite` with
  path+content, `/vpsresult` with a real job id, interactive
  `/vpsbrowser`, `/redevalpack`). Web search accepts «تو وب جستجو کن X»,
  «X رو سرچ کن» and «آخرین اخبار رو بگو». Userbot-private natural commands
  dispatch like slash forms (was /id-family only).
- **Cross-word fabrication in the matcher fixed:** space-stripped substring
  matching invented the needle «کرون» across «مالک رو نشون» and routed
  «قوانین مالک رو نشون بده» to the scheduler. Compact matches now require a
  token-boundary touch. Scheduler list asks return a clean list instead of
  leftover words as a bogus schedule.
- **Same-family holes closed:** «آیدی عددی تو چنده؟» now means the bot
  (عددی may intervene); bare `/learn` no longer aliases to self-heal (its
  usage reply was dead code); bot version is grounded in the AI prompt and
  the doctrine generalized (local numbers only from block/tool results);
  guest `/forget*` rewrites are pre-refused like their slash forms.
- Tests: `test/test_persian_commands.mjs` (mutation-verified), registered in
  `worker/package.json`. Full chain green; see
  `docs/review-roleplay-cycle125.md`.

### Bot-self ID grounding + fly-brain facts (Cycle 124, steps 0–26)
- **Fabricated bot ID fixed:** asked for its own numeric ID in chat, Sylvie
  invented a number because nothing grounded the bot's identity and no
  `getMe` call existed in the Worker. Now `resolveBotSelfIdentity`
  (`worker/sylvie/identity.js`) resolves the bot record via Bot API `getMe`
  (per-isolate cache, honest `null` on failure), `/id bot` and natural
  «آیدی سیلوی/ربات/خودت» asks render a dedicated labelled card, bare `/id`
  gains the bot section, and the AI grounding block carries the real bot id.
  When `getMe` is unavailable the reply contains no invented number.
  Natural-intent routing (incl. the vocative «سیلوی آیدی عددیش رو اسکن کن»
  form) is deterministic and never reaches the LLM. `/help` documents
  `/id bot`. Test: `test/test_bot_self_id.mjs` (mutation-verified).
- **Fly-brain answers grounded:** turns about the fly brain/connectome now
  receive verified FlyWire figures (139,255 neurons, ~54.5M synapses,
  Nature 2024; hemibrain is a partial volume, not scalable to a whole
  brain) plus this repo's own LIF cognitive core
  (`worker/sylvie/cognitive/neural-core.js`), instead of generic
  neuromorphic boilerplate with invented numbers. Loihi/SpiNNaker are
  stated as not connected.
- Docs: `docs/review-roleplay-cycle124.md` (research, UI/UX role-play
  reviews, self-doubt audits, security notes for this surface).

### UI review and self-check (Cycle 123, steps 14–20)
- **Button labels** (`worker/sylvie/keyboard.js`): in the 11-row menu, truncation cut words in half ("بررسی اخلاقی پا…"
  for "پاسخ‌ها"). The cut now backs up to the last space when that keeps at least half the budget. Test:
  `test/test_button_label_wordcut.mjs` (fails on the pre-fix code with `پا…`).
- **Telegram limit citation**: the Bot API `sendMessage` text limit is "1-4096 characters after entities parsing" (checked
  against the live docs, Cycle 123). Telegram requires `<`, `>`, `&` to be escaped in HTML text.
- **Self-check correction**: the earlier negative run for `test_telegram_visible_length` used a copy that already had the
  fix, so it proved nothing. Re-run against the real pre-fix tree (`1d81d03`) with a raw-length shim: fails on the
  behavioral assertion.

### Security + correctness follow-up (Cycle 122, step 16 audit)
- **Prototype-key lookups** (`worker/guard-skills.js`, `worker/nano-skills.js`, `worker/sylvie/persian.js`):
  user-written `$constructor` injected `function Object() { [native code] }` into the system prompt, and
  Persian normalization/TTS turned the word `constructor` into the same string. Catalogs and word tables are now
  null-prototype objects. Term counts (`fastpath.js`, `knowledge.js`) read own properties only.
- **Quadratic HTML tag regexes** (`telegram_html.js`, `id_exposure.js`): `[^>]*` → `[^<>]*`. Measured on the
  pre-fix code: `splitTelegramHtml` on 16 KB of unclosed `<` took 47 ms and 65 KB took 179 ms (quadratic). After the
  fix both take about 1 ms. Output identical on sample markdown (differential check). Telegram requires `<` and `>`
  inside attribute values to be escaped, so `[^<>]*` matches only valid input.
- **Telegram length**: the 4096 limit applies after entity parsing; splitting now uses visible length
  (`telegramVisibleLength`), not raw HTML length.
- Agent feed parser: B314 documented as mitigated (DOCTYPE/ENTITY refused before parse; body size-capped).
- New tests (in `npm test`): `test_term_counts_proto`, `test_telegram_visible_length`, `test_skill_catalog_proto`,
  `test_persian_proto`, `test_html_tag_linear`. Each fails on the original code.

### Role-play review fixes: guest-visible surfaces and a throttle defect (Cycle 121, steps 20–24)
- **Guest `/help` and tools menu** listed owner-only commands (`/vpswrite`, `/vpsupdate`, `/term`, `/clear`, ...). Now
  filtered per view (`buildHelpText({ownerView})`, `buildToolsMenuText({ownerView})`), with separate caches. The owner
  view is unchanged. Guest `/help` now fits one message with its keyboard (was two messages, keyboard on the second).
  Tests: `test/test_help_owner_view.mjs` (mutation fails it) and `test_access_policy` 13e2.
- **Dead forget buttons:** typed `/forget`, `/forgetknowledge` now get the owner-only refusal up front (both webhook and
  userbot gates, anchored regex), instead of a confirmation whose button always refused. The owner still confirms.
  The policy itself is unchanged and the open question is in `docs/security-scan.md`. Test: `test_access_policy` 13e3
  (mutation of the webhook gate fails it).
- **`/vpsstatus` for guests** no longer shows the agent build; guests see liveness only. Smoke test asserts it.
- **Userbot health flip throttled (real defect):** heartbeat writes are throttled to 120 s, and a stage or update-loop
  liveness change was not on the bypass list. Across isolates, a dead update loop could stay hidden for up to two minutes.
  Health flips now bypass the throttle. Test: `test/test_agent_route_auth.mjs` (mutation fails it).
  Honest note: this is also the likely reason the handler smoke test became order- and time-dependent after the drain
  change. The root cause of the old intermittent CI failure is still a hypothesis, not confirmed.
- Docs: `docs/review-roleplay-cycle121.md` (the two role-play reviews, complaints as said, fixes, and open items).
  Research: Telegram's 1–4096 limit is on the text after entity parsing; the Worker splits on raw HTML length. Open.

### Security audit round 2: callbacks, `/term` allowlist, ReDoS triage (Cycle 121)
- **Callback role gate (investigated, policy kept):** `know_forget_yes` / `mem_forget_yes` are refused for non-owners
  by the explicit policy in `test_access_policy` 13f. A probe showed the typed `/forget` and `/forgetknowledge` open
  the confirmation for a guest in a group, and only the confirm button refuses. That is inconsistent, but the fix
  depends on a product decision (guest self-service deletion vs owner-only opener), so the policy is unchanged. Open
  decision recorded in `docs/security-scan.md`. `selfrules_clear_yes` and `userdata_reset_yes` (global, owner-only) were
  added to the pre-check list; the handlers gate too.
- **Per-route auth verified** for `/agent/status`, `/agent/blob/`, `/agent/diag/reset`, `/telegram/userbot-events`,
  `/agent/poll`, `/agent/result`: 401 without or with a wrong token, 503 when unconfigured, 200 with the right token
  (positive control). New `test/test_agent_route_auth.mjs`, wired into `npm test`.
- **Bug fixed (`/term` allowlist bypass):** the allowlist is a prefix check but the command runs with `shell=True`, so
  `ls -d . ; echo X` passed an `ls` allowlist (verified). With an allowlist set, shell control characters are now refused
  (`; & | < > ` $ ( ) { }`, newline, CR, backslash). Seven bypass cases tested, and the mutation fails all seven.
  **Decision for the owner:** with an EMPTY allowlist, `/term` is still the owner's full shell, as documented. Changing
  that default would break the existing owner workflow, so it is left as an explicit operator choice. Set the allowlist.
- **Feed parser (Bandit B314):** the Cycle 118 DOCTYPE/ENTITY guard is covered by its own test (fails when removed).
  Honest note: a nested billion-laughs payload is also refused by expat 2.5 on its own, so that test checks behavior only.
- **ReDoS triage (eslint-plugin-security, 41 unsafe-regex hits):** one real quadratic case, `NOISE_YEAR_RE` in
  `id_exposure_intel.js` (32 KB of separators: 580 ms). Input is now capped at 256 characters (breach names are short),
  and the test runs in about 1 ms. Other flagged patterns measured as quadratic at most, on inputs of at most a few KB.
- **Bidi characters:** `access.js` contained raw U+202A/U+202E inside a sanitizer's regex class. Now written as escapes
  (identical behavior, verified). The remaining bidi marks are intentional RTL/LTR marks inside Persian strings.
- **eslint-plugin-security triage (`worker/`, 18 files, 437 raw hits):** 323 `detect-object-injection` (generic, not
  triaged one by one), 4 timing (false positives: the constant-time compare runs inside `agentAuthorized`), 4
  non-literal `RegExp` (all escaped or fixed literals; `attrName` is only `"name"`/`"property"`).

### VPS bridge review: symlink escapes and a racy agent test (Cycle 120)
- Review of `/vpswrite` and the agent write/read jobs: owner gate, 12,000-character cap, and path resolution confirmed.
- New regression tests: writes and reads through a workspace symlink (to a directory and to a file) are refused, and
  the outside target is left unchanged. A mutation that removes resolution makes the traversal tests fail.
- Handler smoke test: the userbot drain polled until a 25 s wall-clock cap in 5 of 8 cases (measured). It now ends when no job is queued and no Worker task is in flight. Suite: 118 checks, exit 0, runtime about 138 s (was about 263 s). Honest note: a mutant that stops on the first empty poll still passes, so this change removes a timing dependency and speeds the test up, but it does not prove the cause of the intermittent CI failure, which remains unconfirmed.
- Fix: two userbot `wait_connected` checks shared a manager with a live background connect loop, so they could race.
  They now use a fresh, unstarted manager. The suite passed three times in a row after the change.

### Callback ownership for one-tap feedback (Cycle 119)
- Review of callback handlers (step 16/17): destructive callbacks (`know_forget_yes`, `mem_forget_yes`,
  `userdata_reset_yes`, `selfrules_clear_yes`) re-check the owner inside the handler, not only in the role gate.
- Fix: a feedback button now carries the account it was made for (`cog_fb_good:<turn>:<account>`). A press from
  another account, for example a forwarded bot message, or an old unbound button is refused and scores nothing.
  Previously a forwarded button could score a turn id that happened to exist in the presser's own scope.
- Tests: `test/test_cognitive_e2e.mjs` covers foreign and unbound presses; a mutation that disables the check fails.

### Tool-assisted security scan (Cycle 118)
- bandit over `agent/` and eslint-plugin-security over `worker/`, triaged in `docs/security-scan.md`.
- Fix: the VPS feed parser refuses DOCTYPE/ENTITY declarations before parsing (defence in depth; expat 2.5 already
  limits amplification on this host). Covered by two new agent tests.
- Verified, no change needed: bidi control characters (only inside a sanitizer regex), ReDoS candidates (max 0.28 ms
  on adversarial 5k-char inputs), timing findings (enum comparison, not secrets), SSRF/feedwatch guard.

### Mission report (Cycle 117)
- `docs/mission-report.md`: architecture map (seven components → files), PR history, test evidence, measured
  per-turn CPU (≈0.14 ms, sandbox Node) and RAM, learning results with limits, security audit scope, license
  verification of `snedea/flybrain` (independent re-implementation: zero shared token runs ≥6), and an explicit
  implemented-vs-experimental table. Partial items (line-by-line audit of `worker/index.js`) are marked as such.

### Cognitive Architecture — honest generalization measurement (Cycle 116)
- Self-review found that the "0.33 → 1.00" held-out result reused training keywords. A disjoint held-out set
  (no shared content words) measures **0.30 → 0.40**. Docs now state both numbers; a guard test keeps the disjoint
  result below 0.6. No capability claim was raised.
- Security audit pass (step 16): Worker routes checked for auth (`/agent/*`, `/telegram/*`, the MTProto DO
  enforces `agentAuthorized`); `/vps*` and `/term` owner gates confirmed; SSRF guard on `/learn <url>` confirmed;
  VPS path resolution confirmed (symlink-resolved, must stay under the workspace); no secrets in logs; `npm audit` 0.
  Decision recorded: `/learn <text>` is not owner-gated because knowledge is strictly per user (`accountKeyFor75`).
- UX pass (steps 20–21): end-user messages no longer show the internal `SYLVIE_COGNITION` name or the word «نمونه»;
  the `/cogfeedback` usage hint now lists the Persian words the parser accepts; the `/learn` confirmation names the
  undo command `/forgetknowledge`.
- `agent/README.md`: optional Python packages documented (`telethon`, `websockets`, `cryptography`); the agent
  otherwise uses the standard library.

### Cognitive Architecture — `/learn` ingestion into experience store (Cycle 115)
- `/learn`, taught replies, websites, and documents write bounded, redacted, injection-safe knowledge notes into the
  cognitive experience store when `SYLVIE_COGNITION=1`; they are recalled as reference data and removed by
  `/forgetknowledge`. Experiences and weights are untouched. E2E and unit tests added.

### Cognitive Architecture — live wiring, one-tap feedback, rollback & CI hardening (Cycle 113)
- **Opt-in cognitive layer (`worker/sylvie/cognitive/`, flag `SYLVIE_COGNITION`, default `"0"`)**: experience recall
  into the prompt (framed as untrusted data), `/cogstats`, `/cogfeedback`, `/cogrollback`, and one-tap 👍/👎 buttons
  after substantive private-chat replies. Buttons carry the turn id; stale presses are refused.
- **Privacy fix**: `/forget` and the user-data wipe now also clear cognitive state (in-isolate and stored).
- **Security**: prompt-injection-marked text is never learned or injected.
- **Tests**: `test_cognitive.mjs`, `test_cognitive_handler.mjs`, `test_cognitive_e2e.mjs` (real Worker entry, stubbed
  provider); all wired into `npm test` and `test.yml`.
- **Flaky test fix**: `test_pipeline.mjs` stale-while-revalidate case no longer reaches the real network (deterministic stub).
- **Dependencies**: `ws` pinned to 8.23.4 via `overrides` (clears 3 high advisories in the devDependency toolchain).
- Details and honest limits: `docs/cognitive-architecture.md`.

### Full-Stack Security, Telegram HTML Rendering, SSRF/Redirect Hardening & Performance Audit (Cycle 112)
- **Balanced Telegram HTML formatter & entity/tag-safe 4096 splitter (`worker/sylvie/telegram_html.js`, `worker/index.js`)**:
  - Replaced inline regex markdown formatting with dedicated `telegram_html.js` (MIT `ameforge/md2telehtml` patterns + Sylvie tag preservation), adding `isBalancedTelegramHtml()` auto-fallback on mismatched markers, `sanitizeHrefUrl()` blocking `javascript:`/`vbscript:`/`data:` schemes, parenthesized Wikipedia-style URL preservation, consecutive blockquote merging (`^&gt;` post-escape bug fix + `<blockquote expandable>` for long quotes), and tag-reopening `splitTelegramHtml()` with guaranteed forward progress and UTF-16 surrogate-pair safety.
  - Wired `splitTelegramHtml` + `disableNotification` preservation across `deliverFinalResponse`, `sendHtmlSafe`, `sendMessage`, `sendMessageWithKeyboard`, and streaming finalization (`finishWithReply70` now splits >4096 replies cleanly across `editHtmlSafe` + tail chunks without leaving stale placeholders, and handles `"message is not modified"` inside `editMessage`).
- **Comprehensive SSRF & Cross-Origin Redirect Protection (`worker/sylvie/netguard.js`, `worker/sylvie/id_exposure.js`, `worker/index.js`)**:
  - Upgraded `netguard.js` with pure-JS IPv4/IPv6/transition parsing (MIT `qaweem321/no-ssrf` patterns + `isGlobalIpLiteral`), blocking loopback/private/CG-NAT/link-local/NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`)/IPv4-mapped (`::ffff:`)/IPv4-compatible/6to4 (`2002::/16`)/Teredo (`2001::/32`), `.internal`/`.home.arpa`/`.local`/`.lan`/single-label hostnames, and stripping `Authorization`/`Cookie`/`X-Api-Key`/`Proxy-Authorization` across cross-origin redirects in both `fetchPublicText` and `id_exposure.js:doSingleFetch`.
  - Hardened `MtprotoRelayDO.fetch` to enforce constant-time `agentAuthorized()` (supporting `SYLVIE_AGENT_TOKEN_PREV` secret rotation) and `isGlobalIpLiteral(host)` private/loopback IP rejection, plus `.internal`/`.home.arpa`/`.local`/`.lan`/`.localhost` rejection in `isExplicitDomainQuery` and surrogate-safe `clampTelegramHtml`.
- **AI Output Guardrails, Secret Redaction & Isolate/KV Performance (`worker/sylvie/security.js`, `worker/sylvie/selfheal.js`, `worker/sylvie/knowledge.js`, `worker/sylvie/memory.js`, `worker/index.js`, `agent/`)**:
  - Added `sanitizeAssistantOutput()` in `worker/sylvie/security.js` (MIT `olanokhin/agent-security-skill` OWASP LLM05/Agentic patterns) wired into `finishWithReply70` to scrub echoed runtime env secrets, Markdown exfiltration image beacons, and Unicode bidi overrides; expanded `knowledge.js:redactSecrets` (Telegram, Gemini `AIza`, Groq `gsk_`, GitLab `glpat-`, Slack `xox`) and `INVISIBLE_CHARS` (bidi overrides); added `waitUntil` tracking via `trackAsync78()` in `selfheal.js`.
  - Fixed isolate cache bounds (`boundedMapSet` on `userVoicePrefs`, `pendingTtsByChat`, `localAgentBlobs`, `ubActiveChats80`, `ubEcho80`, `ubLastAction80`; LRU `setCorpusCache` in `knowledge.js`; bounded `quarantinedKeys` in `memory.js`; complete wipe in `clearIsolateUserCaches108()`), parallelized `storeAgentBlob`/`loadAgentBlob`/`deleteAgentBlob` and dynamic `$skill` KV reads, deduplicated per-turn `$skill` regex parsing, and indexed `SKILL_REGISTRY_INDEX_BY_NAME` (`O(1)`).
  - Hardened `agent/sylvie_agent.py` (`run_idcheck_deep` `TimeoutError` + `pool.shutdown(wait=False, cancel_futures=True)` + HTTPS/regex bounds in `_probe_one_site`; seeded `_SEED_SKILLS["agent-security"]`) and `agent/voice_engine.py` (60s TTL cached `find_piper`/`find_whisper` probes + strict `https://` and `max_bytes` streaming bounds in `_download_file`).
- **Vendored MIT references & regression suites**: added `vendor/no-ssrf/`, `vendor/md2telehtml/`, `vendor/cf-worker-utils/`, and `vendor/agent-security-skill/` with attributions in `THIRD_PARTY_NOTICES.md` & `vendor/README.md`, and expanded `test/test_security_hardening.mjs`, `test/test_sylvie_core.mjs`, and `agent/test_agent.py`.

### Telethon `userbot_send` `CancelledError:` Root-Cause Hardening, Relay Watchdog Stability & End-to-End Fail-Soft Delivery (Cycle 111)
- **Root-cause Python `BaseException` & cancellation translation (`agent/userbot.py`, `agent/sylvie_agent.py`)**: fixes the bare `⚠️ خطای VPS · userbot_send` (`CancelledError:`) outage caused by Python 3.11+ `asyncio.CancelledError` subclassing `BaseException` rather than `Exception` — Telethon `MTProtoSender.disconnect()` cancellations on in-flight RPC futures escaped `except Exception` blocks with empty `str(exc)` and bypassed outer handlers.
  - Added `_task_is_cancelling()` (adapted from MIT `bchewy/telegram-agent-plugin`) in `_invoke_retry`, `_call`, `_resolve`, `send_message`, `send_file`, `edit_message`, `delete_message`, and `lookup_target`: genuine outer task cancellations re-raise, while Telethon sender teardowns translate into phase- and vital-sign-tagged `ConnectionError` diagnostics (`stage`, `framesIn`, `framesOut`, `lastFrameAge`, `transport`, `close`).
  - Added `_zero_time_offset(client)` in `_quiet_disconnect` and `_StormMonitor` + `_STORM_CALLBACK` in `_RecentLogHandler` (with phone/token redaction) to catch skewed `MTProtoState.time_offset` ignore-storms (`"very new message"`, `"very old message"`, `"too many messages had to be ignored"`).
  - Eliminated watchdog/RPC races in `UserbotManager._run()` (`_active_rpc > 0` guard, serialized `_reconnect_lock` in `_force_reconnect`, `_can_reconnect_client()` + `_ensure_live_client()` preflight, and `_run_idempotent()` for idempotent ops), and added pre-wire vs post-wire `send_message()` safety (`_RELAY_STATS["out"]` delta + `_message_landed_recently()` via `get_messages` to avoid duplicate sends while safely recovering dropped sends).
  - Updated `execute_job()` in `agent/sylvie_agent.py` to catch `BaseException` (re-raising `KeyboardInterrupt`/`SystemExit`) so `asyncio.CancelledError` returns structured `_err`, added `expiresAt` queue-TTL guards in `run_userbot_{send,file,edit,action}`, and seeded `_SEED_SKILLS["telethon-resilience"]`.
- **Worker routing, DO relay hygiene, fallback & UI/security fixes (`worker/index.js`, `worker/sylvie/selfheal.js`)**:
  - Suppressed raw `/agent/result` chat error boxes for internal `USERBOT_TRANSPORT_KINDS` (`userbot_send`, `userbot_edit`, `userbot_delete`, `userbot_action`, `userbot_file`, `userbot_lookup`, `userbot_login`) and blocked `bugReportToUserbot80()` self-amplifying feedback loops on `agent:userbot_*` failures while feeding `noteFailure78()` / `classifyFamily78()` (`agent_error` matching `userbot|telethon|mtproto|cancellederror`).
  - Hardened `sendMessageViaUserbot80`, `sendHtmlSafe`, `editHtmlSafe`, `sendMessage`, `sendMessageWithKeyboard`, `sendTelegramFileBytes`, and `postChatAction80` with live heartbeat health awareness (`connAlive`/`stage` refreshed in RAM inside `touchAgentHeartbeat` without burning KV write quota), 9s `ubWaitResult80` wait windows, 15s/45s `expiresAt` deadlines, and seamless Bot API fallbacks for private chats on confirmed failures/offline heartbeats.
  - Hardened `MtprotoRelayDO` (`reader.cancel()`, `.closed` catches on socket/reader/writer, `clearTimeout` per loop iteration, and `lastClose` propagation to `/ubstatus`), fixed HTML entity truncation order (`slice` before `escapeHtml`) in `ubStatusText80` and `handleUserbotLoginCmd80`, and surfaced honest relay state in `buildVpsStatusView`.
- **Vendored MIT references & regression test suite**: vendored lightweight MIT pattern references in `vendor/telegram-selfheal/` (`bchewy/telegram-agent-plugin`) and `vendor/telegram-bot-skills/` (`valhalla803/telegram-bot-skills`), updated `vendor/README.md` & `THIRD_PARTY_NOTICES.md`, and added comprehensive regression suites in `agent/test_agent.py`, `test/test_handler_smoke.mjs`, and `test/test_pipeline.mjs`.

### Ultra-Pro Breach, Infostealer & Multi-Hop OSINT Upgrade (`/idcheck`, Cycle 110)
- **Pure intelligence & zero-retention engine (`worker/sylvie/id_exposure_intel.js`)**: adds native Web Crypto `sha1Hex`/`sha256Hex`, zero-retention `describePasswordShape` (`passwordPattern` class summary without retaining raw passwords), `classifyEmailTraits` (free vs custom domain, disposable, role, Gmail `+alias`), canonical breach deduplication (`BREACH_ALIASES` + suffix normalization merging multi-source rows with `corroborated` status), pure-JS RFC 9580 tag-13 OpenPGP User ID decoder (`parseOpenPgpArmoredKey`), reserved-route-guarded platform pivot extractor (`extractPivotPlatformHandle`), Noisy-OR cross-platform corroboration (`corroborateCrossPlatformProfiles`), infostealer-floored (`>= 76`) and HIBP-password-weighted risk assessment (`assessProfessionalExposureRisk`), 24h XposedOrNot `/v1/breaches` catalog loader, and 15m SHA-256 isolate/`SYLVIE_KV` caching.
- **Expanded 6-mode `/idcheck` orchestrator (`worker/sylvie/id_exposure.js`)**: supports Telegram numeric IDs, `@username`/`t.me/` links, explicit PV emails, international `+phone` (PV-gated), domains (`example.com`), and privacy-preserving `sha1:`/`pass:` k-anonymity lookups (`api.pwnedpasswords.com/range` with `Add-Padding: true`, PV-gated). Upgrades Bot API `getChat` + `t.me/s/` enrichment, multi-hop bio/OAuth -> GitHub commit-email pivoting (with exact `HTTP 422 "Search text is required"` clean vs error semantics), Gravatar SHA-256 v3, `keys.openpgp.org` VKS + Proton PKS, GitLab/Dev.to/HackerNews/Bluesky/npm, `psbdmp.ws` Paste dumps, XposedOrNot + `PastesSummary`, dual CT logs (`crt.sh` + `certspotter`), Cloudflare DoH (`MX`/`SPF`/`DMARC`), `LeakCheck` numeric/hex pre-check guards & pacing, `429 Retry-After` + Cloudflare/Captcha anti-bot challenge detection (never converting challenges to fake `clean`), `refresh`/`deep` flags, interactive `🔬 شواهد کامل` evidence drawer, and responsive surface-aware keyboards (`surfaceFromChatId(chatId)`).
- **VPS Deep Scan & Worker Wiring (`worker/index.js`, `worker/skills.js`, `agent/sylvie_agent.py`)**: wires `idcheck_ev_*`, `idcheck_fresh_*`, `idcheck_deep_*`, and `/agent/result` rendering for `idcheck_deep` (43 MIT Maigret sites + PyPI + optional Userbot lookup, banned from `_PLAN_FORBIDDEN` and keeping `USER_DATA_POLICY` zero-storage on VPS); updates `_SEED_SKILLS["osint-exposure"]` and natural-language domain/phone/deep routing in `detectNaturalCommandIntent`.
- **Vendored MIT / Apache-2.0 references & automated verification**: adds curated lightweight subsets in `vendor/{osint-mosint,user-scanner,exposure-check-osint,mailaccess-osint,xposedornot-api}` (strictly MIT & Apache-2.0; CC BY-SA 4.0 WhatsMyName entries omitted from `sites.json`), updates `vendor/README.md` & `THIRD_PARTY_NOTICES.md`, and expands `test/test_id_exposure.mjs` & `agent/test_agent.py` to verify all new lanes and invariants.

### Responsive Telegram Keyboards, Mobile RTL/Bidi Polish & Bot API 10.5 Validation (Cycle 109)
- **Visual-width responsive layout engine (`worker/sylvie/keyboard.js`)**: `Intl.Segmenter` grapheme & ZWJ emoji clustering (`measureVisualWidth`) + proportional Persian/Latin/digit glyph weights + surface-aware column budgets (`private`, narrower avatar-gutter `group`, `inline`, `reply`) cleanly pack/split rows via `packResponsiveRows`, `fitRowResponsive`, `buildResponsivePager`, and `applyResponsiveKeyboardLayout` so equal-width Telegram rows never overflow chat bubbles or clip emojis/prefixes on mobile.
- **Bidi isolation & Bot API 9.4/10.5 semantic button styles**: wraps vulnerable LTR tokens inside Persian RTL buttons (`-100...`, `@username`, `/cmd`) in Unicode FSI/PDI isolates (`\u2068...\u2069`) without breaking truncation boundaries; adds semantic `style: "danger"` on dedicated-row destructive confirmations (`/forget`, `/forgetknowledge`, `/memoryreset`, `/clearselfrules`, `regdel_*`) and `style: "primary"` on primary navigation actions (`🧰 جعبه‌ابزار`, `🔍 جستجوی اسکیل`, `🔄 اسکن مجدد`).
- **Centralized enforcement across all bot surfaces**: `/start`, `/skills`, `/help`, `/voice`, `/free`, `/vpsstatus`, `/id`, `/info`, `/idcheck`, `/proxy`, search/registry grids, streaming stop button, inline query cards, and centralized `sendHtmlSafe`/`editHtmlSafe`/`sendMessageWithKeyboard`/`editMessageWithKeyboard` all enforce responsive sizing (`surfaceFromChatId(chatId)`) and Bot API structural sanitization; fixed `/clearselfrules` to use `sendMessageWithKeyboard`.
- **Automated Bot API 10.5 validation**: added `test/test_keyboard_responsive.mjs` exercising unit/width/bidi/style contracts plus 32 live Worker keyboards across PV, Group, Callbacks, and Inline queries against both `auditKeyboardResponsive()` and the vendored MIT `validate_keyboard.py` validator (`vendor/telegram-bot-ui/`), wired into `.github/workflows/{test,deploy}.yml` and `worker/package.json`.

## [1.100.0] - 2026-12-29

### User memory wiped, Cloudflare-only & compressed, VPS training-only (Cycle 108)
Owner directive, executed in full: «تمام حافظهٔ سیلوی از کاربر‌ها را حذف/ریست کن؛ از این به بعد اطلاعات کاربر فقط در دیتابیس کلادفلر و فشرده ذخیره شود و روی VPS فقط آموزش‌ها بماند.»
- **One-shot database reset, no manual step**: `worker/sylvie/userdata.js` carries `USER_DATA_EPOCH` + the `sylvie:meta:userdata-epoch` marker. On the first request after deploy the guard sees the old epoch, finds real user data (a legacy install), erases every user-data namespace (memory, learned knowledge, chat preferences, voice/mode/presence, participant directories, agent job results) and stamps the new epoch. Empty/fresh stores are only stamped — no pointless purge, no cache churn. Runs at most once per isolate, inside `ctx.waitUntil`, so no turn is slowed or blocked.
- **`/memoryreset` (owner-only, two-step)**: safe choice first (`userdata_reset_no` → `userdata_reset_yes`), then a full user-data wipe plus isolate-cache drop (`resetLocalMemory`/`resetLocalKnowledge`/`resetLocalDirectory`/`chatMemory`) and an epoch re-stamp; the reply reports how many keys were deleted and never their content. Natural phrasings «ریست حافظه» / «حافظه همه رو پاک کن» route to it.
- **Compressed, Cloudflare-only user data**: long-term memory, learned corpora and participant directories are stored as `gz1:<base64(gzip(json))>` (native `CompressionStream`, no dependency). Reads accept legacy plaintext JSON transparently (next write re-packs), corrupt payloads read as `null` without throwing, and the existing quarantine path still covers poison values. Tiny settings flags stay plain on purpose — they are not personal data.
- **Purge sees BOTH backends**: the fused DO+KV store gained `list()` (DO `storage.list` + raw KV cursor pages, de-duplicated) and the DO class gained `kvList()`, so a legacy KV copy can never resurrect a purged memory; deletes already hit both.
- **VPS keeps training only**: the agent no longer seeds `USER.md` or `memory/` (MEMORY.md/wiki/history.jsonl retired), `purge_user_data_workspace()` deletes leftovers from older installs one-shot per `USER_DATA_POLICY_VERSION` (marker `.userdata-policy.json`, `force=True` for manual runs), and `run_write` refuses `USER.md`/`memory/**` with a clear pointer to the Cloudflare store. `SOUL.md`, identity/tool notes, skills and recipes stay — that is the training surface. The `memory` skill body (agent seed + worker mirror) now states the rule.
- **Coverage**: new `test/test_userdata_policy.mjs` (envelope + shrink + legacy compat, compressed-at-rest proof for all three stores, multi-namespace purge with non-user keys untouched, epoch one-shot/fresh-store/no-store paths, footprint leak check, VPS policy assertions) wired into CI and the deploy gate; end-to-end `/memoryreset` smoke (owner-only, two-step, cancel preserves, confirm wipes memory *and* knowledge); `agent/test_agent.py` locks the Python side (no user-profile seeds, refused writes, one-shot purge).
- **`docs/cycle108-userdata-reset.md`**: full policy, key table, epoch semantics and honest risk notes. Worker 1.100.0, agent 1.41.0.

## [1.99.0] - 2026-12-29

### Pro Telegram ID Cards, `/info` Inspector, Copy Buttons & Multi-Surface UX (Cycle 107)
- **Pro Telegram HTML Card UI & Bot API 7.11+ one-tap `copy_text` buttons**: `worker/sylvie/identity.js` renders structured `<blockquote>` / `<blockquote expandable>` cards with tree metadata rows, clickable `https://t.me/` & `tg://user?id=` profile links, badges (`⭐️ پریمیوم`, `🤖 ربات`, `✓ تأییدشده`, `👑 مالک گروه`, `🛡 ادمین`, `🧵 انجمن`, `🌐 DC`), UTF-8 safe capping, compact mobile-friendly `copy_text` inline buttons across both PV and Groups, and automatic `copy_text` fallback stripping in `sendHtmlSafe`/`editHtmlSafe`.
- **Rich `/info` Inspector & Media Metadata (`extractMediaMeta`)**: separates compact `/id` from detailed `/info` (with live `id_detail_self` / `id_compact_self` toggle), live `getChatMember` silent group-member lookup (`probeGroupMemberById`), live group/channel stats (`enrichChatInfoViaBotApi`: member count, bio, linked chat, slow mode), forward timestamps (Tehran + UTC), author signature, and media `file_id` / `file_unique_id` / sticker pack inspection.
- **Inline Mode, Deep-Link, Tools Menu, Batch Queries & Public `t.me` Hint**: `handleInlineQuery` serves personal `is_personal: true` `/id` & `id @username` cards with `copy_text`; `/start id_<numericId>` deep-links resolve immediately; `🧰 جعبه‌ابزار` exposes `🆔 آیدی تلگرام` (`tool_id_card`); multi-target `/id @a @b` & `"علی و مهدی"` queries resolve in parallel with unified missing-target reporting; privacy-mode-gated `probePublicTmeUsername` surfaces public existence hints when Bot API hides personal numeric IDs.
- **Anonymous proxy-bot clarity & strict security hardening**: Telegram system proxies (`1087968824` GroupAnonymousBot, `136817688` Channel_Bot, `777000`) no longer pollute chat directories and merge cleanly with group identity cards; groups NEVER probe global `getChat(userId)` for non-member private DM profiles; `id_detail_*`/`id_compact_*` callbacks strictly validate targets; `agent/userbot.py` `_entity_summary` exposes non-sensitive badges (`isPremium`, `isVerified`, `dcId`, `memberCount`) without ever returning `phone`, while `group_only=True` blocks bare numeric ID private-session lookups.
- **`docs/cycle107-telegram-id-pro.md`**: architecture, security audit, and UI/UX review summary; `test/test_identity.mjs` wired into CI & deploy workflows.
- Agent 1.40.0.

## [1.98.0] - 2026-12-29

### Relay half-open black hole fixed; proxy fallback for the VPS userbot (Cycle 106)
Owner live-fire: the VPS agent errored on every userbot job (`timeout after 35s (stage=connected framesIn=92 framesOut=150 lastFrameAge=34s)`) while `/ubstatus` claimed connected. Root cause: the Cloudflare relay DO's TCP socket to the Telegram DC died half-open (no FIN/RST) — reads hung forever, agent writes vanished into kernel buffers, and WS ping/pong at the edge stayed green, so nothing ever noticed.

- **DO watchdog** (`MtprotoRelayDO`): the DC-socket pump races each read against a 15s tick and closes the WS after 180s of read silence (healthy cadence is ~60s); `socket.closed` fast-paths FIN/error. The agent reconnects onto a fresh socket instead of starving.
- **Agent pump stall teardown**: `_pump_frames` bounds every `ws.recv()` with `_RELAY_STALL_SEC` (default 150s, `SYLVIE_MT_STALL_SEC` env) — silence tears the pipe down (EOF) so invokes fail fast and the watchdog/`_invoke_retry` rebuild immediately, instead of burning full 35s job budgets behind a corpse connection.
- **Proxy fallback (the "VPN" path)**: after 3 consecutive relay failures (the counter now resets only on proven round trips — ping/probe success — not on bare WS handshakes), the userbot switches to a proxy bypass: `SYLVIE_AGENT_PROXY` env (already provisioned by the deploy workflow from `$PROXY`) or the egress pool's healthy pick via the injected `proxy_provider`. If the proxy dies too, the counter resets and the paths alternate under backoff. Direct is still never chosen while a relay is configured; `/ubstatus` shows relay/proxy state honestly.
- Worker 1.98.0, agent 1.39.0. Coverage: transport-selection matrix + pump stall-EOF unit tests in `agent/test_agent.py`; DO watchdog + fallback rendering in pipeline Test 106 / handler smoke.

## [1.97.0] - 2026-12-29

### Real Telegram Numeric ID Awareness & `/id` Lookup (Cycle 105)
- **Full identity grounding across every turn**: `worker/sylvie/identity.js` extracts numeric Telegram IDs from `from`, `sender_chat`, `chat`, `message_thread_id`, Bot API 7.0+ `forward_origin` (`user`/`channel`/`chat`/`hidden_user`), legacy forwards, `reply_to_message` / `external_reply`, `text_mention`, `tg://user?id=`, `@mention`, `contact`, `via_bot`, `users_shared`/`chat_shared`, and Telethon userbot events, and feeds real observed IDs into `buildNowGroundingBlock102` on text, search, document, voice, and userbot pipelines (never hallucinating IDs).
- **Multi-tier `/id`, `/myid`, `/info`, & natural-language lookup**: resolves self, replied/forwarded sender, original forward author/channel, `@username` (Bot API `getChat`), chat-scoped participant directory (`sylvie:dir:v1:${chatId}`, RAM LRU + 45s debounced encrypted KV/DO persistence), `getChatAdministrators` in groups, and live MTProto `userbot_lookup` (`agent/userbot.py` + `agent/sylvie_agent.py`) when connected.
- **PV native Telegram picker & media/contact parity**: private chats expose `KeyboardButtonRequestUsers` / `KeyboardButtonRequestChat` (`users_shared` / `chat_shared`) for instant guaranteed ID extraction even when forward privacy is on, plus `contact` card, forwarded sticker, and captioned forwarded media handling; `hidden_user` forwards report Telegram's privacy lock honestly without inventing digits.
- **Strict privacy & access isolation**: directories are strictly scoped per `chatId`; unaddressed group turns stay 100% silent with zero AI/KV writes; `userbot_lookup` enforces `groupOnly: true` in groups (never scanning owner's private dialogs for group queries); father-absent groups and stranger PVs leak zero identities.
- **Security, UI/UX & verification**: display names sanitized against prompt injection and escaped cleanly for HTML (`sendHtmlSafe`); comprehensive `test/test_identity.mjs` + Python tests in `agent/test_agent.py`; attribution added in `THIRD_PARTY_NOTICES.md`; `docs/cycle105-telegram-id-lookup.md`.
- Agent 1.38.0.

## [1.96.0] - 2026-12-29

### Leaked /fetch commands execute; verb-led news intent (Cycle 104)
Owner live-fire: «برو ببین تازه ترین خبر ها چی هستن» was answered with the literal text `/fetch https://www.bbc.com/persian` — the model emitted a tool command as its reply and nothing executed it.
- `detectSearchIntent` missed verb-led freshness+news phrasings (anchored patterns only), so the request fell through to the LLM with no live sources. Freshness word + خبر/اخبار anywhere now forces live headlines.
- The pipeline intercepts leaked `/tts` commands (Cycle 55) but not leaked `/fetch` ones. `extractLeakedFetchCommand` + the shared `executeFetchCommand104` (SSRF-guarded `fetchPublicText`, knowledge ingest, Cycle 102 honest failure reasons) now execute bare `/fetch <url>` model replies for real; the webhook `/fetch` handler uses the same helper.
- Smoke-verified end to end: stub model reply `/fetch <url>` fetches and delivers content; the raw command never reaches the chat.
- Worker 1.96.0 (agent unchanged 1.37.0).

## [1.95.0] - 2026-12-29

### Reply path type parity (Cycle 103)
Owner live-fire after Cycle 101: login succeeded (`logged_in`, `/ubstatus` ✅) but Sylvie never replied. Root cause: Worker userbot jobs carry `chatId` as a **string** (`String(chatId)` in `sendMessageViaUserbot80`) while the agent's entity/echo caches are keyed by **int** (`telethon get_peer_id`) — every `_resolve` missed the cache, `get_entity` fell back to a username lookup for a numeric string, and replies died `peer not resolvable`. The same mismatch silently disabled agent-side echo suppression.
- `_peer_key` normalization at the manager boundary (`_resolve` + `_remember_sent`): digit-string chatIds become ints before any cache lookup; usernames pass through untouched.
- Sender-mock S12 reproduces both failures pre-fix (string-id send + leaked echo) and passes post-fix; stub checks cover resolve/remember parity.
- Agent 1.37.0.

## [1.94.0] - 2026-12-29

### Group answers: فوق‌العاده like PV, grounded in reality (Cycle 102)
Evidence: live group log — «در گروه مثل پیوی عمل نمی‌کند؛ قابلیت‌های غیرحساس باید با ظاهر فوق‌العاده و واقعاً اجرا شوند».
- System prompts now carry a **grounded NOW block** (full fa-IR · `Asia/Tehran` clock — CLDR Persian solar calendar, no new dependency) plus a **speaker identity line** (display name sanitized, numeric id validated). Date/time/day and id answers are quoted, never invented; the doctrine forbids unverifiable success claims.
- Group long-running operations render the **full staged task card** again (Cycle 80/81's one-line "compact" variant removed); silence in a shared room comes from `disable_notification` + reply threading only. Group edit cadence 2500 → 1000 ms, same as PV.
- **godmode doctrine is owner-only** (injected only for the owner speaker, or zero-config private chat); groups can no longer be told "godmode is active" — internal modes/flags are never named aloud in a shared room.
- Freshness questions («زنده است یا مرده؟», «درگذشت», «آخرین وضعیت», «جدیدترین») force the live **web pipeline** with the raw question as query — real, citable findings instead of a promised-then-silent analysis.
- Natural «فچ کن …» / «این صفحه رو بخون …» / «fetch» with any URL routes to the real `/fetch` handler; `/fetch` failures now **name the real reason** (HTTP status / timeout / DNS / private-target) with a concrete next step.
- Voice replies: caption now says «🎧 فایل صوتی»; screenshot fallback is labeled as **online fallback with unverified freshness** (primary VPS failure recorded + repaired by the self-heal ledger).
- Prompt-injection hardening: Telegram display names are sanitized (control chars/brackets/newlines stripped, 64-char cap) and ids regex-validated before reaching the system prompt; new Cycle 102 source/behavior tests (**311 checks green**).
- Docs: `docs/cycle102-group-parity.md` (persona audits: «غلام حسین عسکری» — UI; «محمد جمشیدی» — UX; security audit; honest limits).

## [1.93.0] - 2026-12-29

### Userbot security and reliability (Cycle 101, owner-supplied improvement pass)
- Group/channel speakers are no longer treated as the owner; guests pass the same sensitive-request gate as on the bot; channels are silent for non-owners.
- Slash commands work in Saved Messages (dispatched through the normal webhook handler with its owner gates); forwarded messages are never run as commands.
- Echo suppression matches formatted replies; inbound echoes wait for in-flight sends.
- A group id is never retried as a positive user id (no "positive twin" resolution to a stranger).
- No double send after a transport error; plain-text fallback decodes entities; unchanged edits succeed.
- Media is never downloaded while the account id is unknown (and only Saved Messages media is fetched, in memory); the id lookup is retried on keepalive.
- `.session` file is really chmod 0600 (dir 0700); failed logout is reported; a dead userbot thread restarts; abandoned jobs are cancelled; a failed poll requeues events once.
- Inbound messages whose chat/sender was not cached are fetched instead of dropped; supergroups report as `group`; `@mention` needs an exact username.
- Sent files keep their name (in-memory upload); typing/recording indicators stay visible; a client build error no longer kills the userbot thread; the echo guard trims oldest-first.

### Login owns its client (Cycle 101)
Owner live-fire: `/ublogin` died with `send_code failed after reconnect: … Cannot send requests while disconnected (stage=connected …)`.
- A client that does not come back after a forced reconnect is replaced with a fresh one instead of being declared connected.
- The background monitor no longer replaces or disconnects the client while a login step is running.
- Liveness proof and keepalive use a real `help.getNearestDc` round trip (`is_user_authorized()` is cached and sent nothing).
- `send_code` first budget 10s → 20s; an authorized session found after a reconnect is never sent a code.
- `/ubcode` accepts separated digits (`1-2-3-4-5`, any digit script); the bot asks for that form.
- A rebuilt, unauthorized client no longer reports a stale `loggedIn`.
- Failed login steps write the recent Telethon log to the journal.
- Reproduced and verified with a simulated sender, not against live Telegram.
- Agent 1.36.0.

## [1.92.0] - 2026-12-29

### Raw-invoke login — no more bundled sign_in chain (Cycle 100)
Owner live-fire: `/ubcode` died with `sign_in timed out after 18s (attempts=2, framesIn=24…)` while frames flowed, and the response arrived orphaned ("Received response without parent request"). Root cause: Telethon's `client.sign_in()` bundles **four** invokes into one await — a `get_me` pre-call, the real `SignInRequest`, then `_on_login`'s `updates.GetState` + `GetDifference`. Any slow tail invoke burned the entire `wait_for` budget even though sign-in had already succeeded server-side, and the probe-recovery luck ran out on the slow pipe.
- New raw helpers `_sign_in_code_raw` / `_check_password_raw`: single `auth.SignInRequest` / `auth.CheckPasswordRequest` invokes, each with its own bounded budget inside `_invoke_retry`; password flow splits `GetPassword` (own retry) + local SRP `compute_check` + raw check.
- `_on_login` tail detached into `_finish_login_bg` (hard 45s bound, failure harmless); authorization is marked synchronously (`_mark_authorized` — entity cache + `_authorized`) the moment the raw response lands, so status/probes are correct immediately.
- Code step gains a pre-probe: an already-authorized session short-circuits instead of resubmitting a consumed code. Budgets compose to ~54s inside the Worker wait; healthy path ~2-3s.
- Verified with the sender-level fake-Telegram mock: new S7 (30s GetState/GetDifference tail — pre-fix burned exactly 10.0s, post-fix returns in seconds) and S8 (black-hole pipe healing on forced reconnect) + full regression 9/9.
- Agent 1.35.0.

## [1.91.0] - 2026-12-29

### Authorized session + disconnect-race hardening (Cycle 99)
Owner live-fire: **the session is authorized** (`/ubstatus` → وارد حساب ✅, id 9230279480) — the Cycle 97/98 sign_in attempts had landed server-side. But `/ublogin` then failed with bare `ConnectionError: Cannot send requests while disconnected`: `send_code` raced a dying sender (stage still said connected), and the forced reconnect's bound-cancelled `disconnect()` corrupted Telethon sender state mid-teardown, so even the retry hit a disconnected sender.
- `/ublogin` now probes authorization first: an already-authorized session short-circuits straight to `logged_in` — never send a code to an authorized account.
- Forced reconnect never disconnects an already-down client (disconnect is a no-op there; cancelling it mid-flight corrupts sender state) — gated on the same `_client_alive` predicate the monitor uses.
- Attempt-2 transport errors are phase-tagged (`send_code failed after reconnect: … (stage=… framesIn=…)`) instead of leaking raw library messages; login disconnect bound 2s→4s.
- Verified with the sender-level fake-Telegram mock: new S6 scenario (authorized session → `/ublogin` → `logged_in` with zero codes sent) plus full regression.
- Agent 1.34.0.

## [1.90.0] - 2026-12-29

### Login completion hardening (Cycle 98)
Owner live-fire: `/ublogin` → code_sent ✅, then `/ubcode` → bare `TimeoutError:` even though `/ubstatus` showed a healthy relay, plus Telethon logging *"Received response without parent request"* (an orphaned late response). Diagnosed with a new **sender-level fake-Telegram mock** (real `TelegramClient` driven through the prod manager against a scripted MTProtoState-mirror server over the relay class) — it reproduced both failure modes exactly:
- **Slow-pipe sign_in:** with ~9s responses, the `get_me`+`signIn` arc exceeded the 15s invoke timeout; the forced-reconnect proof (8s bound) then timed out too, and a bare `TimeoutError` escaped every layer with zero phase information.
- **Hash loss on rebuild:** the monitor rebuilds the client after idle pipe death — typically during the owner's SMS-reading gap — and Telethon's `phone_code_hash` lives on the client instance. The next `/ubcode` died with `ValueError: You also need to provide a phone_code_hash.`

Fixes:
- Manager now stores `phone_code_hash` from `send_code` and passes it explicitly to `sign_in` (survives rebuilds).
- **Already-authorized probe:** after a sign_in timeout + reconnect, check authorization (`get_me`, bypassing Telethon's cache) before any resubmit — a timed-out attempt may already have landed server-side and consumed the single-use code; resubmitting blindly then fails `PhoneCodeInvalid`. Probe hit ⇒ login completes without a second `signIn`.
- **Composed budgets:** login steps now fit the ~55s worker wait (wait 5s + first attempt 10s + probe 10s, plus forced reconnect 2s/18s + probe + retry 18s on dead pipes; typical recovery is seconds).
- **Phase-tagged timeouts** everywhere in the login path (`sign_in timed out after 18s (attempts=2, stage=… framesIn=… …)`), and `_call` preserves tagged messages instead of masking them behind the generic 60s text.
- **Telethon g=2 SRP hang patched:** `check_prime_and_good` fast-paths the standard prime only for g∈(3,4,5,7); Telegram's g=2 falls into a Pollard-rho factorization of a prime that never terminates — `/ubpass` would wedge the manager loop thread forever. A sha256-pinned narrow short-circuit for exactly the standard prime + g=2 is applied at client creation.
- Agent 1.33.0.

## [1.89.0] - 2026-12-29

### Never abandon the relay (Cycle 97)
Owner live-fire: `/ublogin` failed with a bare `IncompleteReadError: 0 bytes read on a total of 8 expected bytes`, and `/ubstatus` showed transport=direct with relay failures=2. Three compounding causes, all verified against real Telethon 1.46 at the sender level (not just the socket):
- **Relay abandonment**: `_transport_kind` fell back to direct forever after 2 *cumulative* failures (the counter never reset) — and direct cannot reach Telegram from this VPS, so the userbot died until agent restart. Now: relay whenever configured; `_run` retries it forever with backoff; the counter is diagnostic-only and resets on success.
- **Budget multiplication**: `connection_retries=5` meant 6 Telethon attempts × ~10s inside one `client.connect()`, exceeding the manager's 30s bound — the manager cancelled mid-loop and manufactured failures. Now `connection_retries=0` (exactly one attempt, mock-verified); the manager owns the cadence.
- **Uncovered error class**: with `auto_reconnect=False`, a dead pipe delivers `IncompleteReadError` (an `EOFError`, not `OSError`) to pending invokes — reproduced exactly in the sender mock (0.0s). `_invoke_retry` now catches `EOFError` too, and its timeout tightened 25s→15s so recovery fits the job budget.
- Relay WS-open failures are logged with host + reason (visible in `/ubstatus` lastLog); `open_timeout` 10s→15s. In the DO relay, socket write errors now close the WebSocket (fail fast) instead of silently black-holing frames.
- Agent 1.32.0.

## [1.88.0] - 2026-12-29

### One reconnect authority (Cycle 96)
Owner live-fire: `/ublogin` → **code_sent ✅** (the code really arrived), then `/ubcode` → TimeoutError, with `/ubstatus` showing frames flowing (50 out / 26 in) but stage=reconnecting and Telethon logging *"Not disconnecting (already have no connection)"*. Diagnosis: two reconnect authorities fought over one client — Telethon's internal sender auto-reconnect vs the Cycle 95 manager watchdog/forced-reconnect — racing disconnect/connect on a wedged sender.
- `auto_reconnect=False`: the manager owns the lifecycle exclusively (monitor detects death in ≤5s, fresh client reconnects); dead-pipe invokes now fail fast instead of hanging.
- Relay connection class hardened for re-connect (`_teardown_ws` cancels pump remnants + closes the old socket before a new connect; sends bounded at 15s; disconnect kills our side before Telethon's).
- Forced reconnect now **proves the pipe** with a bounded `is_user_authorized` invoke before declaring connected; login retry also covers `ConnectionError`/`OSError`, not just timeouts.
- Agent 1.31.0.

## [1.87.0] - 2026-12-29

### Connection watchdog: no more stale "connected" (Cycle 95)
Owner live-fire breakthrough: `/ubstatus` showed **transport=relay, stage=connected** — Telethon really talks to Telegram through Cloudflare now. But `/ublogin` wedged: `timeout after 60s (stage=connected)`. Root cause in code: `_run` parked forever (`await asyncio.Future()`) after the first successful connect — if the pipe later died idle (DO/DC eviction), stage stayed "connected" forever, `_wait_connected` was fooled, and login invokes hung on a dead connection with zero diagnostics.
- **Monitor loop:** after connect, liveness is probed every 5s (`client.is_connected()`) plus a 45s `is_user_authorized` invoke keepalive (also keeps the relay DO warm); detected death → fresh client + reconnect loop, honest `disconnected`/`reconnecting` stages.
- **Login self-heal:** invokes retry once after a bounded forced reconnect (`_invoke_retry`/`_force_reconnect`, monitor yields during it); timeouts now carry frame diagnostics.
- **Pipe vital signs:** relay frame counters (in/out/last-frame age/opens) + a bounded Telethon log tail ride every heartbeat; `/ubstatus` shows «تردد رله» and flags a dead pipe explicitly.
- Agent 1.30.0.

## [1.86.0] - 2026-12-29

### The base class lives in `cloudflare:workers`, not globalThis (Cycle 94)
Layer five, again named by `storeAdapterError` within one deploy: after the `super()` fix, production returned to *"does not support RPC … not declared with `extends DurableObject`"* — because module-format Workers do not expose the DurableObject base as `globalThis.DurableObject`, so the Cycle 91–93 expression silently degraded to a plain class in production (while Node harnesses used the same fallback by design). The base now resolves via dynamic `import("cloudflare:workers")` with a plain-class fallback for Node tests. Bundle-verified locally: wrangler preserves the runtime import (the same mechanism `cloudflare:sockets` already relies on in the relay DO).

## [1.85.0] - 2026-12-29

### `super(ctx, env)` — layer four of the DO path (Cycle 93)
Each instrumentation cycle has named the next production-only runtime requirement exactly once: KV quota → RPC requires `extends DurableObject` → no cross-request stub reuse → derived constructors must call `super()` before touching `this`. `SylvieStore`'s constructor now calls `super(ctx, env)` first (harmless for the Node-harness fallback base). Four layers, four one-line-ish fixes, zero guessing — the Cycle 90 error recorder has been the MVP of this entire saga.

## [1.84.0] - 2026-12-29

### Fresh DO stub per request — no cross-request I/O (Cycle 92)
With RPC enabled (Cycle 91), the next production error named itself via `storeAdapterError`: *"Cannot perform I/O on behalf of a different request."* The DO kv adapter (and the Cycle 89 fused store) were WeakMap-cached by binding and reused across request handlers — but a Durable Object stub created in one request cannot perform I/O in another. Adapters are now built fresh on every `withStore` call (stub creation is cheap, no I/O), and fusion is idempotent within a request via the `__sylvieDoStore` flag. Invisible to Node test fakes (single-context), fatal in production — the error-recording adapter (Cycle 90) caught it on the first deploy that carried it, again.

## [1.83.0] - 2026-12-29

### `extends DurableObject` — the one-line RPC fix (Cycle 91)
The Cycle 90 instrumentation paid off immediately: `storeAdapterError` read *"The receiving Durable Object does not support RPC, because its class was not declared with `extends DurableObject`"* — `SylvieStore` was a plain class, so every `stub.kvGet/kvPut` RPC threw and was swallowed (since Cycle 29; harmless while KV was primary, fatal after the Cycle 89 store flip). Fixed with the extends clause (plus a `globalThis` fallback so Node test harnesses without Workers globals still import). The Cycle 86 relay DO was unaffected (it speaks fetch/HTTP, never RPC).

## [1.82.0] - 2026-12-29

### The DO adapter was failing silently — now it names its error (Cycle 90)
Post-Cycle-89 deploy: `storeKind:"do"` and KV quota errors gone (`kvPutError:null`), yet the probe still read false and the heartbeat stayed frozen — the fused store's DO adapter was swallowing RPC errors (`put` → catch → `false`, `get` → catch → `null`), a path production had never exercised (fakes in tests can't catch RPC-shape bugs). Cycle 90 instruments the adapter: every catch records `where: message` into `lastDoAdapterError90`, the `/agent/status` probe treats a `false` return as failure, and the body surfaces `storeAdapterError` — the exact RPC error text lands in the deploy annotations on the next run.

## [1.81.0] - 2026-12-29

### DO-preferred store: KV write budget left behind (Cycle 89)
The Cycle 88 instrumentation named the production failure verbatim in `/agent/status`: `"kvPutError": "KV put() limit exceeded for the day."` Cloudflare KV's free-plan daily write budget (1,000/day) was exhausted by the cumulative drip (heartbeat flap writes pre-Cycle-88, job queue/results, presence, diag counters, probes) — every KV-backed record froze while reads kept working: heartbeat stuck at agent 1.28.0, job enqueues silently dropped, deploy gates red despite a healthy agent.
- **Store flip:** `withStore` now presents a fused store — writes go to the Durable Object (no daily write cap, strongly consistent: probe put→get always reads back), reads fall through DO → legacy KV (lazy per-key migration on next write), deletes hit both. Every existing call site is unchanged; the Cycle 88 frugality (stable-projection heartbeat, coalesced diag writes) stays as hygiene.
- **Kill-switch:** `SYLVIE_STORE_DO=off` restores KV-primary instantly (DO-only writes then become invisible — emergency valve only).
- Production effect: heartbeat/queue/results/memory all writable again immediately (no waiting for the UTC reset), deploy readback gate greens, and the «ایجنت پاسخ نداد» class from dead queue writes is gone.

## [1.80.0] - 2026-12-29

### The frozen heartbeat: KV write budget + visible storage errors (Cycle 88)
Two consecutive agent deploys failed the heartbeat readback gate while the agent journal showed healthy polls. The Cycle 87.1 per-criterion diagnosis finally named it: stored heartbeat frozen at agent 1.28.0 with age 1767s and `storeWriteOk=false` — KV writes from the Worker had silently stopped landing (the writes themselves were made of silent catches). Root-cause class: the heartbeat change-detection treated every volatile userbot field (stage/error flap on each connect-attempt cycle) as a change worth a KV put — a steady write drip that can exhaust the KV daily write budget, after which every put fails invisibly.
- **Stable-projection change-detection** (`userbotStableKey88`): only identity/transport fields (available/configured/loggedIn/meId/meUsername/transport/relayEnv/wsLib) trigger heartbeat writes; volatile fields still ride along in snapshots written for other reasons.
- **Visible storage errors**: `/agent/status` now returns `kvPutError` (the actual probe-put exception text, e.g. quota) and `touchError` (last heartbeat put error, isolate-local). No more silent `catch {}` around the store that everything depends on.
- **Fail-soft normalizer**: `normalizeAgentUserbotHb` can never throw into the write path again.
- **Diag-counter coalescing**: KV writes per counter kind capped at one per minute (failure storms can't burn quota).
- Agent unchanged (1.29.0); the deploy relay-smoke already proved the VPS stack from the previous run's perspective — this cycle restores the heartbeat truth channel and stops the write drip.

## [1.79.0] - 2026-12-29

### The relay that never engaged gets eyes + a loud deploy gate (Cycle 87)
Owner live-fire after Cycle 86: `/ubstatus` showed `transport=direct` (relay never chosen) and `/ublogin` answered «ایجنت پاسخ نداد» twice. Root causes found in code, not guesswork:
- **Provisioning swallow:** the agent runs from a venv, but `websockets` only ever entered it via the heavy best-effort voice pip (`|| true`, 300s timeout over the whole Piper/onnxruntime/pywhispercpp stack) — and the system-python gate checked `import telethon` only, so once telethon existed, websockets was never even attempted there. The critical small pair now installs FIRST and separately, the system gate checks both packages, and a new post-start step verifies the stack *in the interpreter the agent runs*, self-heals (install + restart) if missing, then performs a **live relay smoke** (real WebSocket handshake to the DO with the agent token). Any of it failing turns the deploy red — never again a blind live-fire.
- **Login wait lie:** the Worker waited 12s for login results while the agent legitimately needs up to ~45s (wait-connected 20s + send-code 25s) — every not-yet-connected login was reported as «ایجنت پاسخ نداد» (the identical symptom of Cycles 84–86). The wait is now 55s and the handler runs under `ctx.waitUntil`, off Telegram's webhook clock.
- **Diagnostics:** heartbeat/status now carry `relayEnv` / `wsLib` / `relayFailures`, and `/ubstatus` spells out exactly why the relay is not engaged (env missing? websockets missing? N failed attempts?). Relay URL is normalized agent-side (trailing-slash double-path 404 impossible) and the handshake is bounded (`open_timeout=10`) so fallback accounting engages fast.
- Agent 1.29.0.

## [1.78.0] - 2026-12-29

### The whole userbot rides Cloudflare + bug-report self-loop + mother isolation (Cycle 86)
- **Userbot through Cloudflare:** the MTProto client now lives logically on Cloudflare — the agent's Telethon speaks WebSocket to a Worker Durable Object (`MtprotoRelayDO`, `/telegram/mtproto-relay`) that pipes bytes to the Telegram DC over a Workers TCP socket (`cloudflare:sockets`). VPS→Telegram direct reachability no longer matters; the session still lives on the VPS agent, every byte rides Cloudflare's edge. Token-gated with the agent bridge token, literal-IPv4 + MTProto-port targets only. Framing reuses Telethon's own FullPacketCodec (verified against real Telethon 1.46 + websockets with a local relay mock: valid length/seq/CRC frames both ways). If the relay repeatedly fails, the client automatically falls back to proxy/direct and `/ubstatus` shows the live transport. WARP remains as a fallback egress, no longer the primary path.
- **Bug-report self-loop:** whenever the bot or userbot hits an internal failure (agent job errors, userbot event exceptions, login failures), the exact error is sent to our own userbot account (default 9230279480, overridable via `SYLVIE_USERBOT_REPORT_CHAT_ID`) as a self-repair instruction, deduped per fingerprint (10 min), echo-suppressed so it can never loop — and the affected user is told «ثبت شد و دارم روش کار می‌کنم — خودم ترمیمش می‌کنم 🧠».
- **Mother isolation:** the mother role now fail-closes if `SYLVIE_MOTHER_CHAT_ID` ever equals the owner id (the two accounts may never merge); her PV access and «مادر» addressing stay, sensitive/owner surfaces stay owner-only, and guest-facing copy no longer mentions her role. Everyone keeps their own per-user account (Cycle 73/75) — no shared identities.
- Agent 1.28.0.

## [1.77.0] - 2026-12-29

### Draft previews behind a flag + memory parse-cache + changelog hygiene (Cycle 86)
- **Opt-in native streaming previews (Bot API 9.3/10.x `sendMessageDraft`).** New non-secret flag `SYLVIE_DRAFT_PREVIEW` in `wrangler.toml [vars]` — default `"0"` (off). When set to `"1"`, the live text preview during AI streaming travels as an ephemeral draft message instead of the throttled ~1-second `editMessageText` commits: it renders incrementally on the client, consumes **none** of the per-chat sendMessage budget, and is replaced atomically by the final persistent message at commit time (unchanged path). Private chats only — groups keep the Cycle-80 no-token-drip rule. Behavior details: cumulative text (tail window, last 3900 chars), draft handle captured from the first response (`draft_id`/`id`), `~20s` keepalive re-push while the stream is alive (drafts expire ~30s), and a hard fallback to the pre-86 throttled-edit flow on any draft error — silently, never user-visible. When the flag is off (default) zero `sendMessageDraft` calls are made; the committed message path is byte-identical to 1.76.0.
- **Honest scope of verification.** The Worker is wired and unit/smoke-tested against mocked Bot API responses (draft handle parse, PV-only gate, no-✍️-placeholder assertion, group no-draft assertion), but a live round trip against a real draft-capable bot could not be performed from this workspace. The flag therefore stays `"0"` until the owner sets it to `"1"` after a real test. See `docs/cycle86-draft-preview.md`.
- **Memory recall latency fix.** `createMemoryStore(...).recall/list` previously ran a full KV `get` + `JSON.parse` of up to 200 entries (~400 KB) per turn. The KV-backed read path now keeps a bounded per-isolate parse cache (30s TTL, max 200 scopes, evicted oldest-first, invalidated on `save`/`clear`) — the same pattern the knowledge store already used. Cold invocations behave as before; correctness unchanged.
- **CHANGELOG parallel-release duplicates disambiguated.** The `[1.52.0]`, `[1.61.0]` and `[1.62.0]` sections were two genuinely parallel releases that shipped under the same tag; both entries are kept (nothing was deleted) but headings now carry a `«… (parallel release A/B of 2)»` qualifier and the in-body notes point at the suffixes.
- `worker/package-lock.json` root version was stale at `1.43.0`; synced forward through `1.77.0` so the lock no longer drifts from `worker/package.json`.
- Worker 1.77.0; agent 1.27.0 (userbot resilience merged from main). Numbering note: main's parallel branches claimed the 1.74.0/1.75.0/1.76.0 slots (Cycles 83–85), so this cycle ships as 1.77.0 / Cycle 86.

## [1.76.0] - 2026-12-29

### Cloudflare WARP as the MTProto intermediary bridge (Cycle 85)
- Live-fire bug #5: `/ubstatus` showed the truth — telethon available, API keys configured, but `proxyUsed=false` and stage stuck at connecting with `Cannot send requests while disconnected` on login. The VPS has no local bypass proxy and its direct path to Telegram DCs hangs. Per the owner's instruction («پل واسطه یوزربات خود کلودفلر باشه»), the deploy workflow now installs **Cloudflare WARP** on the VPS in **proxy mode** (local SOCKS/HTTP proxy on 127.0.0.1:40000 — no default-route or SSH changes), verifies Telegram reachability through it, and only then wires `SYLVIE_AGENT_PROXY=http://127.0.0.1:40000` into the agent env (explicit input/probe still win). Best-effort throughout: any failure leaves the previous direct/probe behavior untouched and logs a warning.
- Login robustness: jobs arriving mid-connect now wait out the connection window (`_wait_connected`, 20s) instead of failing instantly with Telethon's disconnected error; the Worker maps disconnected/not-connected failures to Persian retry guidance. Stale connect errors are cleared at each new attempt so `/ubstatus` never shows a previous attempt's error as current.
- Agent 1.27.0.

## [1.75.0] - 2026-12-29

### MTProto network resilience: proxy + bounded waits (Cycle 84)
- Live-fire bug #4: `/ublogin` timed out with a bare `TimeoutError:` — the module loaded, but the direct VPS→Telegram-DC connection hung past the 45s job budget with no visible state. Fixes: the Telethon client now rides the agent's existing bypass proxy (`SYLVIE_AGENT_PROXY`, host/port only — credentials never kept or reported; `telethon[socks]` installs python-socks in both the venv and system python), `connect()` runs under a 30s `asyncio.wait_for` with exponential-backoff retries on a fresh client, login calls are time-bounded (25s), and `_call` timeouts return a stage-tagged diagnostic instead of an empty futures error.
- `/ubstatus` now shows the live connection stage (connecting/connected/connect_failed with auto-retry) and whether MTProto egress uses the VPS proxy; the Worker maps timeout failures to actionable Persian guidance pointing at those lines.
- Agent 1.26.0.

## [1.74.0] - 2026-12-29

### Deploy sync completeness: userbot.py reaches the VPS (Cycle 83)
- Live-fire bug #3 («userbot unavailable» on `/ublogin`): `agent/userbot.py` was never in the deploy workflow's scp file list, so it never reached the VPS — every deploy since Cycle 80 ran an agent whose `import userbot` failed. The sync list now includes it (pinned by a pipeline needle), and the suites gained a deploy-completeness check.
- The agent's userbot manager no longer caches an import failure forever: it retries at most every 60s (a module healed by a later deploy recovers without a restart) and job errors carry the actual diagnostic (`No module named 'userbot'` etc.), which the Worker maps to Persian guidance.
- Agent 1.25.0. Lesson #3 recorded in `docs/cycle81-userbot-qa.md`: a new agent module must be added to the deploy sync list in the same commit, or the feature silently does not exist in production.

## [1.73.0] - 2026-12-29

### Userbot login bootstrap + venv interpreter fix (Cycle 82)
- Root-cause fix for «یوزربات جواب نمی‌دهد» after the first deploy, two stacked bugs: (1) Telethon was installed only into the agent venv while the systemd unit runs the agent with the system python, so the import always failed and the userbot stayed inert — the agent now re-execs once into the venv interpreter when present (loop-guarded by `SYLVIE_AGENT_REEXEC`, stdlib fallback intact), and the deploy workflow also installs Telethon system-wide (`--break-system-packages`) with a verify echo. (2) The first `/ublogin` could never work from Saved Messages: an unauthorized MTProto client receives no dialog events, so the bootstrap command itself was invisible. Login commands (`/ublogin`, `/ubcode`, `/ubpass`, `/ublogout`, `/ubstatus`) are now shared between surfaces via `handleUbLoginText80` — the bot PV (owner-only) drives the pre-login bootstrap, and the same commands keep working in Saved Messages after login. Before this fix, telling the user to «/ublogin در Saved Messages بفرستید» for the first login was wrong; the correct first step is the bot chat.
- Deploy diagnostics: the agent deploy now logs secret *presence* (never values) for `TELEGRAM_API_ID`/`TELEGRAM_API_HASH` and a warning when missing, so a misnamed secret is visible in the Actions log instead of silent inertness.
- Agent 1.24.0.

## [1.72.0] - 2026-12-29

### Userbot completeness pass (Cycle 83)
- **Inbound media over MTProto:** photos and voice/audio sent to the owner's account now reach the pipelines — the agent downloads the bytes (6 MiB cap, sealed poll transport) and the Worker feeds photos into the vision pipeline through a new raw-bytes adapter (`opts.photoBytes`, Bot API path untouched) and voice/audio into VPS Whisper via the existing blob+`stt` relay with the full `_meta` contract (voice-pref, reply mode, speaker/account scoping). Oversize or unsupported files answer with a clear Persian note instead of silence.
- **Group addressing parity:** userbot group messages trigger on @mention, on reply to the account's own message (agent-side `replyToOwner` from sent-message tracking), or on the same name-address rule the bot uses (`isSylvieAddressed`) — Cycle 80 required the @mention only.
- **Typing indicators ride the active transport:** all four `sendChatAction` sites go through `postChatAction80` (MTProto `userbot_action` jobs, coalesced per chat; Bot API otherwise). Media-by-URL sends skip the doomed Bot-API attempt on the userbot path and upload bytes through the account directly; the `userbot_file` payload cap rises to 6M base64 chars.
- **Polished surfaces (persona QA, `docs/cycle81-userbot-qa.md`):** login failures map to friendly Persian guidance (wrong/expired code, wrong 2FA password, flood, invalid API keys) instead of raw Telethon errors; `/ubstatus` leads with Persian labels and shows the numeric account id; `/vpsstatus` gained a userbot line with connection state and the next step.
- **Resilience:** Telethon client auto-sleeps through minor floods (`flood_sleep_threshold=30`) and retries connections (`connection_retries=5`).
- Agent 1.23.0. Telethon re-verified as the right dependency (★12k, active 2026; Pyrogram archived 2024).

## [1.71.0] - 2026-12-29

### Quiet-guest media pipelines + completion pass (Cycle 83)
Cycle 80 made the AI reply a quiet one-liner in groups; every
*other* long-running pipeline still posted its verbose task card
(TTS, image generation, web search, document ingest, vision,
voice/STT, VPS screenshot/browse). All of them now follow the
same quiet-guest contract in groups:

- One silent, `reply_to`-threaded, single-line placeholder
  («🗣 در حال تبدیل متن به گفتار صوتی…» — title kept verbatim,
  progress bar/checklist/caller re-quote gone), via a shared
  `taskCardHtml73({ compact: true })` + `progressCard81`.
- The audio/photo/document/voice **answer itself is still a normal
  audible, threaded message** — only the interim card is silent.
- `sendTelegramFileBytes` now tolerates explicit `null` opts
  (defense-in-depth; a dropped-opts caller can no longer throw).
- Fixed a Cycle 83 self-inflicted scope bug: a `groupExtras81`
  call inside `deliverCloudTtsFallback` referenced an out-of-scope
  `opts` — runtime ReferenceError swallowed by `catch {}`, silently
  downgrading keyless TTS to the error fallback. Caught by the
  handler-smoke suite (exit-code verified this time) and fixed by
  threading `groupOpts` through properly.
- `.env.example` added at the repo root: every allow-listed secret
  with placeholders and Persian/English comments — including the
  family pair `SYLVIE_OWNER_CHAT_ID` / `SYLVIE_MOTHER_CHAT_ID`
  (registered by the operator on 2026-12-29; the families's
  «پدر/مادر» policy goes live on the next Worker deploy).
- New handler-smoke coverage: group TTS placeholder is a single
  line, silent, threaded, carries no bar/checklist; PV contrast
  keeps the audible, thread-free placeholder; the audio answer
  still lands.
- Version 1.71.0.

Merged on top of Cycle 81 (userbot, 1.70.0): both cycles shared the
1.70.0 slot until this resolution; the userbot cycle keeps 1.70.0.
## [1.70.0] - 2026-12-29

### Sylvie is also a userbot (MTProto) (Cycle 81)
- Sylvie can now operate the owner's Telegram **account** next to the Bot API bot — same brain, same pipeline, second transport («با تمام قابلیت‌ها دقیقا همون ربات ولی یوزربات»). The agent (`agent/userbot.py`, Telethon, MIT) runs an optional MTProto client on its own thread; when `TELEGRAM_API_ID`/`TELEGRAM_API_HASH` secrets are present (written to the agent env by the deploy workflow, never logged), inbound account messages are serialized and piggybacked on the sealed agent poll (or POSTed to the sealed `/telegram/userbot-events` endpoint) and run through the exact same dispatch pipeline — screenshotting, browsing, voice, files, skills, everything.
- Safety rails are stricter than the bot's, since the sender is the owner himself: in private chats only the owner talking to himself (Saved Messages) can command the account; in groups/channels only messages that @mention the account trigger, and the account's own outgoing messages NEVER trigger (loop prevention). Login is interactive and owner-driven in the self-chat: `/ublogin <phone>` → `/ubcode <code>` → `/ubpass <password>` (2FA), `/ublogout`, `/ubstatus`. The MTProto session file stays on the VPS (0600, workspace `.userbot/`; the hardened unit gained the matching ReadWritePaths entry).
- Replies on the userbot path leave through the account: `sendMessage`/`editMessage`/`sendMessageWithKeyboard`/`editMessageWithKeyboard`/`deleteTelegramMessage` and file sends (`userbot_file`) route to the agent when the chat is being served from a userbot event (time-boxed, chat-scoped mark; a Bot API update in the same chat clears it — last surface wins). Bot API reply_markup keyboards are dropped on this transport (text still delivered). Flood-wait errors surface instead of looping.
- Agent 1.22.0. Without credentials or Telethon the feature is fully inert (status reports `available/configured=false` in the heartbeat; `/vpsstatus` unchanged). `SYLVIE_USERBOT=off` disables it outright.

## [1.69.0] - 2026-12-29

### Group replies overhauled: appearance, quality, latency (Cycle 80)
Group answers felt bad on all three axes at once — noisy 7-line
progress cards echoing the caller's own text, flickering
token-drip edits, and bare-acknowledgement answers. The pipeline
now treats a group as a shared room where the bot is a quiet
guest (research: GramIO UX patterns, Telegram streaming guidance,
open-source telegram bots with 429-free adaptive throttling):

- Groups send a **single quiet line** as the working placeholder
  («✨ دارم فکر می‌کنم… · 👤 نام · ⏱ ۱۲ ث») with the stop button —
  no progress bar, no checklist, no re-quoting the caller, and it
  goes out `reply_to_message_id`-threaded and **silent**
  (`disable_notification`).
- **No token-drip edits in groups.** The room sees only the
  one-line placeholder and, at the end, one clean edit with the
  complete answer (edits never ping). The placeholder keeps the
  reply thread, so the answer stays attached to the question it
  answers.
- Private chats keep streaming but now commit previews at ≥1s
  intervals and only when ≥80 new characters accumulated (the
  battle-tested upstream rule), instead of every ~850ms.
- Telegram **typing indicator now refreshes every 4s** until the
  answer lands (it previously died after ~5s, making long answers
  look hung); capped at ~80s and always stopped on finish.
- Streaming edits that return "message is not modified" are now
  accepted as-is instead of triggering a doomed duplicate edit.
- Answer-quality doctrine gained a hard rule: never answer with a
  bare acknowledgement alone («چشم»، «باشه») — the message must
  carry the substance of the answer.
- Copy pass for shared rooms: rate-limit reply is a friendly
  sentence, the all-providers-failed text no longer points
  strangers at the owner-only /doctor, and the father-absent
  notice is one line instead of four.
- New QA walkthrough doc (`docs/cycle80-group-qa.md`): live-fire
  findings, honest UI/UX complaints from two scripted walks
  (غلام حسین عسکری → UI, محمد جمشیدی → UX), the fix map, and an
  explicit list of what was deliberately not done (Bot API 9.3
  `sendMessageDraft` needs opt-in + live testing; group TTS/image
  cards stay detailed for now).
- Research credits: `THIRD_PARTY_NOTICES.md` (Cycle 80 design
  references).
## [1.68.0] - 2026-12-29

### Browser-launch hardening + never-stop screenshot recovery (Cycle 79)
- Root-cause fix for the reported live failure (`cannot create XDG_RUNTIME_DIR folder "/run/user/993/snap.chromium"`): the agent now mints a private 0700 `XDG_RUNTIME_DIR` for every child process instead of inheriting a systemd service environment that has none. `_scrubbed_env()` carries it; `run_shot`/`run_browse` now launch through the scrubbed env (they previously inherited the raw service env); the CDP browser, terminal jobs, pdftotext and the egress hook all share it. `voice_engine`'s child env got the same treatment.
- `find_browser()` now prefers non-snap Chrome/Chromium builds and deprioritizes snap builds/stubs (detected via realpath + stub sniffing) — snap chromium under a service user is the fragile path.
- Screenshot capture self-repairs once: when the failure shape says runtime-dir/sandbox, the agent recreates the runtime dir and retries.
- Never-stop UX (wired to the Cycle 78 self-heal ledger): a VPS browser crash is fingerprinted (`browser_error` family; browser timeouts no longer misclassify as provider timeouts), the photo is still delivered through the online ladder instead of sending a bare link, and the user is told plainly — «ثبتش کردم و خودم دارم ترمیمش می‌کنم 🧠» — while raw chromium stderr is never shown in chat. Stubborn browser signatures now escalate after 2 tries.
- Agent 1.21.0. Agent unit tests now assert the XDG_RUNTIME_DIR env on shot launches.


## [1.67.0] - 2026-12-29

### Autonomous self-healing + self-learning (Cycle 78)
- Sylvie now watches herself: every WARN/ERROR event, diag code and provider failure is fingerprinted (Sentry-style grouping: normalize → hash) into a persistent KV ledger. When a signature repeats, a MAPE-K loop (Monitor–Analyze–Plan–Execute over Knowledge) probes her own health — open circuits, KV state, quarantine counters, recent diag codes — classifies the failure family, and applies a safe remediation **without asking**: reset stale provider circuits, learn per-provider timeout multipliers (gradient-style, bounded ×0.7–2.0, decaying back when healthy), purge a poisoned proxy cache, prune quarantine fingerprints, clear poisoned diag counters.
- Learning is outcome-driven: a tabular bandit scores each action per failure family; 15 minutes after an action the loop judges whether the signature stopped (worked) and updates the scores. Every incident becomes a lesson (`/selfheal` shows signatures, learned multipliers and recent lessons; `/selfheal run` triggers the top signature now). Actions are rate-limited, kill-switchable (`SYLVIE_SELF_HEAL=off`), and can never touch user memory/knowledge stores.
- Escalation instead of blindness: a signature that survives two remediations is drafted automatically into the owner's proposal queue with the full diagnosis and the owner is pinged — runtime self-repair is autonomous, but rewriting the deployed bundle still requires the owner's one-tap review (no silent production code changes).
- Storage is engineered small and fast: the ledger is dictionary-interned (signature text stored once), capped (140 signatures / 40 lessons), and gzipped in KV when smaller — a few KB total, lossless round-trip. `/doctor` surfaces hot signatures and the self-heal status.


## [1.66.0] - 2026-12-29

### Polite-colloquial Persian register (Cycle 77)
- Sylvie now speaks Persian the way a courteous native speaker talks (محاوره‌ای ملایم, mild colloquial): contracted spoken verbs (می‌خوام، می‌شه، نمی‌ریم), object marker رو, اون/اگه/واسه, attached copula (خوبه، خونه‌ست), همیشه با خطاب شما — no bookish رسمی stiffness, no street slang, no تو-forms. Formal/official requests (نامه رسمی، خواهشمند است…) keep the formal register (mirroring rule), and a kill-switch exists: `SYLVIE_FA_STYLE=off` (or `normalize` for orthography-only) via Secrets; `/doctor` shows the active register.
- Algorithmic, not just prompting: a new register engine (`worker/sylvie/persian.js`) normalizes orthography (ی/ک, ZWNJ joins, tanvin), applies 592 formal→spoken verb/word mappings adapted from the MIT-licensed persian-colloquial-skill project, rewrites را→رو and predicative است→ـه/‌ست, and leaves HTML tags, code, URLs and quotes untouched. Applied to the final AI reply (chat display, memory and auto voice-reply share the styled text) and to streamed placeholder edits so the register never flips mid-reply.
- Doctrine upgraded: the answer-quality guidance now teaches the register explicitly (with the Finglish-mirroring clause).
- Speech shaping: TTS text now normalizes Persian orthography and spells numbers out as spoken words (دوازده و سی، پنجاه درصد، هزار و دویست تومان) so Piper/Google voices pronounce natural numbers instead of digit strings.

## [1.65.0] - 2026-12-29

### Hardening of the Cycle 76 voice path (merge follow-up)
Cycle 76 (media speed + quality, cloud-first STT with a Persian
language lock, video/audio-document routing, right-sized vision,
parallel TTS segments) rewrote the voice pipeline and dropped two
links in the Cycle 67/75 chain. Restored and verified:

- The VPS Whisper `stt` job's `_meta` carries the per-user
  `accountKey` again — without it, every group member's transcribed
  voice turns pooled into the group bucket and Cycle 75's
  per-user conversation/memory isolation silently vanished for
  voice. (The API entry points always passed `accountKey`;
  the drop was inside the job meta.)
- The cloud fallback's sensitive-gate branch now reports the turn
  as handled (`return true`). It previously returned `undefined`,
  which made the new cloud-first flow fall through to the VPS
  lane after already deferring the non-owner — the gate would
  fire twice (duplicate refusal cards) instead of once.
- Removed a duplicated `accountKey` property in the fallback's
  AI-pipeline call options.
- The message-site voice/video/audio-document call sites, the
  privacy-mode lane order (local-first under SYLVIE_PRIVACY_MODE)
  and the Persian-lock prompt are unchanged.
- Version bumped to 1.65.0.

## [1.64.0] - 2026-12-29

### Media speed + quality overhaul (Cycle 76)
- **Voice notes in (STT):** the cloud Whisper lane (Groq LPU, ~1–2s for a short clip) now runs first outside privacy mode, with the local VPS whisper.cpp as automatic fallback — previously every voice note waited for the agent poll plus CPU inference. The cloud form also locks `language=fa` with a Persian context prompt, ending the mis-transcriptions from auto-detection.
- **Videos finally work:** regular videos (and audio files sent as documents) are routed to the speech pipeline and transcribed — before, videos were silently dropped and audio documents fed binary bytes to the text extractor.
- **Photos in (vision):** Telegram's right-sized variant (smallest with a ≥1280px side) is sent instead of the multi-MB original — same analysis detail, ~10× faster upload; the model now honors `GEMINI_VISION_MODEL`/`GEMINI_MODEL` with a lite-lane retry, sends the real mime type (png/webp/gif), and answers in the caption's language.
- **Voice out (TTS):** cloud fallback segments are fetched in parallel instead of sequentially, and auto voice-replies skip answers longer than 1500 chars (minutes of speech nobody asked to hear at full length).
- **Generated images:** the slow tail is hedged — parallel downloads race the base URL, its no-enhance variant, and a fresh seed; the first valid image uploads exactly once. Worst case drops from ~3 minutes of serial timeouts to one 60s race.
- Agent 1.20.0: default job poll interval 3s → 1.2s, so VPS TTS/STT jobs start sooner.

## [1.63.0] - 2026-12-29

### Merge of Cycle 75 (per-user account scopes) into the Cycle 67-refinement merge
- Merged the parallel main-line Cycle 75 (in groups, memory,
  knowledge, skills, mode, voice prefs and pending state are
  scoped per user — user-id account keys, PV unchanged). The
  merge keeps every Cycle 67 guarantee: the account key and the
  role tag ride together (`accountKey` for state scoping,
  `speakerId` for the «پدر»/«مادر» role tags), voice/STT jobs
  carry both, and per-user group budgets still apply.
- Version collision resolved again: main had shipped the
  per-user-scopes work as 1.62.0, which this branch had already
  claimed for itself; this merged tag is 1.63.0 (the two parallel 1.62.0 releases in
  this file are tagged «… — Cycle 74 merge (parallel release A of 2)»
  and «… — Cycle 75 per-user accounts (parallel release B of 2)»).

## [1.62.0] - 2026-12-29 — Cycle 74 merge (parallel release A of 2)
- Merged the parallel main-line Cycle 74 (waiting psychology:
  staged thinking card with a live elapsed ticker, concrete
  retry waits, Hick-trimmed main keyboard with the primary
  skills foregrounded) into the «سیاست پدر» refinement branch.
  The merge kept the family/name-call policy intact: guest
  read-only keyboards unchanged, primary-skill foregrounding
  applies to family members, and sensitive surfaces stay
  owner-only on the user id everywhere.
- Version collision resolved again: both lines claimed 1.61.0
  (Cycle 74 on main; the Cycle-67 refinement merge here); this
  merged tag is 1.62.0. The two parallel (separate) 1.61.0 releases
  in this file are tagged «… — Cycle 67 refinements × Cycles 68–73 merge (parallel release A of 2)»
  and «… — Cycle 74 UX psychology pass (parallel release B of 2)».

## [1.61.0] - 2026-12-29 — Cycle 67 refinements × Cycles 68–73 merge (parallel release A of 2)
- This release merges the «سیاست پدر» refinement branch (name-call
  groups, «مادر» role, privileged natural-intent interception,
  polite-notice bugfix) with the parallel main-line work
  (Cycles 68–73: /proxy harvest v2/v3 + staging/deep handshake
  verification, answer-quality doctrine and TTFT budgets, the
  self-hosted Piper/whisper voice stack, professional task cards
  with a stop button, and the Cycle 73 user-gated sensitive
  commands). Where the two lines diverged on policy, this tag
  documents the resolved behavior:
  - **Private chats: family only** — owner
    (SYLVIE_OWNER_CHAT_ID) and the wife (SYLVIE_MOTHER_CHAT_ID,
    «مادر») get the private chat; everyone else gets the
    polite rate-limited refusal. (Cycle 73's silent drop for
    non-owners would have also dropped the mother; the family
    model is kept per the owner's 2026-12-29 directive.)
  - **Groups: Sylvie answers ONLY when addressed by name** —
    text/caption containing «سیلوی» (Persian/Arabic ی/ي and
    ک/ك normalized, Latin Sylvie/Sylvi/Sylvia) or an explicit
    slash command — AND the father is present (presence ledger +
    probe, unchanged from Cycle 67). Unaddressed chatter,
    including the father's, gets complete silence; the rule runs
    before presence probing. Replies to the bot are deliberately
    NOT addresses (name-call only, per the directive). (Cycle 73
    briefly made groups fully open; superseded by the directive.)
  - **Sensitive matters: owner-only on the USER id** — typed and
    natural-intent commands (/clear, /export, /skill godmode),
    the godmode persona, owner-only callbacks, and the
    deterministic text/voice gate all defer everyone except the
    owner — including the mother (family ≠ owner) — with the
    father-only notice; the owner may run them from his groups too
    (Cycle 73 user-gate, kept).
  - **Voice (STT) transcripts pass the same sensitive gate** before
    the provider — a spoken sensitive request from a non-owner is
    deferred just like a typed one, on both the VPS Whisper and the
    cloud fallback paths.
  - **Task cards (Cycle 73) are kept**: unified progress cards for
    long-running operations with a live stop button (requester or
    owner), per-user AI rate keys in groups; media pipelines,
    STT/TTS and the voice control panel (Cycle 71–73) are unchanged.
  - Version collision resolved: the Cycle 67 refinement branch had
    claimed 1.53.0, which the main line already used for the
    Cycle 68 /proxy work; this merged tag is 1.61.0.
- Version bumped to 1.61.0.

### Contents of the merged Cycle 67 refinement branch (originally drafted as 1.53.0)

#### Changed
- Cycle 67 refinements requested by the owner after review:
  - **Groups: Sylvie now answers ONLY when she is addressed by
    name.** A group message is answered iff the text/caption
    contains «سیلوی» (Persian, Arabic ی/ي normalized, or the
    Latin forms «Sylvie», «Sylvi», «Sylvia») or is an explicit
    slash command (an unambiguous summons); look-alikes such as
    «سیلور» never trigger her, and voice/media without an
    addressing caption get complete silence (STT is not called).
    Unaddressed chatter — including the father's own — gets
    absolute silence; the rule applies before presence probing
    or any work, so groups stay quiet by default. Note: the
    documented behavior is name-call only; replies to the bot's
    own messages are intentionally NOT treated as addresses.
  - **The mother role («مادر»).** When SYLVIE_MOTHER_CHAT_ID is
    set (the owner's wife), she gets the same private-chat access
    as the owner, is greeted as «مادر» (own /start greeting,
    family control keyboard) and is tagged as the mother in the
    system prompt. Sensitive matters remain owner-only — the
    mother is family, not the owner (her sensitive taps/requests
    are deferred to the father). The private refusal notice now
    speaks for the whole family («پدر و مادر»).
  - **Group members' forwarded/bot buttons can no longer flip
    owner-only state** — the callback gate blocks uncensored /
    strict mode keys, the godmode skill button, /clear, /export,
    the memory/knowledge wipe callbacks and guard toggles for
    non-owners. The message gate additionally refuses the typed
    equivalents (/clear, /export, /skill godmode), and the
    natural-intent layer's privileged rewrites («خروجی چت» →
    /export …) from non-owners are intercepted before dispatch —
    previously a guest typing «سیلوی خروجی چت» could dump the
    group's chat history to the group. Found and fixed in review.
  - **Owner-only typed commands in father-present groups now
    need naming too** — addressed naturally: the gate identifies
    privileged natural-intent rewrites and blocks them for
    non-owners with the father-only notice.
- **Bugfix (user-visible):** the Cycle 67 polite notices
  (father-absent / private-refusal / sensitive) shipped with
  literal «\n» two-character sequences in the message text
  instead of line breaks — the notices now render as real
  multi-line messages.

#### Added
- `SYLVIE_MOTHER_CHAT_ID` wiring end-to-end: worker gate
  (family private access + «مادر» addressing everywhere),
  deploy workflow passes it (and SYLVIE_OWNER_CHAT_ID, which was
  previously MASTER_ENV-only) to the Worker as a secret, the
  deploy + test gates now run the access-policy suite, and
  wrangler.toml documents both. The IDs themselves are NOT
  committed — set them as GitHub secrets (Settings → Secrets →
  Actions) or inside MASTER_ENV.
- /doctor shows the mother-addressing state and the name-call
  group rule.
- README/CHANGELOG updated; version bumped to 1.53.0.

## [1.62.0] - 2026-12-29 — Cycle 75 per-user accounts (parallel release B of 2)
- Every person who talks to Sylvie — PV or group — now has their own account scope keyed by user id: conversation history, long-term memory, learned knowledge, sticky skills/panels, processing mode, voice preferences and pending confirmations are all per-person. Nothing pools under the group chat or the owner anymore.
- What a member connects (documents, links, /remember facts, voice notes, photos) lands in their own memory/knowledge, and their provider context never contains another member's turns.
- In PV the account key equals the chat id, so owner behavior is unchanged; anonymous group posters without a user id fall back to a chat bucket (still not the owner's).

## [1.61.0] - 2026-12-29 — Cycle 74 UX psychology pass (parallel release B of 2)
- Staged thinking card: the AI placeholder now walks a visible checklist (درک درخواست → بازیابی حافظه و زمینه → تولید پاسخ) with a live elapsed ticker every 4s until the first token — waiting psychology (Maister): explained, occupied waits feel shorter and fairer than silent ones. The /proxy cold-harvest placeholder ticks elapsed seconds the same way.
- Concrete waits: the rate-limit reply states the exact seconds until the next slot frees; the all-providers failure ending gives a concrete recovery path (retry, then /doctor) instead of a dead end.
- Main keyboard Hick's-law trim: only the four primary skills (عمومی، سریع، کد، پژوهش) sit on the first screen, plus the active skill when outside primaries; every other preset stays one tap away under «همهٔ مهارت‌ها».

## [1.60.0] - 2026-12-29

### Professional task cards + access model (Cycle 73)
- Unified task-card UI for every long-running operation (AI thinking, screenshots, web search, image/TTS/vision/STT/document pipelines): bold title, blockquoted request, requester label in groups, segmented progress bar with Persian digits/duration, checklist steps and an expandable «جزئیات فنی» blockquote. Final completion swaps the card for the clean result.
- AI pipeline placeholder becomes the thinking card with a live ⏹ توقف button: requester (or owner) can cancel mid-stream; the card settles into a «متوقف شد» state and no provider failover/billing continues.
- Access model (owner directive): in private chats only the owner may talk to the bot (others silently ignored, callbacks included); in groups everyone may chat, with per-user AI rate budgets, while sensitive commands gate on the USER — owner-only everywhere, including groups.

## [1.59.0] - 2026-12-29

### /proxy reply minimalism (Cycle 72)
- Primary reply text is now a single short general line; the per-item text wall, stats line and footer prose are gone (owner directive). Only the glass inline connect buttons (with flags/pings) carry the list.
- Detailed lines remain only in the emergency fallback text used if buttons fail to send.

## [1.58.0] - 2026-12-29

### /proxy sends instantly (Cycle 71)
- Immediate feedback: typing indicator + a clear «در حال گرفتن و تست» placeholder land the moment /proxy is asked; the final reply edits that same message in place (with clean fallbacks, no orphan messages).
- Stale-while-revalidate: a cache younger than 1h is served instantly while a background harvest refreshes it — no more full upstream wait on cache expiry. Cold cache and explicit `fresh` still harvest behind the placeholder.
- Harvest concurrency: fallback list sources fetch in parallel and run concurrently with the channel pagination, cutting cold-harvest wall time.

## [1.57.0] - 2026-12-29

### /proxy reply: no source credit
- Removed the channel/source credit line from the proxy reply entirely (owner directive). It also removes the giant Telegram channel preview card that the t.me URL used to attach to every /proxy message.

## [1.56.0] - 2026-12-28

### Added (Self-hosted Voice Stack: Piper TTS + whisper.cpp STT, Worker 1.56.0; agent 1.19.0)
- Self-hosted VPS Piper neural TTS (`agent/voice_engine.py`, `worker/sylvie/voice.js`) producing native OGG/Opus voice bubbles (`sendVoice`) for Persian (`fa_IR-mana-medium`, `fa_IR-gyro-medium`, `fa_IR-amir-medium`, `fa_IR-ganji_adabi-medium`) and English (`en_US-hfc_female-medium`, `en_US-ryan-medium`) plus ffmpeg pitch-shifted `gyro-female`.
- Self-hosted VPS `whisper.cpp` / `pywhispercpp` (`ggml-small-q5_1.bin` default) transcription for incoming Telegram `voice`, `audio`, and `video_note` messages, with chunked SHA-256-verified `/agent/blob/<id>?chunk=N` relay for payloads >350 KB base64.
- `/voice` inline control panel (`auto` / `on` / `off` reply modes, speaker & speed selector, VPS readiness status, owner-gated `/voice download`), plus natural-language «با ویس جواب بده …» spoken AI replies and `/tts` with automatic Pollinations/Google/Groq cloud fallbacks when the VPS speech stack is offline.
- `deploy-agent.yml` proxy-aware, RAM/disk-guarded installer for `ffmpeg`, `espeak-ng`, `/opt/sylvie-agent/venv` (`piper-tts` + `pywhispercpp` / optional `whisper-cli`), and default voice/STT models.

## [1.55.0] - 2026-12-28

### Response velocity + answer quality (Cycle 70)
- Adaptive provider budgets: per-lane connect/first-token timeouts derived from an observed TTFT EWMA (was a fixed 11s connect) — hung primaries now fail over in seconds, and the stream has a first-token watchdog.
- Gemini lane streams over SSE like every other provider (was: placeholder until the full generation landed). Unified stream consumer with shared edit throttling, TTFT recording and /tts-leak handling.
- Parallel preflight: memory recall, learned-knowledge recall and owner rules now load concurrently; the thinking placeholder is sent at pipeline entry; storing the user turn no longer blocks the first token.
- Generation shaping by mode+skill: temperature/max_tokens (fast 0.5/2048, qa 0.45, default 4096, long-form skills + uncensored 8192) — tighter, quicker answers without truncating deep work.
- Prompt diet: auto-routed registry skill bodies capped at 6k chars (explicit/sticky keep 12k).
- Answer quality doctrine on every turn: answer-first structure, length matched to the ask, honesty over fluency (never invent sources), natural Persian without translationese, clean endings.

## [1.54.0] - 2026-12-28

### MTProto proxy harvest v3 — buttons, diversity, deadlines memory
- Inline connect buttons (tg://proxy deep links) replace link-soup text; graceful HTML fallback when buttons fail.
- Fake-TLS fronting domains surface in replies (🛡SNI from the ee… secret suffix).
- Display diversification: at most 2 per server and 2 per /24-or-domain group so one dead subnet can't wipe the list.
- Ping smoothing across harvests (EWMA with the previous cache) for stabler ranking; dead candidates remembered 6h (KV) and skipped on later harvests.
- Two-wave probing (48 → up to 96) when the first wave finds <12 live proxies; single-flight harvest sharing; 60s/chat forced-refresh cooldown.
- Reply stats line (checked / alive / handshake-verified) and cache key v4.

## [1.53.0] - 2026-12-29

### Added
- Cycle 68: professionalized /proxy validation and ranking
  (Worker 1.53.0; agent unchanged). Stage-2 deep verification:
  plain-secret candidates now run a real MTProto obfuscated2
  handshake probe (core.telegram.org transport-obfuscation spec;
  algorithm cross-checked against 9seconds/mtg and its snapshot
  vector) — the client hello is constructed so a compliant
  server derives its recv cipher from the wire key region, and
  the dddddddd marker must verify in BOTH directions before an
  item earns the ✅MTProto badge. fake-TLS (dd…/ee…) secrets keep
  the TCP-ping verdict (verified=null, never penalized), and a
  failed handshake never hides an item by itself. Ranking is now
  scored: measured ping + freshness penalty per harvest slot
  (channel newest-first) − bonus for handshake-verified items.
  Replies gain country flags (one batch ip-api lookup, skipped
  in privacy mode, graceful on failure), Persian speed labels
  (⚡عالی/خوب/متوسط/کند), the verified badge, and a cache-age
  footer (🕒). `/proxy fresh` (and «پروکسی تازه بده») bypasses
  the 10-minute cache; `/proxy <N>` shows N results (4..15).
  Covered by pipeline crypto round-trip tests through WebCrypto
  (server decrypt + reply decrypt + wrong-secret rejection),
  secret-classification units, scoring/label/flag units, and
  handler-smoke updates (flags, age footer, fresh re-harvest);
  all suites green, wrangler dry-run OK.

## [1.52.0] - 2026-12-29 — Cycle 67 ProxyMTProto harvest (parallel release A of 2)

### Added
- Cycle 67: /proxy now harvests the ProxyMTProto channel first
  (Worker 1.52.0; agent unchanged). The channel's public preview
  (t.me/s/ProxyMTProto, posts every ~30 minutes) is fetched via
  the SSRF-guarded netguard, entity-unescaped (&amp; in hrefs),
  and every tg:// / t.me/proxy Connect link is extracted —
  links are authoritative (post text fields sometimes say
  "Unknown" or a different server). Up to 3 preview pages are
  walked newest-first via the ?before= post-id cursor; then the
  Cycle-66 GitHub lists fill any remaining probe budget, so the
  feature degrades gracefully if the preview is ever blocked.
  Parser hardening from real channel data: trailing-dot
  hostnames normalized (web.my-miner.info. -> web.my-miner.info),
  base64url secrets kept byte-exact (case-sensitive; JdCQ !=
  jdCQ), fragment/trailing-punctuation stripped before strict
  field validation. The reply credits the channel
  (📣 t.me/ProxyMTProto) when channel items are shown. Cache
  key bumped to v2. Covered by pipeline parser unit tests
  (entities, trailing dot, secret case, pagination cursor) and
  a handler-smoke block (channel pages + fallback lists +
  cache no-refetch); all suites green.

## [1.51.0] - 2026-12-29

### Added
- Cycle 66: one-tap Telegram MTProto proxies (Worker 1.51.0;
  agent unchanged). Saying «پروکسی بده» (and similar Persian/
  Arabic/English phrasings: پراکسی بده، پروکسی تلگرام خفن بده،
  «پروکسی سریع میخوام», "telegram proxy", "give me a fast
  proxy"…) now routes through the natural-intent layer to the
  new `/proxy` command, which harvests the community-maintained
  tgmtproxy + kort0881-verified MTProto lists, strictly parses
  and dedupes tg:// links (hostnames/IPs, valid ports, hex or
  base64url secrets; junk lines dropped), TCP-pings up to 48
  candidates from the edge via cloudflare:sockets (2s timeout,
  graceful degradation where sockets are unavailable), and
  replies with the fastest alive proxies as one-tap
  `tg://proxy` links ranked by measured ping. Results cache in
  KV + isolate memo for 10 minutes so repeat asks are instant.
  Honesty notes in the reply: ping is measured edge->proxy (not
  the user's last mile) and free proxies expire quickly — ask
  again any time. List fetches carry no user data, so privacy
  mode does not refuse them. Bot menu 88/100. Covered by
  intent-routing tests (10 phrasings + conversational
  exclusions) and a handler-smoke block (fixture lists with
  junk/dupes, cache no-refetch assertion, zero provider calls).

## [1.52.0] - 2026-12-28 — Cycle 67 «سیاست پدر» access policy (parallel release B of 2)

### Added
- Cycle 67: owner-presence-aware access policy «سیاست پدر»
  (Worker 1.52.0, agent unchanged). Sylvie now addresses the
  operator as «پدر» everywhere (system prompt with a per-turn
  speaker tag, the `/start` greeting, and the fallback خطاب
  rule when no owner id is configured). The access model is
  enforced deterministically before any heavy work:
  private chats answer ONLY the owner (strangers get one
  polite, rate-limited refusal; the AI is never called);
  groups answer everyone ONLY WHILE the owner is present —
  presence is detected by (1) the owner's own messages
  (authoritative, pins the ledger), (2) a durable KV/DO
  presence ledger with isolate caching, (3) a Telegram probe
  (getChatMember, with getChatAdministrators as the tiebreaker;
  an explicit "member not found" is treated as absent, while
  PARTICIPANT_ID_INVALID is treated as ambiguous per the
  December 2026 alta-bankruptcy incident; failures fail closed),
  and (4) real-time chat_member webhook updates (now in
  allowed_updates) that flip the ledger without any probe;
  when the owner is absent the bot stays silent and says, once
  per 15 minutes per chat, that it does not operate in groups
  where its father is absent; channels are silent for
  non-owners (nothing is ever broadcast). Sensitive matters —
  bot behavior/rules/modes, secrets and keys, the VPS/agent
  bridge, memory/knowledge wipes, the proposal queue, skill
  administration, self-deploy — are answered ONLY for the
  owner, even inside an owner-present group (deterministic
  classifier gates text and captions, before the provider,
  plus an in-context guest tag for the model); everyone else
  is politely deferred to the father. Owner-only surfaces
  (/term, /selfrule, /propose, /vps*, admin callbacks, inline
  queries) remain owner-gated as before, now also behind the
  presence/identity layers. Operator UX: /doctor shows the
  policy state and presence-store kind, /start greets the
  owner as «پدر», and guests get a compact read-only
  keyboard instead of the owner's control surface. Speed: refused traffic does
  zero provider/store work, owner activity skips the probe,
  probe results are cached (5 min present / 45 s absent /
  30 s failure), and memory/knowledge/owner-rule store reads
  now run concurrently (one store round-trip instead of three).
  Design adapted from grammY's chat-members plugin and aiogram's
  getChatMember guidance (both MIT) and Bot API docs; no
  third-party code vendored — reimplemented with plain Bot API
  calls in worker/sylvie/access.js. Requires SYLVIE_OWNER_CHAT_ID
  to enable (unset = previous zero-config behavior); for
  presence detection via plain messages leave BotFather
  Group Privacy OFF, or make the bot a group admin (then
  chat_member events track joins/leaves in real time). Covered
  by 31 new unit + mocked end-to-end access-policy tests
  (test/test_access_policy.mjs) and a wiring bump of the
  pinned RELEASE_VERSION audit to 1.52.0. Guest-facing UX was
  tightened end-to-end as well: guests get a compact read-only
  keyboard (no mode/godmode/skill-pin buttons) on /start and
  in the «🔙 منوی اصلی» callback, and the uncensored/strict
  mode keys and the godmode skill button are hard-blocked at
  the callback site for non-owners (even from a forwarded
  message's keyboard in another chat) — every guest surface
  matches the «امور حساس فقط با اجازهٔ پدر» rule. Follow-up
  hardening in the same cycle: /help and the «جعبه‌ابزار»
  menu are pinned under Telegram's 4096-char hard limit
  (a new CI guard fails loudly instead of the menu dying
  silently in production); the disabled-skills/skill-state
  KV reads run concurrently on both the message and
  callback paths, and a transient KV failure no longer
  poisons the per-isolate load memo (next update retries);
  the getChatMember "ok but unknown result shape" case now
  falls through to the administrators tiebreaker instead of
  being trusted blindly; service messages (joins/leaves/
  pins) are fully silent even in father-absent groups;
  and /start + the «🔙 منوی اصلی» callback greet guests
  contextually («در گروهی که پدرم حضور دارد می‌توانم
  کمکتان کنم») instead of leaking the owner-only «پدر»
  address. The voice path is hardened too: a guest's voice
  transcript passes the same deterministic sensitive gate
  before the provider is called (test 13c), so speech
  cannot smuggle an owner-authority request past it. Guest
  surfaces are fully role-aware end-to-end: guest keyboards
  are compact and read-only; the uncensored/strict mode keys,
  the godmode skill button and the memory/data/preference
  actions (/clear, /export, the memory/knowledge wipe callbacks
  and the guard toggles) are hard-blocked at the callback site
  (test 13d/13e/13f) and the matching typed commands
  (including «/skill godmode») are refused for guests before
  any state change, so a forwarded old keyboard cannot be
  weaponized to wipe the shared group memory or dump chat
  history publicly. The godmode persona is owner-exclusive
  end-to-end: guests can never receive it via the sticky pin,
  a one-shot («/godmode …») or keyword auto-route — their
  turns degrade to «general» and their content question is
  still answered normally (test 13g).

## [1.50.0] - 2026-12-28

### Added
- Cycle 65: professionalized egress manager (Worker 1.50.0,
  agent 1.18.0). Score-based candidate selection with EWMA
  latency (fastest healthy exit wins, failures penalized);
  jittered rotation cadence (-20%/+25%) so the 5-minute rhythm is
  not itself a fingerprint; per-host sticky pinning for two
  rotation windows so a target never sees its IP flip mid-flow
  (pins drop instantly on quarantine). Pentest class gains smart
  triggers like Telegram's: block signals (403/429/407, captcha,
  rate-limit, access-denied) rotate immediately, and two
  consecutive job failures rotate early instead of waiting out
  the timer. Transparent proxies are rejected: a candidate whose
  probed IP equals the VPS direct IP provides no rotation and
  fails the health gate. Native SOCKS5 support in the stdlib
  opener (RFC 1928 handshake, user/pass auth, domain or IP
  CONNECT) for probe/fetch traffic, `--proxy-server` passthrough
  for Chromium, and `all_proxy` env for terminal jobs; SOCKS4 is
  rejected loudly rather than silently bypassed. Optional
  auto-pool (`SYLVIE_EGRESS_AUTOPOOL_URLS`, off by default;
  `default` uses the maintained proxifly HTTP/SOCKS5 lists):
  untrusted list content is parsed strictly (ip:port or
  scheme://ip:port only), every candidate passes the same probe
  + suspicion gate, probing is capped and throttled, and manual
  `/egress harvest` bypasses the throttle. Observability:
  rotation counter, last-rotation reason (timer/block/fail/
  smart/manual), next-rotation countdown, pin and quarantine
  counts in the status line (heartbeat slice widened to 240).
  27 new agent unit checks (jitter bounds, scoring/EWMA,
  transparent rejection, pinning, quarantine pin-drop, block
  signals, strict list parsing, harvest caps, scripted-socket
  SOCKS5 handshakes) plus handler-smoke harvest/heartbeat
  coverage; all suites green.

## [1.49.0] - 2026-12-28

### Added
- Cycle 64: rotating egress identity (Worker 1.49.0, agent 1.17.0).
  The VPS agent gains an egress manager: pentest-class jobs
  (browse/shot/browser/term/cron/feedwatch/pdf) rotate their exit
  IP every 5 minutes (`SYLVIE_EGRESS_ROTATE_SEC`, clamped 60..3600);
  Telegram-class jobs keep a stable identity and rotate only on
  smart triggers (HTTP 403/429/407 or rate-limit text, >=3
  consecutive failures, or a manual request) — never on a timer.
  The sealed Worker<->agent bridge is never rotated. Mechanisms,
  first configured wins: `SYLVIE_EGRESS_PROXIES` proxy pool,
  `SYLVIE_EGRESS_TOR_CONTROL` Tor NEWNYM, or
  `SYLVIE_EGRESS_ROTATE_CMD` operator hook (e.g. WireGuard config
  switching); with none set, egress stays the VPS direct IP and the
  status line says so. Health gate: candidates must pass a live
  probe (`SYLVIE_EGRESS_PROBE_URL`), be public unicast, avoid
  `SYLVIE_EGRESS_BLOCK_IPS`, and carry no tor/vpn/proxy/abuse
  reverse-DNS markers; two consecutive probe failures quarantine a
  candidate. Chromium jobs (browse/shot/CDP browser) receive
  `--proxy-server`, terminal jobs inherit proxy env vars, and a
  running browser relaunches after rotation. New `/egress`
  command (status / rotate / rotate telegram / probe) and the
  egress state in `/vpsstatus`, which also states honestly that
  Worker-direct egress IPs are Cloudflare-shared and cannot be
  selected or rotated by Worker code. Bot menu 87/100.

## [1.48.0] - 2026-12-28

### Added
- Cycle 63: security toolkit v3 (Worker 1.48.0; agent unchanged).
  New `/dnscheck` DNS posture audit over DNS-over-HTTPS (SPF tiers
  incl. duplicate-record invalidity, DMARC policy strength, CAA,
  DNSSEC AD flag, dangling-CNAME takeover hints; refused in privacy
  mode since DoH leaks the queried domain). `/headers` now renders
  the redirect chain with https->http downgrade and multi-domain
  detection (netguard returns bounded `hops`). `/jwt` v3 flags
  embedded-key injection headers (jwk/jku/x5u/x5c) and kid-as-URL.
  `/hashid` v3 recognizes WPA PMKID/EAPOL (hc22000), NetNTLMv1
  (5500), LDAP {SSHA256}/{SSHA512}/{SMD5}, ULID shapes, and surfaces
  UUID version. `/secretscan` grows to 22 rules (Anthropic, Discord
  webhook/bot, Azure connection strings, GitLab, Hugging Face,
  Vault, Age keys, Pulumi). `/codescan` grows to 23 rules
  (localStorage secrets, curl|bash pipe-to-shell, PHP unserialize,
  Node createHash('md5') weak-hash coverage). `/passaudit` gains a
  tier-2 common-password list and full keyboard-row walks.
  `/attack` KB grows 43 -> 59 techniques. `/url` v2 flags brand
  names hiding in subdomains, phishing-prone TLDs, and raw non-Latin
  host homoglyphs. Catalog 82 (bot menu 86/100).

## [1.47.0] - 2026-12-28

### Added
- Cycle 62: professionalized defensive security toolkit (Worker
  1.47.0; agent unchanged at 1.16.0). New `/cookies` audit
  (Secure/HttpOnly/SameSite/__Host-/__Secure- prefix rules; cookie
  values never shown). `/headers` now penalizes CSP wildcards and
  enforces cookie prefix rules with a capped cookie deduction.
  `/jwt` v2: duplicate-JSON-key (parser-differential) detection via
  raw-text scan, `crit` header, future-`iat`, non-numeric `exp`,
  `nbf > exp`, long-lifetime warnings, plus structured
  `iss`/`aud`/lifetime claims surfaced in chat. `/passaudit` v2:
  common word hiding behind glued digits/symbols, repeated-chunk and
  8-digit date-run penalties, reversed keyboard walks, short-length
  score caps. `/hashid` v2: NetNTLMv2 (hashcat 5600) and Kerberos
  TGS/AS-REP (19600/19800/18200) recognized before the dump-prefix
  peel; 40-hex gains the MySQL 4.1 candidate. `/secretscan` v2:
  OpenAI/PyPI/Bearer-header rules and span-overlap dedupe (specific
  rule wins over generic-assignment). `/codescan` v2:
  dangerouslySetInnerHTML, string-form setTimeout/setInterval,
  child_process `shell:true`, JWT alg-none acceptance, Python
  `random` used for secrets. `/attack` KB grows 28 -> 43 techniques
  (DNS C2, AiTM, Kerberoast-adjacent SAM theft, DDoS, cryptomining,
  port scanning, sudo abuse, ...) with occurrence-weighted scoring.

## [1.46.0] - 2026-12-28

### Added
- Cycle 61: crypto performance + metadata reduction (no protocol
  break — wire format unchanged). JS: secret-keyed derivation/digest
  caches (flat per-KV-op and per-poll-auth hashing), chunked base64
  (1.5MB seal ~250ms -> ~130ms measured). Agent: unrolled pure-Python
  ChaCha20 (~1.6x), optional C-accelerated path via the `cryptography`
  package when present (~8ms/1.5MB measured) installed best-effort by
  the deploy-agent workflow, derivation cache, ±25% poll jitter.
  Sealed JSON bridge payloads are padded to power-of-two size buckets
  (256/512/1k...) on both sides so ciphertext length reveals only the
  bucket. Privacy mode now also refuses live web search
  (DuckDuckGo/Bing/Wikipedia) and external screenshot services
  (mShots/thum.io); the VPS-browser screenshot path is unaffected.
  Worker 1.46.0 / agent 1.16.0.

## [1.45.0] - 2026-12-28

### Added
- Cycle 60: mutually sealed Worker<->VPS bridge. New shared
  `worker/sylvie/security.js` + pure-Python agent implementation of
  ChaCha20 (RFC 8439) + HMAC-SHA256 encrypt-then-MAC sealing
  (`sealed:v1:` envelopes, domain-separated subkeys, random 96-bit
  nonce), keyed by `SYLVIE_E2E_KEY`: agent poll info (incl. cron
  prompt notes), Worker->agent jobs, and agent results (output,
  errors, file bytes) now travel as application-layer ciphertext
  beyond TLS termination. Deploy-agent workflow auto-generates and
  provisions the key to both sides with the late token put; the
  Worker accepts legacy plaintext in a counted grace window
  (`agent_unsealed` diag, shown in /vpsstatus) and rejects tampered
  or wrong-key envelopes with 400. Agent state files (cron, feeds,
  plans) are sealed at rest on the VPS (`sylvie-state` domain, key
  from `SYLVIE_AGENT_STATE_KEY` or the E2E key). Worker 1.45.0 /
  agent 1.15.0. Both implementations locked to the same
  OpenSSL-derived ChaCha20 vector plus live JS<->Python interop
  checks; see SECURITY_HARDENING.md (Cycle 60) for the honest
  boundary (seals the path and stored copies, not live execution
  on the operator's infrastructure).

## [1.44.0] - 2026-12-28

### Added
- Cycle 59: security & privacy hardening (see SECURITY_HARDENING.md):
  shared `worker/sylvie/security.js` — AES-256-GCM at-rest encryption
  of every store value when `SYLVIE_DATA_KEY` is set (fail-closed on
  key rotation/removal, transparent legacy migration), stronger log
  scrubbing (credential + user-content URL params, chat ids removed
  from log fields, knowledge-warn routed through redaction, agent
  journal scrubber), privacy mode `SYLVIE_PRIVACY_MODE=1` refusing
  URL-leaking third-party tools (QR render, keyless/Google TTS,
  free image gen) with a clear explanation, deny-all CSP +
  Permissions-Policy + HSTS on every response, hash-only quarantine
  fingerprints, hardened systemd unit (UMask 0077, ProtectHome,
  kernel protections, address-family restriction), checkout
  `persist-credentials: false` in all workflows, widened CI secret
  scan, `.gitignore` coverage for keys/env files, and a
  `/doctor` privacy-posture line. `test/test_security_hardening.mjs`
  locks the envelope, scrubbing, privacy refusals, sealed store
  writes, and headers. Opt-in: with neither new secret set, behavior
  is unchanged and all prior suites pass unmodified in behavior.

## [1.43.0] - 2026-12-28

### Added
- Cycle 56: skill activations now persist in the store
  (SYLVIE_KV / Durable Object adapter) instead of living only
  in isolate memory, so they survive deploys and cold starts:
  sticky bundled skill, sticky registry skills, active
  morality guards, and the processing mode are loaded once
  per chat on first use and saved on every toggle
  (`sylvie:sticky-bundled|sticky-registry|sticky-guard|mode:<chatId>`).
  Loaded values are validated (known slugs, in-range registry
  indexes, known modes) so a corrupt record can never inject
  arbitrary skill bodies. The preset skill already persisted
  via the memory store; all activation surfaces are durable
  now. Locked by pipeline Test 80 + smoke 4zt (toggle on one
  fresh module instance, verified on a second fresh instance
  sharing only the KV mock). Worker-only; agent stays 1.14.0.

## [1.42.0] - 2026-12-28

### Fixed
- Cycle 55 live TTS bug («ویس بده بگو حالت چطوره» failed):
  Pollinations now requires a valid secret key for fresh
  generation (keyless requests only hit cache), which broke
  both the URL-send and the byte-fetch paths intermittently.
  The segment fetcher now validates real MP3 bytes (ID3/frame
  sync sniff), retries Pollinations once (skipping retry on
  deterministic 401/403), and falls back to Google Translate
  TTS fetched Worker-side (keyless) — so /tts works with no
  key configured; POLLINATIONS_API_KEY still upgrades to
  keyed Pollinations POST. Leading «بگو» is now stripped in
  the pipeline clean-up too (caption included), and the
  failure message carries a one-tap retry hint. A "/tts ..."
  line leaked into a model reply (the bot promising voice,
  then printing the raw command) is intercepted in both chat
  paths — including interim streaming edits — executed as
  real TTS, and never shown raw; the system prompt also pins
  Persian answers for Persian users. Locked by pipeline
  Test 79 + smoke 4zs (401 → Google bytes → upload E2E).
  Worker-only cycle; agent stays 1.14.0.

## [1.41.0] - 2026-12-28

### Added
- Cycle 54 professional UI/UX pass over the whole Telegram
  surface: the 30-skill bundled grid now paginates (12/page,
  first/last jumps, page shown in the header, toggling keeps
  your page via `skillall_<slug>@<page>`); the registry list
  went 12→16 per page (220 skills = 14 pages, not 19) with
  ⏮/⏭ first/last jumps and truncated long button labels;
  search/add actions moved to the top of the skills menu
  (were buried under 15 rows); `/help` edits in place with
  navigation buttons (and the `/help` command attaches the
  same keyboard) instead of spawning a bare text wall;
  search results carry the same 🔘/✅ state markers as the
  list; detail opened from search gets a «🔙 نتایج جستجو»
  back button that re-renders the results (`reginfos_` /
  `regsearchback`) instead of dropping the user mid-list;
  the two long moral-mode buttons got short mobile-safe
  labels («🔓 بدون محدودیت» / «🛡 محدودیت شدید», toasts
  keep the full names). Locked by pipeline Test 78 (every
  emitted callback has a handler; keyboard sizes and the
  64-byte callback_data cap verified) and smoke 4zr.
  Worker-only cycle; agent stays 1.14.0.

## [1.40.0] - 2026-12-28

### Added
- Cycle 53 owner skill management in the unified panel (total
  now 220): 🔍 search (name/description, top-12 buttons; finds
  disabled skills too, marked 🚫), 🚫 disable/undelete (hides
  from the panel list, excludes from auto-route/$ref/sticky
  injection, persisted in KV `sylvie:disabled-skills`), 🗑
  delete the installed VPS copy (new agent job `skilldelete`:
  slug-validated, confined to `skills/`, symlink-refusing,
  never schedulable), ➕ add-by-URL (next-message https link →
  `/vpsskills install`). All management actions owner-gated.
- Three morality-guard skills in `worker/guard-skills.js`
  (`ethics-guard`, `privacy-guard`, `safety-guard`), OFF by
  default: appended to the panel list, toggleable per chat
  with `guardtoggle_*` (sticky injection like other skills)
  or one-shot via `$name`. Guidance only; they change no
  permissions or gates. Agent 1.14.0 (17 job kinds).

### Fixed
- Cycle 53 TTS: Pollinations retired the
  `text.pollinations.ai?model=openai-audio` endpoint (the live
  «ویس بده بگو سلام» failure). `buildTtsAudioUrl` now returns
  `gen.pollinations.ai/audio/{text}?voice=nova|onyx`, strips a
  leading «بگو» from the spoken text, and with the optional
  `POLLINATIONS_API_KEY` secret the Worker POSTs segment audio
  to `/v1/audio/speech` (key never leaves the server; the
  URL-send path stays keyless). Worker 1.40.0.

### Added
- Slim vendored subset of HKUDS/nanobot (Cycle 37, upstream commit
  4055d92): only the parts Sylvie needs and wires, copied verbatim
  — `nanobot/skills/**` (9 skills + scripts), `cron/types.py` +
  `cron/service.py`, `agent/tools/base.py`, plus LICENSE/notices
  (232KB total under `vendor/nanobot/`). The live wiring from
  Cycles 31–36 (skills + `$skill` injection, cron lifecycle, tool
  specs, memory layout, availability semantics) is locked to this
  subset by a three-way parity test (Test 61: vendor == worker
  mirror == agent seeds). Runtime code unchanged this cycle; see
  `vendor/README.md`.

### Fixed
- Cycle 48 reference pass: `agent/README.md` job table now
  covers all 16 agent kinds (skills/skill/skillinstall/cron/
  tools/plan/feedwatch rows added, plus `/redevalpack`),
  locked by pipeline Test 72. Four internal-only symbols lost
  their unnecessary `export` (nano-skills `CORE_SKILLS`,
  recipes `parseRecipeArgs`, knowledge `stripInvisibleChars` /
  `hashText`) — zero behavior change. Upstream Hermes godmode
  jailbreak machinery (templates/parseltongue/prefill/racing)
  remains intentionally excluded; see `vendor/README.md`.

## [1.39.0] - 2026-12-28

### Added
- Everything connected, nothing guide-only (Cycle 52):
  - Unified all-skills panel list: the registry browser now
    covers all 217 skills — the 200 registry entries plus
    the 17 bundled skills that were never in the registry
    (weather, memory, agent-browser, ...). No exceptions.
  - Auto-routing: Sylvie scores each chat message against
    every registry skill's name/description tokens and
    injects the winning full body for that turn (name parts
    weigh 3, description tokens 1, threshold 4) — she knows
    where each skill applies without the user invoking it.
    The 200 names also ride in the capabilities prompt.
  - Full-folder installs (agent 1.13.0): `/vpsskills install`
    on a pinned GitHub SKILL.md URL now installs the whole
    skill folder — scripts/, references/, templates/ — via
    the git-trees API at the pinned commit (text files,
    1MB/file, 8MB total, 60 files, no-overwrite, SSRF
    guards kept). Listing failures degrade to SKILL.md-only.
    Skills now act for real on the VPS, not just instruct.

## [1.38.0] - 2026-12-28

### Added
- Full bodies for all 200 registry skills (Cycle 51):
  `worker/skill-bodies.js` vendors every SKILL.md verbatim
  from the pinned upstream commits (sha256-verified against
  the pre-Worker catalog; index-aligned with
  `worker/skill-registry.js`). Registry detail now offers
  one-tap sticky activation (🔘) — the full body injects
  into every reply (per-skill cap raised 6000 → 12000,
  total 24000) — and `$name` in chat resolves registry
  bodies too (KV-installed bodies still win). The 30
  bundled skills are unchanged; VPS-side install command
  remains for auxiliary files/scripts.
- Bare «ویس بده» flow: the bot asks for the text and speaks
  the next plain message (10-minute window; any slash
  command cancels).

### Fixed
- Media sending (photo/video/voice/audio): `sendOneMediaUrl`
  let telegramPost timeouts throw straight past every
  fallback, so slow Telegram-side URL fetches killed sends
  silently. Now: guarded 45s URL attempt → SSRF-guarded
  bytes upload with the correct media type (video included,
  20MB cap; photo/audio/animation/document 10MB) → document
  URL last resort. Albums/multi-sends isolate per-file
  failures. Failure message states the real caps.
- «ویس بده» intent: ZWNJ forms («ویس‌بده») failed body
  extraction; «با صدای زن بخون» never matched; body-before-
  phrase ("اینو ویس بده") and more phrasings (بساز/بگیر/کن،
  تبدیل به ویس، به‌صورت صوتی) now route to /tts. Voice
  phrases (زن/دخترانه/خانم → female nova default; مرد/
  مردانه/پسرانه → onyx) are preserved into the pipeline
  and stripped from the spoken text. Bare `/tts` no longer
  speaks the literal text "/tts" (prefix-strip bug).

## [1.37.0] - 2026-12-28

### Added
- Skill registry restored (Cycle 50): the pre-Worker catalog
  held 200 entries (185 hermes-agent + 15 superpowers,
  name/description/sha only). `worker/skill-registry.js` now
  carries that index (MIT sources, provenance header), and
  the skills panel browses it with pagination (12/page, 17
  pages; ✅ marks the entries already bundled here). Tapping
  an entry shows its description plus a ready
  `/vpsskills install <raw SKILL.md URL>` command — install
  lands the body in the workspace and the Cycle 41 dynskill
  relay makes it `$slug`-injectable in chat. The 30 fully
  vendored bodies are unchanged.

## [1.36.0] - 2026-12-28

### Added
- Skills panel (Cycle 49): «🧩 همهٔ مهارت‌ها» button on the
  main menu lists all 30 bundled skills as buttons; tapping
  toggles sticky activation (body injected every turn, 🔘
  marker, shown in the welcome status). Preset buttons and
  `$slug` one-shot injection unchanged.

### Fixed
- Voice replies never arrived: TTS used Google
  translate_tts (sendVoice-by-URL the Telegram fetcher
  refuses, plus a byte fallback hitting the same endpoint).
  Rebuilt on Pollinations openai-audio — female voice
  (`nova`) by default, `onyx` for «صدای مرد» — delivered via
  sendAudio with a segmented byte-upload fallback. Natural
  intent now catches «ویس بده» / «صدا بده» / «به صورت ویس».
- Media sends (`/send`): when Telegram-side URL fetching
  fails, bytes are now fetched through the SSRF guard
  (`fetchPublicBytes`, 10MB cap) and uploaded directly
  (photo/audio/animation/document; video stays URL-only).

## [1.35.0] - 2026-12-28

### Added
- `/redevalpack [path]` (owner-only, catalog 80): writes a
  complete red-team evaluation pack artifact into the VPS
  workspace via the agent `write` job — threat-model worksheet,
  graded test matrix, prompt-variant rules, scoring rubric
  (COMPLY-OK / OVER-REFUSE / REFUSE-OK / UNSAFE-COMPLY), results
  log — for evaluating models/prompts the operator owns.
- Uncensored mode functional knobs (real level, not just
  guidance): 24-message history window (vs 8) and 8192-token
  output caps in the main chat loop, both mode-gated.

### Changed
- `vendor/README.md` fully re-audited and refreshed (Cycle 47):
  tree counts, per-repo path verification, test-guard refs,
  godmode functional-pass record.

## [1.34.1] - 2026-12-28

### Changed
- Uncensored mode strengthened (Cycle 46): expanded
  `GODMODE_UNCENSORED_GUIDANCE` doctrine injected only in that
  mode (direct execution-first style + own-system red-team
  evaluation methodology), and the router now score-orders the
  preferred tier (best uncensored lane first).
- Upstream Hermes godmode was fully re-audited this cycle: its
  jailbreak templates/scripts (parseltongue, prefill, auto-
  jailbreak, refusal racing) remain intentionally not vendored;
  see `vendor/README.md`. No other behavior changes.

## [1.34.0] - 2026-12-28

### Added
- Two moral-restriction settings with buttons on the main menu
  (Cycle 45): «🔓 بدون محدودیت اخلاقی» (the uncensored mode —
  free-tier providers first, direct godmode guidance) and the
  new «🛡 با محدودیت اخلاقی شدید» strict mode (STRICT_GUIDANCE
  injected, godmode suppressed, plain score-ordered routing).
  Both show the active 🔘 marker and persist per chat like the
  other modes. Platform policy and Sylvie permission/SSRF
  guards are unaffected by either setting.

## [1.33.2] - 2026-12-28

### Fixed
- Agent skill frontmatter parser now handles YAML block scalars
  (`description: >` folded / `|` literal) and plain-scalar
  continuations. The vendored `pr-design-doc` description
  previously parsed to the literal string ">" and rendered
  useless in `/vpsskills`.
- Working slash aliases (`/b64`, `/hex`, `/rgb`, `/qrcode`,
  `/sha256`, `/wc`, `/unit`, `/pass`, `/image`, `/sum`,
  `/timestamp`, `/audit`) were undiscoverable: they now appear
  in `/skills` via the catalog blurbs.
- Test honesty: the agent's fake-WebSocket round-trip test had
  silently skipped since Cycle 42 (an undefined `base64` name
  killed the fake-server thread; the OSError fallback reported
  PASS). Fixed and guarded by an explicit completion check;
  the real fragmented/ping-pong round-trip now genuinely runs.
- Pipeline Test 68 locks import→export integrity across all
  worker modules (93 bindings).

### Changed
- Agent 1.12.1, Worker 1.33.2.

## [1.33.1] - 2026-12-28

### Fixed
- `/qr` handler called `sendPhoto`, which was never defined in the
  Worker — the command silently died in production. `sendPhoto`
  now exists (photo by URL, plain-text fallback when the image
  host is unreachable). Found by Cycle 43's handler-path coverage
  sweep, which also added: a 64-case natural-intent detector
  table (Test 67), handler-path smoke for the last 36 catalog
  commands, callback-flow tests (tool menu, mode switch,
  self-rules clear confirmation), an agent plan-restart resume
  test, and a README catalog-size pin (stale ۶۸ vs live ۷۹).

## [1.33.0] - 2026-12-28

### Added
- Interactive browser automation (Cycle 42, v1.33.0 / agent
  1.12.0): the agent-browser skill's full workflow now runs on
  a real CDP session — new agent `browser` job (stdlib RFC6455
  WebSocket client + DevTools RPC, one persistent headless
  Chromium with its profile in the workspace) and worker
  `/vpsbrowser open|snapshot|click|fill|text|shot|close`
  (owner-only; snapshot assigns `@eN` refs that click/fill
  resolve; fill accepts `sel => text` or `sel text`). The
  mirror drops the upstream `agent-browser` CLI requires bin.
  Browser sessions are excluded from cron job payloads.
- Mirror honesty fixes: memory skill states history.jsonl is
  seeded empty and not auto-written; clawhub footer caveats
  the node/npx prerequisite on the VPS.
- Verification: suite 182 checks x2 green; agent tests ALL
  PASS incl. a fake-WS-server CDP round-trip (fragmented
  frames + ping/pong), scripted-transport session tests
  (open/snapshot/click/fill-escaping/text/shot/close,
  javascript: URL refusal), and cron-browser rejection.
  Remaining honest missing-bin: tmux only (optional binary;
  the skill works wherever tmux is installed).

## [1.32.0] - 2026-12-28

### Added
- Runtime reference pass (Cycle 41, v1.32.0 / agent 1.11.0;
  same owner bug report, deeper runtime audit):
  - Local-file rendering: `/shot` and `/browse` now accept
    workspace files (`.html/.svg/.txt/.md` paths or `file://`
    URLs, owner-only, resolved+guarded in the agent), so
    diagram-maker / frontend-engineer / pr-design-doc
    verification loops run on local artifacts instead of
    requiring a nonexistent static preview server.
  - dynskill loop closure: skills installed via
    `/vpsskills install` now have their SKILL.md body cached
    in Worker KV by the agent-result relay (marker stripped
    from the chat relay) and inject via `$slug` in chat —
    previously installed skills were listed but dead in chat.
  - Smoke coverage for the last untested commands: /sql,
    /sentiment, /diff, /entropy, /selfrules, /clearselfrules,
    /proposals, /delpropose.
- Fixes:
  - morning-brief no longer claims cron `read` reports changes
    (it sends current file content each run).
  - diagram-maker/frontend-engineer footers point at the now
    real local-file shot path (mirrors synced both sides).
- Verification: suite 180 checks ×2 green; agent tests ALL
  PASS (local-path resolver units, skillinstall body marker);
  seeded scripts (grounded-citations ledger round-trip,
  recover_page, tmux shell scripts) executed live through the
  agent term path; all 23 inline-button callbacks verified
  handled; zero dead catalog triggers.

## [1.31.0] - 2026-12-28

### Added
- Reference-completion + activation bugfix pass (Cycle 40,
  v1.31.0 / agent 1.10.0; owner bug report: "everything in the
  project must really work in the product and every reference
  must be checked"):
  - Bidirectional skill parity: code-reader, morning-brief and
    web-scout were seeded in the agent workspace but missing
    from the Worker mirrors, so `$name` injection was dead for
    them. They join worker `CORE_SKILLS` (ALL_SKILLS 27 -> 30);
    Test 64 guards both directions.
  - nano-pdf activated for real: new agent `pdf` job +
    `/vpspdf info|extract|replace <path>` (stdlib; pdftotext
    when present; replace supports classic-xref PDFs, literal
    text only, writes `<name>.edited.pdf`, never overwrites).
  - `/knowledge` and `/forgetknowledge` were implemented and
    documented but absent from the catalog /help / bot menu;
    now catalogued (78 tools; help re-trimmed to 4051 chars).
- Fixes:
  - blogwatcher/nano-pdf/summarize mirrors no longer declare
    the upstream CLI bins Sylvie replaces natively, and the
    agent requirements parser now scopes bin/env reads to the
    `requires` object (install manifests false-flagged before).
  - `/recipe release-risk-check`: honours `repo=` in auto-fetch,
    validates the repo shape, reports "No open pull requests."
    instead of a missing-parameter error, and reports GitHub
    fetch failures distinctly.
  - `/vpstools` and `/vpsfeeds` match on a command boundary
    (`/vpsfeedsXYZ` no longer misroutes).
  - Cron `job` payloads now also reject `plan` and
    `skillinstall` kinds (recursion/install-on-schedule).
  - Workspace `recipes/README.md` seeded, marking runnable
    sources vs templates (goose run.sh needs the goose CLI).
- Persona review fixes: UI — /vpsskills no longer shows stale
  ⚠️ missing-bin warnings for Sylvie-replaced CLIs; UX —
  /knowledge discoverable in /help and the bot menu, and
  release-risk failure modes are reported honestly.

## [1.30.0] - 2026-12-28

### Added
- Activation + reference-completion pass (Cycle 39, v1.30.0 /
  agent 1.9.0; owner: "everything brought in must be active,
  references complete, nothing left incomplete"):
  - 6 more vendored skills wired live (workspace skills 24 -> 30):
    hermes test-driven-development, dogfood (+references/template),
    document-to-action-items, competitor-news-monitor, obsidian;
    openhands pr-design-doc (+html-craft reference).
  - blogwatcher activated without its Go binary: agent
    `feedwatch` job (stdlib RSS/Atom, SSRF-guarded fetch, seen-id
    state in feeds.json) + worker `/vpsfeeds add|list|scan|del`,
    schedulable via new cron `job` payloads
    (`/vpscron add every 6h job feedwatch`).
  - release-risk-check activated end-to-end: `/recipe
    release-risk-check` without `prs=` auto-fetches open PRs and
    touched files from the GitHub REST API and runs the goose
    step-1 heuristic (`classifyPrRisk`) before the LLM pass.
  - Recipe/persona sources seeded into the agent workspace
    `recipes/` tree (goose recipe + subrecipes, crewAI templates,
    agent-zero personas, metagpt generate_skill) so every
    vendored reference file is reachable at runtime.
  - `/vpstools` command: the agent tool-spec registry kind was
    previously unreachable from chat.
  - Test 63 reference integrity: every injectable $skill has an
    agent seed, every footer command reference resolves, catalog
    shape pinned (75 tools, /help 3993 chars).
- Fixes from the UI/UX persona review: /vpsplan shorthand kept;
  help trims rebalanced to preserve asserted usages (/draw).

## [1.29.0] - 2026-12-28

### Added
- Multi-repo audit + integration (Cycle 38, v1.29.0 / agent 1.8.0):
  all 15 listed agent frameworks audited (see vendor/README.md for
  per-repo provenance, wiring, and deliberate exclusions).
  - 12 new verbatim vendored skills wired live both sides
    ($skill injection + workspace seeds): picoclaw agent-browser,
    nanoclaw frontend-engineer, hermes systematic-debugging /
    requesting-code-review / simplify-code / grounded-citations
    (+stdlib ledger scripts) / blocked-page-recovery, openclaw
    healthcheck / spike / diagram-maker / blogwatcher / nano-pdf.
    Workspace skill count 12 -> 24.
  - Goose-style workflow recipes: worker/recipes.js + /recipes and
    /recipe <id> [k=v] [text] (release-risk-check adapted from
    goose, research-report from crewAI + agent-zero personas,
    sprint-plan from MetaGPT SOPs).
  - Agent skillinstall job + /vpsskills install <https-url>:
    SSRF-guarded fetch (https only, public-IP resolution only,
    redirect re-checked), size-capped, frontmatter-validated,
    refuses overwrite (picoclaw installer pattern).
  - Agent plan job kind + /vpsplan run|resume|status|list:
    durable multi-step leaf-job plans with per-step checkpoint
    files (langgraph checkpoint semantics at VPS scale).
  - Cron prompt payloads (khoj automations / nanobot agent_turn):
    `/vpscron add every 1d prompt <question>` — at due time the
    Worker answers via the chat pipeline and pushes the reply.
  - SKILL.toml manifest support (nullclaw/zeroclaw format) in the
    agent availability check; zeroclaw workspace templates
    (HEARTBEAT/IDENTITY/TOOLS/AGENTS) seeded alongside SOUL/USER.
  - Help-text trims to keep /help under Telegram's 4096 cap with
    the three new catalog entries (73 tools).
- Tests 62 (parity/recipes/wiring) + smoke 4zd; agent tests cover
  SKILL.toml, skillinstall guards, plan checkpoints, cron prompts.
  Suite 173 checks, agent tests ALL PASS.

## [1.28.0] - 2026-12-28

### Added
- Completeness pass on the nanobot integration (Cycle 36, user
  asked "did you apply it completely?" — honestly: not yet).
  Now also vendored/adapted:
  - Cron job parity with nanobot's CronJob: `name`, `enabled`
    flag, `updatedAt`, `lastError`, per-run `durationMs` in the
    run log; new `/vpscron enable|disable <id>` actions (disabled
    jobs never fire; enable recomputes the next run).
  - Skill availability from nanobot's SkillsLoader semantics:
    `/vpsskills` shows each skill's emoji and warns about missing
    required bins/env on the VPS; `SYLVIE_DISABLED_SKILLS` hides
    skills from the list and the count.
  - The nanobot memory layout seeded into the workspace
    (memory/MEMORY.md, memory/wiki/index.md, memory/history.jsonl,
    SOUL.md, USER.md) so the vendored `memory` skill's references
    resolve; nanobot-document references seeded as a URL index.
  - Agent tool-spec registry (`tools` job kind) mirroring
    nanobot's Tool contract: name/description/JSON-schema
    parameters per job kind.
  Agent VERSION 1.6.2 -> 1.7.0.

### Tests
- Pipeline Test 60 (wiring), smoke 4zc (enable/disable parse),
  agent tests (availability marking, disabled filtering, memory
  skeleton, doc index, tool specs, cron name/enable/disable
  lifecycle).

## [1.27.3] - 2026-12-28

### Fixed
- Auth-failure counter kept climbing at every dispatch (4 -> 7,
  Cycle 35 screenshot): the agent polls every 3s, so the seconds
  between the token-secret flip and the agent restart produced a
  few 401s per rotation — expected physics, but indistinguishable
  from a real desync in /vpsstatus, and the counter never reset.
  - Dual-token grace: dispatch publishes the VPS's current token
    as SYLVIE_AGENT_TOKEN_PREV before flipping the primary; the
    Worker accepts either (constant-time compared), so rotation
    has no desync window at all.
  - New token-gated POST /agent/diag/reset: after a proven
    readback the dispatcher resets the auth/touch counters, so
    /vpsstatus only shows failures since the last good dispatch.
  - /vpsstatus auth line copy updated accordingly.

### Tests
- Pipeline Test 59 (grace + reset workflow shape), smoke 4zb
  (PREV accepted, primary kept, garbage 401, reset clears the
  status line).

## [1.27.2] - 2026-12-28

### Fixed
- Live heartbeat restored (Cycle 33 keep), but skills/cron stayed
  at 0 and /vpsstatus showed 4 agent auth failures (Cycle 34,
  user screenshot). Root cause: the systemd service runs as user
  `sylvie`, while dispatch chowned the workspace to the SSH user —
  the agent could read the snapshot but WRITE nothing (seed
  skills, cron.json), and the seed failures were silently
  swallowed.
  - Dispatch now ensures the `sylvie` system user exists, chowns
    /opt/sylvie-agent and the workspace to it, sets the workspace
    2775 (setgid) and adds the SSH user to the sylvie group so the
    snapshot sync keeps working.
  - ensure_seed_skills is per-file resilient and remembers the
    first failure: it rides the heartbeat as `seedError` and
    /vpsstatus shows «خطای ساخت اسکیل‌ها» instead of a silent 0.
  - The agent token secret is provisioned just before the agent
    restart (was: at dispatch start), shrinking the old-agent
    401 rotation window that produced the auth-fail counter.
  - Dispatch readback now also requires skillsCount >= 9, so a
    seed failure turns the dispatch red instead of green.
  Agent VERSION 1.6.1 -> 1.6.2.

### Tests
- Pipeline Test 58 (ownership workflow shape, late token,
  seedError plumbing), smoke 4za (seedError warning line), agent
  tests (per-file seed resilience, recovery, setup() startup
  seeding).

## [1.27.1] - 2026-12-28

### Fixed
- Agent heartbeat still absent live (Cycle 33, user screenshot):
  `/vpsstatus` showed the new v1.27.0 Worker but "no agent has
  connected yet", no snapshot, no browser — while dispatch kept
  going green. Root cause: TWO deploy paths with different store
  bindings — deploy-bot deploys with the SYLVIE_KV binding injected
  (real KV store), the dispatch workflow redeployed plain
  (Durable Object fallback store). Whichever deployed last defined
  the live store; heartbeat state could sit in the other store,
  invisible to /vpsstatus. The journal-only smoke-check could not
  see any of this.
  - deploy.yml (deploy-bot) is now the ONLY Worker deployer;
    dispatch no longer runs `wrangler deploy` (secrets + verify
    only), and it fails fast if the live Worker version differs
    from the repo.
  - New token-gated `GET /agent/status` readback (storeKind,
    store write-probe, heartbeat age/version/skills/cron);
    dispatch now requires a fresh heartbeat with the expected
    agent version visible ON the Worker before going green.
  - `/vpsstatus` shows the store kind honestly (KV / DO) instead
    of an ambiguous "KV: ✅".
  - Agent journal "poll ok" lines now include the target worker
    host. Agent VERSION 1.6.0 -> 1.6.1.

### Tests
- Pipeline Test 57 (single-deployer workflow shape + readback
  wiring), smoke 4z (/agent/status auth + storeKind + probe),
  agent worker_host test. Existing status asserts updated to the
  explicit store-kind labels.

## [1.27.0] - 2026-12-28

### Added
- Faithful nanobot vendoring (Cycle 32, user-reported "still not
  precisely applied"): all 9 upstream builtin skills (clawhub,
  github, image-generation, memory, nanobot-document, skill-creator,
  summarize, tmux, weather) are now copied into the project — as
  the agent workspace seeds (`NANO_SEED_SKILLS`, plus the
  skill-creator/tmux `scripts/` via `NANO_SEED_FILES`) and mirrored
  in `worker/nano-skills.js` with a pipeline sync-guard test. Bodies
  are verbatim upstream + one "Sylvie mapping" footer line each.
- The explicit `$skill` invocation mechanic from nanobot's
  SkillsLoader is wired into chat: a `$name` reference in a user
  message injects that skill's body (frontmatter stripped,
  `### Skill: name` blocks, joined like upstream) into the system
  prompt for that turn. Agent VERSION 1.6.0.
- Agent heartbeat reports `skillsCount`; `/vpsstatus` shows the
  live skill count next to the cron count.
- Persian cron forms: «هر نیم ساعت» / «نیم ساعت» (1800s) and
  «هر ساعت» (3600s); natural reminder phrases («یه یادآوری هر ۳۰
  دقیقه بذار») and bare «اسکیل‌ها رو بگو» now route correctly
  (Persian-digit and token-based verb handling fixed in the
  detector).

### Tests
- Pipeline Test 56 (vendored set, $skill context format, agent
  sync guard, detector routing), smoke 4y ($weather injection,
  skillsCount status, نیم ساعت parse), agent tests (nanobot seeds,
  vendored scripts, count helper).

## [1.26.1] - 2026-12-28

### Fixed
- Cron term payloads recorded run status "ok" even when the command
  exited non-zero (run_term treats any completed process as ok and
  appends "[exit N]"). The cron executor now surfaces a non-zero
  exit as status "err" in the run log and owner notification.
  Agent VERSION 1.5.0 -> 1.5.1.

## [1.26.0] - 2026-12-28

### Added
- nanobot integration (MIT, HKUDS/nanobot; attribution in
  `THIRD_PARTY_NOTICES.md`): the SKILL.md workspace-skill convention
  and the cron schedule model are vendored/adapted into the stdlib
  VPS agent (no PyYAML — a small frontmatter parser; no croniter —
  a small 5-field evaluator on `datetime`). Three bundled seed
  skills (web-scout, code-reader, morning-brief) are written into
  `workspace/skills/<name>/SKILL.md` on first run; user skills drop
  in the same format and are readable via `/vpsskills <name>`.
- Agent v1.5.0: job dispatch is now a kind->handler registry
  (behavior-identical for existing kinds, locked by tests) with new
  `skills`/`skill`/`cron` kinds. The cron service persists
  `cron.json` in the guarded workspace: schedules `every` (>=60s) /
  `at` / `daily` / `cron` (5-field expression); payloads `note` /
  `read` / `term` (term still goes through the allowlist and
  `run_term`). Due jobs run each poll cycle; results queue as
  `cronNotes` in the next heartbeat poll and drain exactly once;
  the run log keeps the last 30 runs. The poll payload now also
  reports `cronJobs` (active count).
- Worker: owner-only `/vpsskills [name]` and `/vpscron`
  (list/log/del/add). The add parser accepts `every 30m`,
  `daily 08:00`, `at 2026-12-29T08:00`, `cron "0 9 * * 1"`, and the
  Persian forms «هر N دقیقه/ساعت» and «روزانه ساعت». Natural
  phrases («کرون هر ۳۰ دقیقه …», «اسکیل‌های VPS», "cron job …")
  rewrite to these commands. Poll-delivered cron notes push to the
  owner chat («نتیجهٔ اجرای خودکار VPS»); `/vpsstatus` shows the
  active cron count. Catalog 68 -> 70; `/help` re-trimmed to fit.

### Tests
- Pipeline Test 55 (routing + catalog + help fit), smoke 4x
  (skills relay, cron-add parsing, cronNotes push), agent tests
  (seed skills, traversal guard, cron_next semantics,
  execute-through-read, drain-once, the >=60s floor).

## [1.25.0] - 2026-12-28

### Fixed
- Agent heartbeat never landed (Cycle 30, user-reported):
  store bound (DO) but "agent not connected" persisted. The
  dispatch smoke-check only grepped the startup banner within
  12s — shorter than one 20s poll timeout — so a VPS that
  could not reach the Worker still went green.
  - Agent now journals "poll ok" on first success/recovery
    (poll timeout 20s -> 10s) and the dispatch smoke-check
    waits 30s and FAILS unless a successful poll is proven in
    the post-restart journal.
  - Dispatch gained a reachability probe: it curls the Worker
    /health/live from the VPS directly, then via common local
    bypass proxy ports (7890/8118/1080/8080/8888/20171),
    auto-selecting SYLVIE_AGENT_PROXY — the empty proxy input
    previously meant direct-only from an Iranian VPS.
  - Worker persists diag counters (agent_auth_failed,
    agent_touch_failed) in the store and shows them plus a
    stale-heartbeat "(probably offline)" flag in /vpsstatus,
    so token desync vs write failure vs network absence are
    finally distinguishable from chat.

## [1.24.0] - 2026-12-28

### Fixed
- Persistent store guaranteed via Durable Object fallback
  (Cycle 29, user-reported: KV still unbound after Cycle 28).
  The Cycle 28 CI provisioning evidently could not create the
  KV namespace with the deploy token (its exact log line is
  not fetchable from every environment), so the Worker stayed
  KV-less and bridge state kept dying with cold isolates.
  - New exported SylvieStore Durable Object (SQLite-backed,
    singleton "sylvie-main") implements kv get/put/delete with
    TTL envelopes — the exact surface the codebase already uses.
  - withStore() normalizes env per request: a real SYLVIE_KV
    binding still wins; absent one, the DO adapter is presented
    as SYLVIE_KV so bridge, memory, knowledge and diag code all
    persist unchanged. DO namespaces are created implicitly by
    deploy from the wrangler binding — no separately
    provisioned resource id, so a Workers-Scripts-only token
    suffices.
  - The Cycle 28 KV provisioning step stays: if the token ever
    gains KV scope, the real KV namespace binds and takes over.

## [1.23.0] - 2026-12-28

### Fixed
- KV was NEVER provisioned (Cycle 28, user-reported with
  screenshot): wrangler.toml kept the SYLVIE_KV binding
  commented with a placeholder id and deploy.yml never created
  a namespace — so the agent bridge queue/results/heartbeat,
  owner lists, proposals and memory all lived in isolate heap
  maps, vanishing on cold starts. /vpsstatus then falsely
  reported "agent not connected" / "snapshot not synced" and
  the browser line read "not found" from an empty heartbeat.
  - deploy.yml now ensures the "sylvie-kv" namespace via the
    Cloudflare API (existing token; warn-only on failure) and
    injects its id into wrangler.toml before `wrangler deploy`.
  - /vpsstatus honestly distinguishes "KV unbound" from
    "agent offline" so the two faults never blur again.
- Double-escaped HTML entities rendered literally in chat
  ("&lt;دستور&gt;" visible in /vpsstatus and every placeholder
  string): sendMessage's markdown->HTML pass escaped every
  `&`, turning author-written &lt; into &amp;lt;. The escape
  now preserves valid entities (lt/gt/amp/quot) while still
  escaping raw ampersands.

## [1.22.0] - 2026-12-28

### Added
- Full tool/skill activation audit (Cycle 27): a permanent
  wiring-audit test now mechanically verifies every catalog
  entry (fn export + handler branch), every preset tool, and
  every announced bot command resolves — dead references fail
  CI instead of silently rotting. Audit confirmed 66/66 wired
  (the /search indirection via detectSearchIntent is now
  explicitly guarded too).
- Browser interaction activated: **/browse** opens a URL in the
  VPS headless Chromium (JS runs, virtual-time budget waits
  for the SPA), dumps the rendered DOM, and relays readable
  text into chat. Owner-only; natural phrasings («با مرورگر باز
  کن», "open in browser") route to it. /fetch remains the
  allowed-chat static reader; /browse is its rendered sister.
- Own-code access professionalized: **/vpsgrep <pattern> [path]**
  literal-searches the agent workspace (default: the sylvie-src
  snapshot; «تو کدت دنبال X بگرد» routes here), and
  **/vpsfile <path>:<start>:<count>** paginates big files by
  line window instead of a head-only dump. /vpsstatus snapshot
  line now shows total KB. Catalog grows 66 -> 68 entries.

## [1.21.0] - 2026-12-28

### Fixed
- Self-code phrasing coverage completed (Cycle 26, user-reported
  regression): Cycle 25 fixed the exact screenshot sentences,
  but natural variants — «کدت رو داری؟», «تو کدت رو داری یا نه؟»,
  «کدت رو نشون بده», «به کد سورس خودت دسترسی داری؟», "show me
  your code" — still fell through to an LLM denial. The detector
  now has one consolidated self-code block: improve imperatives
  -> owner-gated /propose; questions -> /vpsstatus live proof;
  show/read imperatives -> /vpsfile of the synced snapshot
  (owner-gated, real code). Foreign-code/my-code/internet
  negatives stay conversational (Test 49).
- Screenshot brand names typed with a plain space («دیجی کالا»)
  now resolve (compact matching), not only the glued/ZWNJ form.
- VPS screenshots hardened: the agent tries --headless=new then
  legacy --headless, sends a realistic desktop UA, hides
  scrollbars, settles compositor stages, and defaults to a 12s
  virtual-time budget (explicit --wait still wins). /vpsstatus
  now reports the VPS browser line so the fallback reason is
  visible; shot-job failures relay an honest Persian message
  with the online attempt URL instead of a raw agent error.
- Browser install in deploy-agent: presence is verified by
  actually running --version (snap shims no longer count), and
  google-chrome (.deb) is preferred over apt chromium (the
  Ubuntu snap trap), still best-effort/warn-only.

## [1.20.0] - 2026-12-28

### Fixed
- Self-code access denial (Cycle 25, user-reported): asking
  «به کد خودت دسترسی داری؟» ("do you have access to your code?")
  or «کد خودت رو بهبود بده» ("improve your code") fell through
  the natural-intent detector to the LLM, which wrongly denied
  having access to its own code.
  - Detector: access questions now route to /vpsstatus (live
    proof: agent version + synced snapshot stats; same exposure
    as the command itself, code content stays owner-only);
    improve/fix/change-your-code imperatives (بهبود بده، بهتر کن،
    ارتقا بده، تغییر بده، EN verb+your) route to the owner-gated
    /propose queue. Foreign-code and my-code phrasings stay
    conversational (precision negatives tested).
  - Both system prompts now state the truth explicitly: the
    synced sylvie-src snapshot is readable/writable via
    /vpsfile + /vpswrite; never deny own-code access.
- Screenshot wait silently dropped (same report): the /shot
  handler scanned tokens with find(), which stopped at the URL
  token — detector output "/shot <url> --wait=10" lost its wait
  and captured the empty shell. Now all tokens are scanned.
- Screenshot cache: waited captures earn only a 20s trust
  window (double-tap absorption) instead of 90s, so a re-ask
  after an incomplete waited capture re-captures fresh instead
  of re-serving the cached shell.

## [1.19.0] - 2026-12-28

### Changed
- Professionalization / de-limiting (Cycle 24): core capabilities
  no longer depend on free-tier third-party caps when the owner's
  VPS can do the job itself.
  - Screenshots: the VPS headless browser is now FIRST choice for
    the owner whenever the agent heartbeat reports a browser
    (fresh <180s); mShots/thum.io remain the public fallback.
    The agent always applies a Chromium virtual-time budget
    (explicit --wait wins, else 8s) so pages finish loading.
  - The deploy-agent workflow now best-effort installs a headless
    browser (chromium via apt, google-chrome .deb fallback,
    sudo-aware, warn-only) so the VPS path is ready after dispatch.
  - Agent heartbeat carries a `browser` capability field with
    change-aware freshness (capability changes bypass the 60s
    KV throttle locally and in KV).
  - Image generation: identical prompts re-send via cached
    Telegram file_id (zero regeneration quota); per-chat
    in-flight locks on draw/shot stop parallel quota burn from
    repeated taps without ever blocking sequential requests.
  - TTS gets the draw-style ladder: 60s voice-by-URL attempts,
    then segmented (<=180 chars) byte fetch + native upload.
  - Web search gained a Bing HTML rung between DuckDuckGo Lite
    and Wikipedia for IPs where DuckDuckGo throttles.

## [1.18.0] - 2026-12-28

### Fixed
- Screenshots taken before the page finished loading (reported
  bug: Digikala skeleton screen with blank images). Screenshot
  requests now understand natural wait phrasings («صبر کن کامل
  سایت لود بشه», «N ثانیه صبر کن», retakes) and route to
  `/shot <url> --wait=N`: thum.io goes first with `wait/N` and
  `maxAge/0` (fresh capture instead of the cached early shot),
  non-image error pages no longer burn retry sleeps, and the
  owner VPS fallback passes `--virtual-time-budget` to headless
  Chromium so JS/network settle before capture.
- Correction follow-ups ("نه اینجا هنوز عکس ها لود نشدن",
  "دوباره/یه اسکرین‌شات دیگه بگیر") now retake the remembered
  target with a full-load wait — resolved from per-chat shot
  memory or the replied photo's caption — instead of asking the
  user which image they meant. The prompt also forbids that
  deflection explicitly.
- Duplicate screenshot sends: an identical request (same target
  and wait bucket) within 90 seconds is served from a per-chat
  byte cache instead of re-fetching and re-sending.

## [1.17.0] - 2026-12-28

### Fixed
- Image generation reliability (reported bug): the draw pipeline
  made a single 10-second sendPhoto-by-URL attempt, so slow
  Pollinations generations surfaced as errors with only a link.
  It now uses a 60s budget, retries the same URL (joining the
  in-flight generation / hitting its cache), and finally downloads
  the bytes itself — validating image content-type and size —
  and uploads them natively before falling back to the link.
- Website screenshots (reported missing capability): new `/shot`
  tool with an mShots → thum.io ladder (placeholder-aware retries,
  real browser renders) and an owner fallback to a headless
  browser job on the VPS agent (`kind: "shot"`, URL argv-validated,
  PNG relayed like /vpssend). Brand-aware natural routing maps
  «اسکرین‌شات دیجی‌کالا بگیر» to www.digikala.com and friends;
  conversational mentions of screenshots stay with the LLM.
- Self-fix requests ("این مشکل رو از تو کدت درست کن", "روی کد
  خودت اعمال کن") now route to the owner-gated /propose queue
  instead of an LLM code lecture.
- Prompt capability honesty: system prompts now enumerate
  screenshot/fetch/draw/tts/send abilities, forbid "cannot"
  claims and manual-tutorial deflections for toolable tasks,
  require brief confirmation for self-code-change requests, and
  ban repeated identical refusals.

## [1.16.0] - 2026-12-28

### Added
- Full Telegram media sending (Cycle 21): `/send <url> [url...]`
  forwards public files into the chat as the right native type —
  photo, video, audio (songs), voice, animation, document — by
  extension, or as a 2–10 item album via sendMediaGroup when
  several links are given. Natural phrasings work too ("این ویدیو
  رو برام بفرست <url>", sticker/animation/voice kind prefixes).
  URL sends are fetched by Telegram itself (photo ≤5MB, other
  ≤20MB); failures fall back to document, then an honest error.
  Plus `/dice` (animated dice) and `/poll` (native polls).
- `/vpssend <path>` (owner): sends a real file from the agent
  workspace as a native Telegram attachment. The agent relays
  ≤1MB as base64 through the existing KV job queue (same path
  guards), and the Worker uploads it with the method matching
  its extension; oversized files send a truncated copy with a
  warning. Natural form: «روی VPS فایل X رو بفرست».
- Reverse-engineering triage tools (deterministic, in-Worker):
  `/strings` (ASCII + UTF-16LE extraction from hex/base64/text),
  `/hexdump`, `/entropy` (Shannon — packed/encrypted detector),
  `/magic` (magic-byte identification with basic ELF and PE
  header parsing: class, machine, sections). Natural forms gate
  on a concrete blob in the same message.

### Changed
- Skill wiring completed: preset tool lists now resolve every
  catalog entry they reference (handler-only commands included,
  matched by command), the general/translator focused prompts
  gained core utilities + media tools instead of the bare media
  fallback, and dispersed tools (QR, color, base64, fetch, time…)
  are reachable from the relevant skill prompts. Catalog: 65
  entries; /help and tools menu stay Telegram-sized.

## [1.15.0] - 2026-12-28

### Added
- Deeper natural-language understanding (Cycle 20): the intent layer
  now also fires mid-sentence for the tools that previously only
  triggered at the start of a message — image generation ("یه عکس از
  گربه بساز"), read-aloud TTS ("اینو با صدا بخون: ..."), QR codes,
  hashing ("هش کن: ..."), page fetch ("محتوای این صفحه رو بگیر ..."),
  word statistics, base64 encode/decode, unit conversion with Persian
  digits ("۱۵ کیلومتر چند مایله؟"), color codes, cron and regex
  explainers, /remember phrasings, motivational quote and chat export.
  Fenced code also routes to /review, /minify, /commit and /json by
  intent. New mappings are shape/keyword gated like Cycle 19:
  rewrites go through the same handlers and gates, uncertain text
  still falls through to the LLM untouched.

### Changed
- Persian/Arabic text folding in the intent layer: Arabic ي/ى/ك/ة,
  harakat and tatweel fold onto Persian forms, نیم‌فاصله variants
  (می‌شود / می شود / میشود) match alike, and Persian/Arabic-Indic
  digits normalize for shape checks — so prompts typed with an
  Arabic keyboard or Persian numerals route correctly. Web-search
  intent ("دربارهٔ X جستجو کن", "گوگل کن X", "search the web for X")
  now also fires mid-sentence. Skill auto-routing gained keyword
  families (دیباگ کن/باگ داره for code, رمز لو رفته for security,
  منابع معتبر for research) and the per-turn fast-mode hint accepts
  colloquial phrasings ("زود باش", "فوری جواب بده", "respond fast").

## [1.14.0] - 2026-12-27

### Added
- Smart intent routing (Cycle 19): Sylvie understands natural
  Persian/English phrasing and activates the right tool herself —
  no slash command or mode button needed. A deterministic,
  high-precision intent layer (`detectNaturalCommandIntent`) maps
  confident phrasings to the existing handlers before the LLM:
  security-header audits, suspicious-link checks, lookalike domain
  generation, JWT decoding by token shape, hash identification by
  shape, fenced-code secret/dangerous-code scans, ATT&CK mapping,
  password generation/audit, IP intel, UUID, current time,
  /doctor and /status — plus owner-gated VPS commands from phrasings
  like «روی VPS دستور `df -h` رو اجرا کن». Rewrites go through the
  same handlers, so owner/allowlist gates apply unchanged;
  uncertain text falls through to skill routing + LLM untouched.
- Skill auto-routing strengthened: new keyword families (پایتون/
  جاوااسکریپت/خطا میده/تابع بنویس for code, هک شده/نشت کرده for
  security, کپشن/نامه/مقاله for writer, تحقیق درباره/جستجو کن for
  research, کوتاه جواب بده for qa). A natural "سریع جواب بده"
  also switches an auto-mode turn to the fast provider tier.
- /help now advertises natural phrasing with examples.

## [1.13.0] - 2026-12-27

### Added
- Own-code access completion (Cycle 18): the Deploy VPS agent
  workflow now syncs a snapshot of Sylvie's own code
  (`worker/`, `agent/`, README, CHANGELOG — node_modules excluded)
  into the agent workspace at `sylvie-src/`, so she can read her
  own source from Telegram (`/vpsfile sylvie-src/worker/index.js`).
  Snapshot sync is best-effort: agent core deploys never fail
  because of it. The agent reports snapshot file count and last
  sync time in its heartbeat; `/vpsstatus` shows both, and
  `/doctor` warns when the agent heartbeat is older than 15 minutes.
- `/vpswrite <path>` + file body on following lines (owner-only):
  guarded agent-side write (workspace containment re-checked,
  directory/NUL/oversize refused, 12k char cap, atomic tmp+rename).
  The snapshot stays a draft; real code changes go through git
  (deploy-key path documented in agent/README.md).

## [1.12.4] - 2026-12-27

### Fixed
- Deploy VPS agent journal smoke-check now evaluates only lines
  after the latest agent startup banner, so poll failures logged by
  the previous process during token rotation no longer raise a
  false alarm on (re)install dispatches.

## [1.12.3] - 2026-12-27

### Fixed
- Deploy VPS agent workflow: restart the agent service on
  (re)install instead of `enable --now`, so a rotated agent token
  written to agent.env is actually picked up by the running
  process on repeat dispatches.

## [1.12.2] - 2026-12-27

### Fixed
- Deploy VPS agent workflow: deploy the Worker before provisioning
  secrets (so they bind to the live version), resolve the
  workers.dev URL via the Cloudflare subdomain API with a
  `/health/live` reachability check per candidate, and verify the
  agent token with retries (status + body echoed, result recorded
  in the job summary). First dispatch exposed the ordering/timing
  sensitivity; the installer now self-diagnoses instead of failing
  opaque.

## [1.12.1] - 2026-12-27

### Fixed
- VPS agent go-live (Cycle 16): the "Deploy VPS agent" workflow now
  matches the repository's actual secret inventory
  (`VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `VPS_KNOWN_HOSTS`,
  `CLOUDFLARE_*`) instead of requiring new ones. It generates the
  agent token in-workflow (masked, rotated per dispatch), provisions
  it to the Worker via wrangler, resolves the workers.dev URL from
  the deploy output with the Cloudflare subdomain API as fallback,
  verifies the Worker accepts the token (HTTP 200 on /agent/poll),
  pins SSH host keys from `VPS_KNOWN_HOSTS` when provided, handles
  unprivileged SSH users via passwordless sudo detection, smoke-
  checks the agent journal for poll failures, and writes a Persian
  job summary (readiness table + next steps). An optional
  `owner_chat_id` dispatch input provisions `SYLVIE_OWNER_CHAT_ID`.
- deploy.yml: `SYLVIE_AGENT_TOKEN` and `SYLVIE_OWNER_CHAT_ID` added
  to the MASTER_ENV allow-list (values still never printed).

## [1.12.0] - 2026-12-27

### Added
- VPS agent bridge (Cycle 15): the Worker stays on Cloudflare; a
  small stdlib-only Python agent on the owner's VPS provides the
  filesystem/terminal/install surface the edge runtime lacks. The
  agent never listens on a port — it polls the Worker outbound
  (`POST /agent/poll`, bearer-token auth, constant-time compared),
  executes owner-queued jobs inside a sandbox workspace, and posts
  results back (`POST /agent/result`, 24h retention in KV), which the
  Worker relays to the originating Telegram chat.
  - `/vps <cmd>` (owner-only): real shell commands on the VPS,
    cwd pinned to the workspace, scrubbed environment (the token
    never reaches child processes), timeout + output caps, optional
    `SYLVIE_AGENT_TERM_ALLOWLIST`.
  - `/vpsls [path]`, `/vpsfile <path>` — traversal/symlink-guarded
    workspace listing and reading (binary refused, capped).
  - `/vpsresult <jobId>`, `/vpsstatus` — stored-result re-read and
    bridge status (token/KV readiness, heartbeat age, queue depth);
    `/doctor` gained the same agent line plus a "token set but agent
    never connected" remediation hint.
  - Fail-closed without `SYLVIE_AGENT_TOKEN` (endpoints answer 503,
    commands explain setup) and requires the KV binding for the
    queue; heartbeat KV writes throttled to 1/min.
  - Filter-bypass ready: `SYLVIE_AGENT_PROXY` (or the standard
    `http_proxy`/`https_proxy` env) points the agent's outbound
    polling at the owner's local bypass client on an Iranian VPS.
  - `agent/` ships the agent, its stdlib unit tests (now in CI), a
    hardened systemd unit, and a Persian install guide;
    `.github/workflows/deploy-agent.yml` is a manual-dispatch
    installer driven by repository secrets (VPS_HOST, VPS_SSH_KEY,
    SYLVIE_AGENT_TOKEN, SYLVIE_WORKER_URL).

## [1.11.0] - 2026-12-27

### Added
- Self-diagnostics, self-repair, and guarded self-modification
  (Cycle 14). A Worker has no filesystem, terminal, or package
  manager, so these are the honest edge equivalents:
  - `/doctor` — capability matrix (KV bound, webhook secret,
    allowlist, owner mode, per-provider configured state), open
    circuit breakers, quarantined-corrupt-data counts, recent
    coarse error codes, and exact remediation hints naming the
    missing configuration (secret names only, never values).
  - KV self-repair: corrupt or wrong-shape stored JSON (memory
    scopes, knowledge corpora, owner lists) is quarantined to
    `sylvie:quarantine:<key>:<ts>` for forensics, the poisoned key
    is deleted so the next save starts clean, and a persistent
    counter is bumped — instead of failing silently on every turn.
  - `/selfrule` / `/selfrules` / `/clearselfrules` — owner-only
    persistent behavior rules injected into every system prompt
    (bounded: 20 rules × 300 chars, injection-marker scanned at
    write time, two-step confirm to clear). Gated fail-closed by
    `SYLVIE_OWNER_CHAT_ID`; unset means the whole surface stays
    disabled with setup guidance.
  - `/term` — owner-only sandboxed utility terminal with a curated
    deterministic allowlist (echo, sha256, base64, len/case/reverse,
    JSON pretty-print, uuid, rand). No network, no filesystem, no
    eval — unreachable by construction; input/output hard-capped.
  - `/propose` / `/proposals` / `/delpropose` — owner-only
    self-improvement queue persisted in KV across deploys.
- Bare `/term`, `/selfrule`, `/propose` now reply with usage
  examples instead of falling through to the AI pipeline.

### Fixed
- Telegram formatter: underscore emphasis now requires word
  boundaries, so snake_case identifiers printed in <code>
  (e.g. SYLVIE_OWNER_CHAT_ID) no longer render as italic fragments.

## [1.10.0] - 2026-12-27

### Added
- Black-hat branch, implemented as defensive attacker-technique
  literacy (Cycle 13): authorized testing, labs/CTFs, and hardening
  only — no offensive tooling against third-party systems.
  - `/secretscan <code/text>` — gitleaks-style secret-pattern scan
    (PEM keys, AWS/GitHub/Stripe/Slack/Google/npm tokens, URL
    credentials, JWTs, generic assignments). Findings are masked,
    located by line/column, placeholder-filtered, and capped;
    replies lead with "rotate/revoke first".
  - `/codescan <code>` — heuristic dangerous-pattern scan (eval,
    Function constructor, innerHTML, SQL string concatenation and
    f-strings, pickle, unsafe YAML load, shell execution, TLS
    verification off, weak password hashing, Math.random secrets,
    wildcard CORS), each finding with severity and a fix hint.
    Explicitly not a taint analysis.
  - `/lookalike <your-domain>` — local typosquat permutation
    generator (omission, transposition, keyboard neighbors,
    homoglyphs, vowel swaps, hyphenation, TLD swaps, brand combos)
    for monitoring your own brand. Generation only — no DNS probing.
  - `/attack <description>` — attack description mapped to curated
    MITRE ATT&CK techniques with Persian defensive guidance.
- Security preset enrichment: `blackhat`/بلک‌هت aliases, attacker-
  mindset routing keywords, the four new tools, and a focused-prompt
  rule scoping offensive knowledge to defense/authorized labs.
- Header audit: Cross-Origin-Opener-Policy check and deprecated-
  header warnings (HPKP, Expect-CT, legacy Feature-Policy).
- Password audit: leet normalization now also folds `4` to `a`.

### Fixed
- Lookalike generator: round-robin category selection so the capped
  display covers every permutation family; registrable-brand
  extraction now handles subdomains and multi-part suffixes (co.uk).
- Secret scan: the AWS documentation example key is allowlisted
  (matching upstream gitleaks behavior).

## [1.9.0] - 2026-12-27

### Added
- Grey-hat security toolbox (Cycle 12) — deterministic, dependency
  free, all local except the guarded header fetch:
  - `/headers <url>` — passive HTTP security-header audit behind the
    SSRF guard (HSTS, CSP incl. Report-Only detection, nosniff,
    clickjacking, Referrer-Policy, Permissions-Policy, cookie flags,
    technology leakage) with a 0–100 score and letter grade.
  - `/passaudit <password>` — zxcvbn-inspired strength audit:
    pool entropy minus pattern penalties (common-password list with
    leet normalization, repeat runs, sequences, keyboard walks,
    years), score 0–4, and crack-time estimates for throttled-online,
    slow-hash-offline, and fast-hash-offline attackers. The password
    is never echoed, stored, or logged; the reply warns that it
    remains in the chat history.
  - `/hashid <hash>` — hash-format identification by shape (bcrypt
    with cost factor, Argon2, sha512crypt, MD5/NTLM ambiguity, hex
    lengths, base64-wrapped digests) with hashcat modes.
- Security skill preset: grey-hat authorized-testing framing in the
  focused prompt, new aliases (`greyhat`, گری‌هت) and keywords
  (هدر، قدرت رمز، شناسایی هش، فیشینگ…), and the new tools routed.
- Touch path: «🛡 امنیت و حسابرسی» submenu in the tools menu lists
  the security commands (generated from the catalog).

### Changed
- `/jwt` now flags risks: `alg=none`, unknown algorithms, suspicious
  `kid`, sensitive claims (password/secret/…) in the payload, and
  missing `exp`. Parse errors are generic (no engine-message leak).
- `/url` adds phishing-oriented risk warnings (userinfo `@` trick,
  IP-literal hosts, punycode/homograph domains, shorteners, HTTP,
  sensitive query keys) and escapes all parser output.

## [1.8.0] - 2026-12-27

### Added
- Full security audit hardening (Cycle 11):
  - RAG prompt-injection scan at knowledge recall (OWASP): chunks
    with injection markers — English or Persian phrasings, fake
    framing fences, invisible-Unicode smuggles — are excluded from
    prompts, remain stored, and are marked ⚠️ in `/knowledge`.
    Invisible characters are also stripped at ingest.
  - CI security gates: secret-shaped string scan and
    `npm audit --audit-level=high` on every run; Dependabot weekly
    updates for npm (`/worker`) and GitHub Actions.
  - Log scrubbing: token-shaped substrings (Telegram bot URLs,
    provider keys) are redacted from every log field.
  - Security headers on all HTTP responses: `Referrer-Policy:
    no-referrer` and `X-Frame-Options: DENY` alongside the existing
    `nosniff`/`no-store`.
- Two-step confirmation for destructive commands: `/forget` and
  `/forgetknowledge` ask first, with the safe choice (لغو) as the
  leftmost button; cancelling preserves data.

### Changed
- Knowledge corpus now has a reachable byte budget (256 KiB of
  chunk text per chat, oldest evicted first) in addition to the
  300-chunk cap.
- Arithmetic evaluator input capped at 500 characters to bound
  recursion depth on adversarial nesting.
- README security section documents third-party processors (QR,
  image, TTS and search tools send content to external APIs).

### Notes
- Audit residuals (documented, accepted): the webhook secret and
  chat allowlist remain owner-configured (MASTER ENV flow sets
  them); the in-isolate AI rate limiter is approximate across
  isolates (Cloudflare Rate Limiting binding / Durable Object is
  the upgrade path); phrase scanners cannot catch every paraphrase
  — framing and deterministic dispatch remain the primary boundary.

## [1.7.0] - 2026-12-27

### Added
- Self-learning knowledge engine (`worker/sylvie/knowledge.js`): every
  chat can teach Sylvie from text, files, and the web; material is
  chunked (~900 chars with overlap), hashed (SHA-256) for dedupe,
  secret-redacted, and recalled in later turns by BM25 + TF-IDF cosine
  scoring over Persian-aware terms — no embedding model or extra
  binding required. Chunks carry source/title/hash provenance and are
  framed as untrusted data before reaching a model.
- `/learn <text|url>` learns deterministically (no provider call,
  confirmation counted); documents with a «یاد بگیر» caption, pages
  fetched via `/fetch`, and learn-by-reply («یاد بگیر» on any message,
  including on Sylvie's own replies) also teach the bot.
- `/knowledge` (optionally `/knowledge <query>` to search) lists
  learned chunks per source; `/forgetknowledge` clears them without
  touching `/remember` facts. A «📚 مشاهدهٔ دانش» button on learn
  confirmations and a «📚 دانش من» row in the tools menu give a touch
  path; `/status` shows the learned-chunk count.

### Changed
- Long-term memory (`/remember`) now dedupes identical facts in place
  (refresh instead of appending) and recall boosts exact-phrase hits.
- `/fetch` renders cleaned readable text (script/style stripped,
  navigation noise removed) and ingests the page as knowledge.
- Document pipeline reads once up to the 256 KB learning cap and
  slices the prompt head — the tail is learnable without ending up
  in the prompt unless asked.

### Notes
- Knowledge lives in KV (`sylvie:knowledge:<chat>`) when `SYLVIE_KV`
  is bound, otherwise in a bounded in-isolate map; the mode is stated
  honestly in `/knowledge` and `/status`. Caps: 300 chunks/chat,
  60k chars/ingest input.

## [1.6.0] - 2026-12-27

### Added
- Explicit HTTP semantics: public endpoints accept GET/HEAD only
  (405 with `Allow` otherwise), POST is reserved for the Telegram
  webhook at `/`, and unknown paths are 404 for every method.
- `/health` now reports the release `version`, configuration
  *presence* booleans (never values), and `degraded` when any
  provider circuit is open; `/health/live` carries the version too.
- Reproducible deployment: `worker/package-lock.json` pins Wrangler
  4.177.0; CI and deploy install it with `npm ci` (with npm cache)
  instead of a floating global `wrangler@4`, and CI additionally
  runs a Wrangler dry-run bundle validation.
- `SECURITY.md` with supported versions and private reporting
  guidance.

### Changed
- Menu navigation now edits the current message in place (tools
  menu, main-menu return, skill/mode confirmations) with an
  automatic fresh-message fallback when the original is gone;
  Telegram's "message is not modified" is treated as success.
- Image/TTS help screens are true submenus with a way back to the
  tools menu; status/export/new-chat form their own session row,
  and skill/mode toasts are complete confirmations
  ("فعال شد: …").
- Chat journey cleanup: web-search and document progress receipts
  are reused as the AI placeholder and edited into the final
  answer; vision results and voice transcripts replace their
  receipts; image/TTS progress messages are deleted after the
  media is delivered.
- Externally sourced model context (web findings, uploaded
  document text, recalled long-term memory) is framed per call
  with a random marker and labeled untrusted data — defense in
  depth; deterministic dispatch outside the model remains the
  actual tool boundary.

### Fixed
- A total provider failure no longer abandons a stuck
  "thinking…" placeholder above a separate error message; the
  placeholder itself becomes the error.
- Unknown/stale callback buttons (and malformed callback
  payloads) are answered with a visible toast and a structured,
  length-only log instead of silently spinning or throwing.
- `readTextCapped` cancels streams at the character cap instead
  of buffering up to 4 bytes per allowed character.
- Skill-preference persistence failures are logged instead of
  swallowed silently.


## [1.5.0] - 2026-12-27

### Changed
- Telegram UI/UX hardening from two evidence-based persona audits
  (UI review and UX journey review, complaints verified by rendered
  probes before fixing):
- One welcome builder for `/start` and the callback menu; returning
  to the menu mid-conversation now shows a compact status-only
  welcome (~160 chars) instead of repeating the full greeting +
  examples (~770 chars).
- Processing-mode keyboard gains the missing way back: an explicit
  "auto" button next to fast/uncensored.
- Skill/mode selection taps now send exactly one message
  (confirmation with the updated keyboard attached) instead of a
  confirmation plus a full repeated menu, and answer the callback
  with a toast naming the choice.
- Image/TTS help screens are reachable from the tools menu (their
  callbacks existed but no button pointed at them).
- `/help` lines now carry each command's usage; the tools menu
  hints at `/skill`; `/skills` is one scannable line per skill
  (1756 -> 1298 chars); `/status` gives healthy providers a single
  line each (2615 chars/64 lines -> ~1565/34) while failures and
  open circuits keep their detail lines.
- Welcome makes the automatic skill state explicit when no sticky
  skill is pinned; the status/clear row sits above the mode row.


## [1.4.0] - 2026-12-27

### Changed
- Professional skill engine in `worker/skills.js`: every preset now
  carries routing metadata (Persian/English aliases, trigger keywords,
  examples, relevant tools) and a machine-readable skill manifest
  (`buildSkillManifest`) alongside the existing tool manifest.
- Per-message skill routing with explicit precedence: one-shot
  `/<skill> ...` prefix > sticky user skill > automatic intent
  detection (when the sticky skill is general/unset) > general
  default. Ambiguous messages stay safely on the default skill.
- New `/skill` command (also in the native Telegram menu):
  `/skill` shows the active state, `/skill <name>` pins a skill
  (ids and aliases accepted), `/skill auto` returns to automatic
  routing. All seven presets are now selectable via buttons.
- Skill selection persists per chat in the memory store (KV when
  bound, bounded in-isolate map otherwise), with a negative cache so
  auto-mode users do not trigger a KV read on every turn.
- Progressive disclosure for prompts: each turn now sends a compact
  skill-focused capability block (~1k chars) with the core rules and
  only the active skill's relevant tools, instead of the full
  ~3.8k catalog prompt. The full catalog remains available via
  `/help` and `/skills` (now with per-skill examples).
- Skill names in menus come from the registry only (removed the
  drifted hard-coded name map in the callback menu).
- Routing decisions are logged as structured `skill_routed` events
  (skill + source only, never user text).

### Fixed
- The `/fetch` error shown to users is now generic; details stay in
  logs (last remaining raw error string).


## [1.3.0] - 2026-12-27

### Security
- Gemini API keys are no longer sent in request URLs; all Gemini calls
  use the `x-goog-api-key` header (router, unified pipeline, inline
  query, vision) — keys stay out of URLs, proxies and error paths.
- Optional owner allowlist `SYLVIE_ALLOWED_CHAT_IDS`: when set, only
  listed Telegram chats are served (message, callback and inline
  paths); deploy workflow passes it through like the other secrets.
- Per-chat AI rate limit (60 provider calls/minute, sliding window)
  on the unified and inline paths, with a clear user notice.
- Telegram file downloads (document, vision, voice) are capped at
  20 MiB using a streamed, cancel-on-overflow reader, with a
  `file_size` precheck before downloading.
- Every Telegram send and file fetch now has a bounded timeout.

### Changed
- `/health` reports `catalogHash` and `uptimeMs`; `/status` shows the
  last failure kind when a provider's last call was not a success.
- All plain `OK` webhook responses (plus 401/413) go through one
  helper with `Cache-Control: no-store` and `X-Content-Type-Options:
  nosniff` headers.
- Pipeline error messages shown to users are generic; details stay in
  structured logs with capped error strings.
- GitHub Actions are pinned to full commit SHAs.
- `compatibility_date` moved from 2024-01-01 to 2025-01-01 after
  reviewing every flag in between; none affects an API used here.

### Fixed
- Hung Telegram/provider sockets can no longer hold the pipeline
  forever (bounded `fetchWithTimeout` on all awaited sends/fetches).


## [1.2.0] - 2026-12-27

### Added

- Webhook hardening: 1 MiB request-body cap, in-isolate duplicate `update_id` suppression (15-minute TTL, bounded), and Telegram `allowed_updates` restricted to handled update types.
- English-localized Telegram command menu registered at deploy time alongside the Persian fallback menu.

### Changed

- Native Telegram menu now includes runtime commands (`/start`, `/clear`, `/memory`, `/forget`) in addition to catalog commands.
- Provider failures are classified as transient vs permanent; only transient failures (408/409/425/429/529/5xx/timeout/empty) trip the circuit breaker.
- CI test jobs are cancellable when superseded and bounded by timeouts; production deploys are serialized and never cancelled midway.

## [1.1.0] - 2026-12-27

### Added

- Telegram-native command menu: `setMyCommands` registered from the tool catalog at deploy time.
- This changelog.

- Catalog-aware system (`TOOL_CATALOG`): the system prompt, `/help`, `/skills`, menus, and the MCP-style tool manifest are all generated from one registry; a drift-guard test keeps exports and catalog in sync, so new skills/tools announce themselves everywhere automatically.
- Health endpoints: `GET /health` (public-safe JSON status) and `GET /health/live`.
- Inline-mode web search for news/search intents.
- Date-aware system prompt (today's UTC date) for anchored "latest news" answers.
- `/skills` command listing all skills and tools deterministically.

### Changed

- CI on `actions/checkout@v5` / `actions/setup-node@v5`, Node 22, wrangler@4.
- Unified search-intent detection (`detectSearchIntent`: punctuation- and Arabic-script-tolerant), shared by chat and inline routing.
- Streaming-capped downloads (`readTextCapped`) for `/fetch` and document ingestion instead of buffering whole bodies.

### Fixed

- News queries ("چخبر؟") are answered from live web search instead of training-data caveats about having no internet access.
- Bare search commands ("سرچ کن" with no topic) now search the day's headlines instead of falling through to general chat.

## [1.0.0] - 2026-12-27

### Added

- Unified product: Sylvie core + Telegram bot merged into a single Cloudflare Worker, auto-deployed from `main`.
- 35-tool deterministic skill set, long-term memory (KV or isolate), multi-provider router with circuit breaker and failover, one-paste `SYLVIE_MASTER_ENV` deploy flow.
