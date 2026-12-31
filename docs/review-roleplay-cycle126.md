# Cycle 126 — Professionalisation tranche: paginated menus, visible /term allowlist, object-injection triage (steps 0–26)

Scope: «حرفه‌ای‌تر کن» — professionalise the surfaces that were visibly at
their limits, with the full 26-step ritual: survey everything first,
research prior art, debug/improve/test/re-improve loops, a security-first
audit, self-doubt passes (including outdated-research and confirmation-bias
checks), and roleplay reviews whose complaints must end in real fixes.

## Survey method (steps 0, 14–15)

Measured before any edit (codepoints):

| Surface | Owner | Guest | Ceiling |
|---|---|---|---|
| `/help` text | 3998 | 3586 | Telegram 4096 |
| tools menu text | 3960 | 3589 | Telegram 4096 |
| skills text | 1392 | 1392 | — |

Both catalog menus sat ~100 chars under Telegram's hard limit: **any**
new catalog command would silently break `/help` and the tools menu in
production (the pipeline guard only fails CI, after the fact). The
workaround history (trimming padding in Cycle 67/124) had run out.

Second measured gap: the VPS agent enforces `SYLVIE_AGENT_TERM_ALLOWLIST`
(empty = every `/term` command runs unrestricted), but the heartbeat
payload carried only version/uptime/browser/stats/voice/userbot/cron —
**the allowlist state was visible nowhere except the agent's own startup
log on the VPS**. `/doctor` showed the *chat* allowlist, never the *term*
allowlist. An unrestricted agent looked identical to a locked-down one.

Third: `detect-object-injection` (eslint-plugin-security) had been
carried as "untriaged" for five audit rounds (323 findings at last
count). This cycle ran the real scan instead of estimating.

## Prior art (step 1)

grammY's keyboard guide (pagination via callback_data `page-<n>` +
`editMessageText`, answerCallbackQuery within 30 s) and the Bot API
limits it restates (callback_data ≤ 64 **bytes**, editMessageText
1–4096 chars, spinner until answered) match the shape this codebase
already uses for `skillall_page_` / `reg_page_` (Cycle 54). The fix
reuses that machinery (`buildResponsivePager`, in-place edits, silent
toast for page turns) instead of inventing a parallel system — the
existing source-lock tests for `help_p_`/`tools_p_` style callbacks
(`skillall_page_`, `reg_page_`) were the template.

## Fixes (steps 2–5, 8–12)

1. **Paginated `/help` and tools menu** (`worker/skills.js`,
   `worker/index.js`): `buildHelpPages` / `buildToolsMenuPages` pack
   catalog lines under their section headers (~1420-char budget,
   «(ادامه)» continuation headers, Persian-digit page counters).
   `/help`, `cmd_help` and `cmd_tools_menu` render page 1 with
   `help_p_<n>` / `tools_p_<n>` pager buttons plus the existing
   navigation; callbacks edit in place and clamp out-of-range pages.
   Owner/guest filtering applies per page exactly as before. Result:
   3 pages per view, longest page 1490 chars — the catalog can now
   grow by ~2.7× before pagination needs revisiting. The legacy
   single-message builders are unchanged (tests and any other callers
   keep working).
2. **Term-allowlist status end-to-end**: the agent heartbeat now
   carries `{termAllowlist: {on, count}}` — status only, never the
   command prefixes. The Worker normalizer
   (`normalizeAgentTermAllowlistHb`) keeps **only** `{on, count}` and
   would drop any command strings a rogue/buggy agent sent; a status
   flip is a capability-class change (flushes immediately like
   browser/version, never wiped by an old agent's absent field).
   `/doctor` shows the status on the VPS-bridge line and adds a
   warning hint naming `SYLVIE_AGENT_TERM_ALLOWLIST` when it is off.
3. **Object-injection triage closed** (see security doc): the real
   eslint-plugin-security scan (414 findings over 21 files) was
   analysed by write-vs-read. All 98 write sites were inspected; the
   only user-keyed copy loops (`parseAndAnalyzeUrl` query params,
   `logEvent` fields, both cross-origin header cleaners) now skip
   `__proto__` keys, and the `/vpsplan` shorthand kind lookup reads
   own keys only (`constructor` used to match the inherited
   `Object` constructor through the plain map). Everything else is
   internal keys, `Object.create(null)` maps (Cycle 122), or
   string-valued copies that cannot pollute.

## Self-doubt pass (steps 13, 22–24)

- *Confirmation bias check:* the first full-suite failures were in
  three **old** tests asserting the pre-pagination behaviour
  (one-message `/help`, owner commands on page 1). Each was updated
  to walk the pager instead of asserting the wall-of-text — the
  underlying guest-hiding and full-catalog properties are still
  asserted, now across pages. No assertion was weakened.
- *Outdated research check:* callback/limit figures were re-verified
  against current Bot API references this cycle (64-byte limit is in
  bytes; pager pattern from grammY docs), not carried over from
  memory.
- *Wrong-turn audit:* an early guest test sent `/help` from a private
  chat and failed — the owner policy correctly refuses guests in
  private (`access_private_owner_only`). The test was moved to a
  group, which is the real guest surface; the product behaviour was
  right, the test premise was wrong.
- *Remaining known gaps (honest list):* guest self-forget policy is
  still an owner decision; the `/term` allowlist **value** on the
  production VPS is still the owner's to set (now visible, not
  auto-fixed — silently inventing prefixes would be worse); the
  legacy single-message help builders remain exported for tests but
  are no longer a runtime surface.

## Mutation audit (steps 3, 25)

Three mutations, each verified red-then-green:

1. Help-pages guest filter forced to `true` → `test_help_owner_view`
   fails on the guest `/term` leak. Restored → pass.
2. Term-allowlist normalizer mutated to pass through `prefixes` →
   `test_pagination_doctor126` fails (heartbeat would store `rm -rf`).
   Restored → pass. This also proves the KV record never contains
   command strings even from a hostile agent payload.
3. URL-param `__proto__` guard removed → `test_object_injection126`
   fails. Restored → pass.

## Roleplay reviews (steps 18–21)

### غلام حسین عسکری به امیر زارعی — شکایت UI

«امیر، این `/help` یه دیوار متنه که تا تهش نرفته نمیشه فهمید کجاییم؛ نزدیک
4096 کاراکتره، یه دستور جدید اضافه کنیم تلگرام کل منو رو رد می‌کنه و کاربر
هیچی نمی‌بینه. جعبه‌ابزارم همینه. این حرفه‌ای نیست، این وصله‌چسبونیه.»

**رفع واقعی:** صفحه‌بندی با دکمه‌های «◀ قبلی / بعدی ▶» و «اول/آخر»،
شمارندهٔ «صفحهٔ X از Y»، سرصفحهٔ «(ادامه)» برای بخش‌هایی که وسط صفحه
قطع می‌شوند، و ویرایش درجا (بدون پیام جدید). هر صفحه زیر ۱۵۰۰ کاراکتر.

### محمد جمشیدی به حسین کرمی — شکایت UX

«حسین، تو `/doctor` همه‌چی هست جز اون چیزی که از همه خطرناک‌تره: ایجنت
VPS الان با allowlist خالی داره هر دستوری رو بی‌قید اجرا می‌کنه و ما از
توی ربات هیچ‌جا نمی‌تونیم ببینیمش. باید بری روی VPS لاگscreen رو بگردی.
این UX نیست، این کوریِ طراحی‌شده‌ست.»

**رفع واقعی:** وضعیت allowlist ترمینال در heartbeat (فقط روشن/خاموش +
تعداد، بدون خود دستورها) → ذخیرهٔ نرمال‌شده در KV → نمایش در خط پل VPS
در `/doctor` + هشدار صریح با نام دقیق متغیر محیطی وقتی خاموش است.
تست یکپارچه با poll واقعی ایجنت (از جمله payload خصمانه با رشتهٔ
`rm -rf /`) ثابت می‌کند دستورها هرگز به KV نمی‌رسند.

## Verification (steps 16–17, 25–26)

- `cd worker && npm test` — full chain pass (incl. new
  `test_pagination_doctor126`, `test_object_injection126`, and
  `test_help_owner_view` now registered in the chain).
- `python3 agent/test_agent.py` — ALL PASS.
- `npm audit --audit-level=high` — 0 vulnerabilities.
- eslint-plugin-security scan re-run for the triage numbers
  (414 findings / 21 files; write sites itemised in the security doc).

Carried open (owner decisions, unchanged): guest self-forget policy;
the actual `SYLVIE_AGENT_TERM_ALLOWLIST` value on the VPS.
