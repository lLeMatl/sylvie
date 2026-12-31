# Cycle 125 — Plain-Persian commands + same-family hallucination fixes (steps 0–26)

Scope: commands must not require the `/` prefix — plain Persian (including
colloquial forms) must reach the same deterministic handlers, and the
same-family defects as Cycle 124 (local facts invented by the LLM when a
phrase fell through) must be closed.

## Survey method (steps 0, 14–15)

A corpus of ~70 realistic Persian phrases was run against
`detectNaturalCommandIntent` before the fix. Measured gaps included:
«راهنما رو نشون بده», «حافظه‌م رو نشون بده», «دانشت رو نشون بده», VPS
status/ls/plan/feeds/pdf/write/result, owner self-rules and proposals,
`/prompt`, `/sql`, `/table`, `/sentiment`, `/diff`, bot version, member
count, plain-word web search — all `null`, i.e. handed to the LLM, which
could then invent memory contents, VPS state, versions and counts.
Two active misroutes were also found:

- «فایل‌های روی سرور رو لیست کن» → `/vps` with garbage args (should be `/vpsls`).
- «قوانین مالک رو نشون بده» → `/vpscron`: the space-stripped compact
  matcher fabricated the needle «کرون» across «مالک رو نشون» (`…ک‌رو ن…`).
- Bare `/learn` was aliased to the self-heal handler in the dispatch
  chain, making its own usage reply unreachable (dead code).

## Research (steps 1, 7)

No drop-in clone fits: the runtime is a Cloudflare Worker in JS with
deterministic role gates, and the need is Persian colloquial imperative
phrasing — not ML classification. What was borrowed as *conventions*
(no code copied, nothing vendored):

- Standard Persian normalization practice (fold Arabic ي/ك to ی/ک, ة→ه,
  ZWNJ/space equivalence, Persian-digit folding) — the same conventions
  used by the Hazm library (https://github.com/roshan-research/hazm) and
  documented for Persian search normalization; Sylvie's `normFa` already
  implements them and the new layer reuses it.
- Filter-style command routing (python-telegram-bot `CommandHandler` /
  `filters.COMMAND` model, https://docs.python-telegram-bot.org): a
  phrase either matches a handler deterministically or stays
  conversational — never a fuzzy guess. The existing rewrite-to-slash
  architecture already follows this; Cycle 125 widens the phrase set.
- Token-boundary matching instead of raw substring search on a
  space-stripped copy (the کرون cross-word fabrication above).

## Fixes (steps 2–6, 8–9)

- `worker/skills.js`
  - `has()` compact matching now requires a token-boundary touch
    (start or end), killing cross-word fabrications while keeping
    «می شود»~«می‌شود» and spaced «زمان بندی» working.
  - New plain-Persian layer (before all generic fallthroughs):
    `/help`, `/skills`, `/memory`, `/knowledge`, `/cogstats`, `/doctor`
    (version + health), `/status` (active model), `/info` (member count,
    «مال کیه» without an explicit آیدی word), `/learn` (body required;
    bare «یاد بگیر» stays with learn-by-reply), `/prompt`, `/sql`,
    `/table`, `/sentiment`, `/diff` (body required), `/password`,
    `/time`, `/quote` expansions, `/selfheal`, `/term`, owner
    `/selfrule(s)`/`/clearselfrules`, `/propose(s)`/`/delpropose`
    (Persian digits converted), and the VPS family: `/vpsstatus`,
    `/vpstools`, `/vpsls` (now before the generic `/vps` runner),
    `/vpsplan` list/status/resume/run-shorthand, `/vpsfeeds`
    add/del/scan/list, `/vpspdf` info/extract/replace, `/vpswrite`
    (path + content required), `/vpsresult` (real job-id shape only),
    interactive `/vpsbrowser` session verbs, `/redevalpack`, recipes by
    Persian name (ریسک انتشار / گزارش تحقیق / اسپرینت) with or without
    the word «رسپی».
  - Scheduler list asks («کارهای زمان‌بندی‌شده چیان؟») return an empty
    (list) arg instead of leftover words as a bogus schedule.
  - Web search: «تو وب جستجو کن X», «X رو سرچ کن», «آخرین اخبار رو بگو»
    route to `/search`; `detectSearchIntent` learned the same shapes.
  - Base64 encode verb («انکود کن») added (decode already worked).
- `worker/sylvie/identity.js`: «آیدی عددی تو چنده؟» now resolves to the
  bot-self branch (عددی/تلگرام may intervene); bare `/id تو` and
  `/id خودت` also mean the bot.
- `worker/index.js`
  - Bare `/learn` removed from the self-heal condition; its usage
    reply is reachable again (found dead by inspection).
  - Bot version grounded in the AI prompt (`RELEASE_VERSION`), and the
    grounding doctrine generalized: any number about this bot/chat/
    project comes only from the block or a tool result this turn.
  - Userbot *private* surface: any recognized natural command now
    dispatches like its slash form (was: only /id-family + /free).
    The synthetic webhook re-applies all role/owner gates.
- `worker/sylvie/access.js`: `/forget` and `/forgetknowledge` join the
  owner-only natural-rewrite pre-refusal, so a guest Persian erase ask
  gets the up-front refusal instead of a dead confirmation button.

Precision guards (verified by negative tests): conceptual questions
(«راهنمای سفر…», «پرامپت چیست؟»), speaker-self asks («آیدی من»), other
topics («حافظه کامپیوترم»), and non-bot-directed rules stay
conversational. Two honest non-routes remain: «تو چه مدلی هستی؟»
(identity small-talk; the dashboard route needs an «الان/فعال/وضعیت»
cue) and group messages on the *userbot* surface (only /id-family is
deterministic there by design; the bot surface handles the rest).

## Role-play review (steps 20–21)

### Gholam Hossein Askari → talking to Amir Zarei (UI)

«امیر، رفتم همه‌چیز رو گشتم. صادقانه بگم ظاهر راهنما هنوز یه پیام خیلی
دراز و فشرده‌ست (نزدیک سقف تلگرام)، اسکن کردنش سخته؛ این رو با فیکس امروز
حل نکردم، چون جا تنگه و کاتالوگ بزرگه. ولی یه چیزو چک کردم: دکمه‌ها و
کارت‌های آیدی سر جاشونن و حالا توی /id بری هم بخش خود سیلوی جدا دیده
می‌شه. راه پیدا شدن دستور فارسی هم توی راهنماست (/id bot).»

Applied this cycle: none of the remaining density is new — it is stated
as open UI debt, not claimed fixed. The discoverability line and
labelled sections from Cycle 124 remain.

### Mohammad Jamshidi → talking to Hossein Karami (UX)

«حسین، قبلا برای هر کاری باید اسلش می‌زدم و اسم انگلیسی دستور رو حفظ
بودم؛ فارسی می‌گفتم یا نمی‌فهمید یا جوابش رو از خودش درمی‌آورد — مثلا
می‌پرسیدم چی یادته و یه چیزایی می‌گفت که نگفته بودم بهش. حالا همون
فارسیِ خودمون میره سراغ کار واقعی: حافظه و دانش رو نشون میده، وضعیت
سرور رو میگه، مدل و نسخه رو از خودش نمی‌سازه. تو گروه هم وقتی صداش
می‌کنم («سیلوی …») فارسی می‌فهمه؛ بدون صدا کردنش عمدا ساکت می‌مونه که
شلوغ نکنه.»

Fixes applied: the whole plain-Persian layer above; group addressing
semantics intentionally unchanged (silence for unaddressed chatter is
the documented access policy, not a bug).

## Self-doubt audits (steps 14–15, 22–23)

- Mutation check: reverting the token-boundary rule to raw substring
  makes `test/test_persian_commands.mjs` fail on the کرون case;
  restored code passes.
- The identity suite caught one real regression during development
  (early «مال کیه» route hijacking «آیدیش چنده» → /id); fixed by
  excluding explicit آیدی/شناسه asks from the /info route, both suites
  green after.
- Confirmation-bias check: the spaced «زمان بندی» case failed the
  first both-ends-boundary rule; the rule was loosened to
  start-or-end boundary based on that failure, with the cross-word
  fabrication case still pinned as a negative.
- Research recency: normalization/filter conventions are stable,
  long-standing practice (Hazm, PTB docs); no fast-moving dependency
  was adopted, so there is no version-drift risk this cycle.

## Security audit (step 16, this cycle's surface)

- Every new natural route rewrites to the *same* slash handler with
  the *same* downstream gates (owner/agent gates, confirm buttons).
  No handler gained reachability it did not already have via slash.
- Guest erase asks: `/forget*` added to `OWNER_ONLY_REWRITE_RE`
  (pre-refused for non-owners, matching Cycle 121 policy).
- `/vpswrite` natural form requires an explicit path + content in the
  same message and still passes `agentGateReply`; `/vpsresult`
  requires a real `job-…` id shape (no guessing ids for the LLM).
- `/term`, `/selfheal`, self-rules, proposals, recipes and the whole
  VPS family keep their existing owner/agent gates in the handlers.
- Token-boundary matching reduces unintended command hijacking from
  ordinary sentences (cross-word substring fabrications).
- No new secrets, env vars, endpoints, or dependencies.
- Unchanged open items (not this cycle): guest self-forget policy
  decision, empty `/term` allowlist, full `detect-object-injection`
  triage — still tracked in `docs/security-scan.md`.

## Verification (steps 10–13, 18–19, 24–26)

- `node test/test_persian_commands.mjs` — pass (mutation-verified).
- `node test/test_identity.mjs`, `test_bot_self_id`, `test_pipeline`,
  `test_access_policy`, `test_cognitive_e2e` — pass.
- Full `npm test` chain, agent tests, `npm audit` — see PR/commit.
