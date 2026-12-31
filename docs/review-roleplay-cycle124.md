# Cycle 124 — Bot-self ID grounding + fly-brain grounding (steps 0–26)

Scope note: this cycle fixes the two defects observed in a real group chat
(transcript read in-session only, never saved): (1) Sylvie fabricated her own
numeric Telegram ID when asked in natural language; (2) her fly-brain answer
recited generic neuromorphic boilerplate with invented connectome numbers
and never mentioned this repo's own cognitive layer.

## Research (steps 1, 7, 15)

- **Bot API `getMe`** is the canonical way to learn the bot's own record:
  no parameters, returns `User`/`BotFullInfo` with `id`, `is_bot`,
  `first_name`, `username` (Bot API 10.5 adds `active_usernames`).
  Sources: https://core.telegram.org/bots/api (`getMe`),
  https://www.conferbot.com/blog/telegram-bot-api-10-5-changes (BotFullInfo shape).
  No cloning needed: the fix is ~60 lines in the existing identity module,
  following its established Bot API probe pattern (timeout, cache, honest null).
- **FlyWire whole-brain connectome**: 139,255 neurons, ~54.5M chemical
  synapses, adult female *Drosophila* (Dorkenwald et al., Nature 2024,
  doi:10.1038/s41586-024-07558-y). Hemibrain is a *partial* central-brain
  volume (~36% of neuropil), not a whole brain — scaling it up is wrong.
  Sources: https://www.nature.com/articles/s41586-024-07558-y ,
  https://v2-dev.virtualflybrain.org/docs/concepts/neuron-counts/ .
  Confirmation-bias check (step 15): the previously hallucinated
  "100,000 neurons / 400,000 synapses" matches neither dataset; the grounded
  block now quotes only the verified pair and names hemibrain's partial scope.
- Sylvie's own layer already implements the LIF scheme the generic answer
  described abstractly: `worker/sylvie/cognitive/neural-core.js` (sparse LIF,
  CSR arrays, leak 0.95, threshold 1.0, refractory 3, one-tick delay;
  independent reimplementation, params inspired by MIT-licensed
  `snedea/flybrain` — see `THIRD_PARTY_NOTICES.md`). Loihi/SpiNNaker are
  **not** connected to this project; the grounded block says so explicitly.

## Fixes (steps 2–6, 8–9)

- `worker/sylvie/identity.js`
  - `resolveBotSelfIdentity(token)`: Bot API `getMe`, per-isolate cache
    (10 min success / 60 s failure), 4.5 s timeout, honest `null` on failure.
  - `isBotSelfIdQuery()`: recognises «آیدی سیلوی/ربات/خودت», `/id bot`,
    "what is your numeric id?" — while never hijacking «آیدی من/خودم»
    (speaker) or `@username` lookups.
  - `resolveTargetIdentity`: bot-self branch renders a dedicated
    «🤖 شناسهٔ عددی خود سیلوی (ربات)» card from getMe, or an honest
    not-found that contains **no number at all**.
  - Bare `/id` now also appends the labelled bot section.
  - `buildIdentityGroundingLines` accepts `botSelf`/`token` and grounds the
    bot id for the LLM.
- `worker/skills.js`
  - Natural-language bot-self asks (including the vocative form
    «سیلوی آیدی عددیش رو اسکن کن») rewrite deterministically to
    `/id __bot_self__` — they never reach the LLM.
  - Exposure/leak detection defers to the bot-self branch.
  - `/help` and the capabilities doctrine document `/id bot`.
- `worker/index.js`
  - AI pipeline resolves the bot id once per turn (cached) and injects it
    into `buildNowGroundingBlock102`; the anti-fabrication line now covers
    the bot's own id explicitly.
  - Fly-brain turns (مگس/کانکتوم/hemibrain/flywire/neuromorphic/…) get a
    verified-facts grounding block (FlyWire numbers + own neural-core).
- Tests: `test/test_bot_self_id.mjs` (registered in `worker/package.json`).
  Mutation check: forcing `isBotSelfIdQuery` to `false` fails the suite;
  restored code passes.

## Role-play review (steps 20–21)

### Gholam Hossein Askari → talking to Amir Zarei (UI)

«امیر، رفتم تو پروژه گردش کردم. کارت‌های `/id` بد نیستن، ولی وقتی تو گروه
از خود سیلوی آیدیش رو پرسیدم، هیچ بخشی با برچسبِ خودِ ربات نبود؛ آدم قاطی
می‌کنه که عددِ مالِ کیه. یه بخش مجزا با ایموجی ربات لازم بود — حالا اضافه
شده و کنار «شناسهٔ شما» واضح دیده می‌شه. راستش کارت‌ها تو گروه هنوز طولانی‌ان
و چندبخشی‌ان؛ ولی این عمدیه چون ریپلای و فوروارد و چت همه توش هستن. دکمه‌های
کپی هم سالم‌ن.»

Fixes applied: labelled bot section in bare `/id` and in `/id bot`; the
Cycle 123 button word-cut fix remains in place. Remaining known UI debt
(unchanged, honest): group `/id` cards are information-dense by design.

### Mohammad Jamshidi → talking to Hossein Karami (UX)

«حسین، تجربه‌م این بود: به زبان خودمون پرسیدم "آیدی عددیش رو اسکن کن" و
سیلوی یه عدد ساختگی گفت؛ صاحبش مجبور شد جلوی همه تصحیحش کنه. خیلی بده.
حالا همون عبارت مستقیم میره به `/id bot` و جواب از تلگرام میاد، نه از حدس.
اگه تلگرام جواب نده، صادقانه میگه نمی‌دونم و عدد نمی‌سازه. توی راهنما هم
مسیرش پیدا می‌شه: `/id bot`. یه کندی کوچیک داره: اولین بار در هر محیط،
یه درخواست getMe میره که بعدش کش می‌شه.»

Fixes applied: deterministic natural-intent routing (incl. vocative form),
honest fallback, `/help` discoverability line. Remaining UX debt: none
blocking; cold-isolate getMe latency (~one API call, then cached 10 min).

## Self-doubt audits (steps 14–15, 22–23)

- "Did I really fix it?" → mutation check above; new suite fails on the
  broken classifier, passes on the fix. Pre-existing suites re-run.
- "Was the research current/correct?" → Bot API 10.5 `getMe` shape and
  FlyWire 2024 numbers re-verified against primary/official sources this
  cycle; hemibrain partial-scope caveat recorded to avoid the old scaling error.
- "Confirmation bias?" → the first natural-intent test failed (vocative
  «آیدی عددیش» after prefix-stripping); the fix came from that failure,
  not from the initial design. Speaker «آیدی من» and `@username` cases are
  pinned as negatives in the suite.
- "Were the role-play complaints valid?" → both complaints trace to the
  observed transcript behaviour and to rendered-card inspection in tests;
  items not changed (dense group cards) are stated as such.

## Security audit (step 16, this cycle's surface)

- `getMe` URL host is the fixed `api.telegram.org`; no user-controlled URL,
  method, or parameters. Token travels only in the standard Bot API path
  (same pattern as existing probes) and is never logged.
- Bot cache is in-isolate only, keyed by token, bounded (4 entries),
  cleared by `resetLocalDirectory()` / test reset; failures cached 60 s to
  avoid hammering the API.
- The bot's numeric id is a public identifier (present in every bot
  message context); exposing it via `/id bot` matches Telegram semantics.
- Grounding inputs are sanitised with the existing
  `sanitizeDisplayLabel`/`normalizeUsername` before prompt injection.
- No new secrets, env vars, or dependencies. Full-project re-audit
  remains tracked in `docs/security-scan.md` (open items unchanged).

## Verification (steps 10–13, 18–19, 25–26)

- `node test/test_bot_self_id.mjs` — pass.
- `node test/test_identity.mjs` — pass (incl. end-to-end webhook/AI grounding).
- Full `npm test` chain in `worker/` — see PR/commit message for the run.
