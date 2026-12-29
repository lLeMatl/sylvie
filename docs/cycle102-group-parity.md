# Cycle 102 — Group answers: فوق‌العاده, grounded, and actually executed (Worker 1.94.0)

_Date: 2026-12-29 · Branch: cycle102-group-parity · Status: implementation + tests green; NOT live-verified against Telegram (no bot token in the sandbox)._

## 0. The owner's directive (paraphrased, not stored as data)
«در گروه مثل پیوی عمل نمی‌کند؛ قابلیت‌های اصلیِ غیرحساس — با ظاهر فوق‌العاده و نمایش ترمینال — باید در گروه هم باشند و واقعاً عمل کنند، نه اینکه الکی بگویند.»
The attached group log was used only to locate defects; **none of its content was persisted** (no KV writes, no memory, no files).

## 1. Heart-intent parse (multi-pass)
1. Capability parity ≠ raw command access: non-sensitive owner-grade capabilities must *work* in the group, with the same craft as PV.
2. «فوق‌العاده» is a hard UI requirement — not a smaller ribbon, the real cards/terminal/code rendering.
3. «واقعاً انجام بده» — every claimed action must have a tool behind it; silence or honesty over theater.
4. Sensitive boundary UNCHANGED: owner-only, everywhere, always. Private chat stays family-only.
5. Speed («سریع») is preserved — the group edit cadence matches PV's 1000 ms; no extra round-trips were added.

## 2. OSS research (قدم اول) — genuinely performed, conclusions recorded
| Candidate | What it is | Decision |
|---|---|---|
| `jalaali/moment-jalaali` (975★) | Jalali calendar plugin for moment.js | **Not adopted** — 70 KB+ of moment surface for what the platform's Intl/CLDR already does natively |
| `muhamadzolfaghari/persian-date-native` | fast zero-dep Persian calendar | Not adopted — same reason; native Intl fa-IR *is* the Persian solar calendar |
| native `Intl.DateTimeFormat("fa-IR", …)` | platform's own CLDR calendar data | **Adopted** — verified against Nowruz anchor dates (1404-01-01 = 2025-03-21 جمعه; 1403-01-01 = 2024-03-20 چهارشنبه; 2026-12-29 = 1405-10-08 سه‌شنبه) |
| GramIO / 3x-ui / inline-mode UX writeups (fetched 2026-12-29) | Telegram bot UX: one live edited message, silent group delivery, reply threading, no walls of text | **Adopted as design constraints**: groups get the full card, delivered silent (`disable_notification`) inside a reply thread |

No repository was copied wholesale; the permission given by the owner was exercised by evaluation, and native/platform primitives won where they were strictly better (zero bytes of dependency, current CLDR data). Telegram's Bot API already ships everything we need for presentation (HTML, `<pre>`, `<blockquote expandable>`).

## 3. Defects from the log → root causes → fixes
| # | Evidence (log) | Root cause | Fix (this cycle) |
|---|---|---|---|
| 1 | `/fetch <url>` → «چشم پدر…»×2, result never surfaced | AI said «چشم» without a tool behind it; failure copy was contentless | `/fetch` failures now name the real reason (HTTP status / timeout / DNS / private-target); natural phrasings («فچ کن», «این صفحه رو بخون», «fetch», «دریافت») route to the real handler; honesty doctrine forbids success claims without a tool run |
| 2 | Screenshot fallback presented as if normal («فعلاً از سرویس آنلاین گرفتم») | wording hid that the primary path failed | fallback caption is now unambiguous: photo *may be stale*, primary failed, repair is in the self-heal ledger |
| 3 | «خامنه‌ای زنده است یا مرده؟» → promised analysis, nothing verifiable | freshness question had no search trigger | `detectSearchIntent` now recognizes the freshness family (زنده/مرده/درگذشت/آخرین وضعیت/جدیدترین…) and forces the live web pipeline with the raw question as the query |
| 4 | Voice request → echoed `🗣 "…"` text | caption looked like the whole reply | caption now reads «🎧 فایل صوتی — متن خوانده‌شده: «…»»; the actual OGG/MP3 still ships via `sendVoice`/`sendAudio` |
| 5 | «امروز دوشنبهٔ ۹ دی»… inconsistency, hallucinated Jalali | model had no clock; Intl fa-IR was available but never injected into context | **NOW grounding block** injected into every system prompt: full fa-IR (solar calendar) Tehran date-time + ISO-8601 + unix seconds; doctrine forbids reconstructing dates from memory |
| 6 | invented «122425028», inconsistent yes/no | speaker id was available but never shown to the model | speaker identity line (name + numeric id + who they are to Sylvie) injected verbatim; id validated `^\d{1,20}$` |
| 7 | asked for a link that was in the same message | attention/grounding failure of the model | mitigated by the grounding block + honesty doctrine; not fully solvable deterministically — flagged honestly |
| 8 | «اژدها» answered as literature trivia; «گاد مود در گروه فعاله» | godmode doctrine was injected based on the env flag alone, for *every* speaker including group guests | godmode doctrine now injected ONLY for the owner speaker (or zero-config PV); group prompt forbids naming internal modes/flags aloud |
| 9 | «سیلوی من کی هستم؟» → «شما یه کاربر هستید» | speaker identity never reached the model | covered by the NOW grounding block (name + id + «این شخص مالک ربات است («پدر»)»); PV family addressing unchanged |
| 10 | group output quality ≠ PV | group cards were flattened to a one-line placeholder (Cycle 80/81) per an outdated "rooms are noise" theory | group cards render the FULL staged think-card; group delivery stays silent + threaded; edit cadence 2500→1000 ms |

## 4. Security audit (قدم شانزدهم) — findings fixed
- **Prompt injection via `first_name`**: the speaker's display name flows into the *system prompt*; Telegram names are user-controlled and can carry newlines/brackets. Fixed: control characters, brackets and newlines stripped; whitespace collapsed; capped at 64 chars; numeric id validated with regex; untrusted residue cannot break the block or smuggle roles.
- Godmode/jailbreak doctrine leakage into group context: closed (owner-only injection, above).
- No new outbound hosts, no new secrets, no KV writes added, `[vars]` untouched (they are not secrets).

## 5. قدم بیستم — غلام حسین عسکری (raw group member) walks the product; complaints → fixes
_His complaint, delivered to امیر زارعی, quoted honestly:_
1. «سیلوی تو گروه فقط باهات سالو می‌کنه، کاری نمی‌کنه» → the tool routings (search/fetch) now fire on natural Persian; the full but silent card shows real progress (steps + bar).
2. «نمی‌فهمم چی شد — عکس گرفت یا نه؟» → screenshot caption states explicitly it is the *online fallback* and its freshness is not guaranteed.
3. «کادر وقتی تو گروه میاد شبیه پیوی نیست» → parity restored: identical staged card; only difference is silence and the reply thread.
4. «صداش فکر می‌کردم فقط متن رو تکرار می‌کنه» → caption now says «فایل صوتی»; the reply arrives as an actual voice note.
5. «هیچ‌کس نمی‌فهمه سیلوی به کی جواب می‌ده» → the card carries 👤 «requesterLabel» and threads the triggering message.

## 6. قدم بیست و یکم — محمد جمشیدی (group regular) walks the product; complaints → fixes
_His complaint, delivered to حسین کرمی, quoted honestly:_
1. «وقتی خطا می‌ده نمی‌دونم چیکار کنم» → every surfaced error now carries a concrete next step (HTTP code / timeout / DNS / private-target, with «دوباره تلاش کنید یا لینک دیگری بفرستید»).
2. «قول جستجو می‌داد ولی چیزی نمی‌آورد» → freshness questions route to the real web pipeline; the model is told to prefer attached live findings.
3. «ساعت و روزش الکی بود» → NOW block; /time already used the real clock — now the *model* is anchored to the same truth.
4. «من هرچی می‌پرسم انگار رباته، نمی‌فهمه من کی‌ام» → speaker identity grounding (name + id + role) injected every turn.
5. «خواب می‌کنه یا مشغول کافیه ولی هیچ‌کس نمی‌فهمه» — the typing heartbeat (~80 s) stays; the edit cadence now matches PV.

## 7. What is NOT fixed / honest limits
- Live Telegram delivery path (Bot API sendVoice/sendPhoto bytes, Telegram-side fallbacks) is untestable from the sandbox; smoke suite covers the wire shapes with a mocked Bot API. If the *user's client* dropped actual audio, that is client-side — the worker now logs the real send result.
- «Link already in the same message» attention failures cannot be deterministically prevented without server-side memory extraction per turn; mitigated, not solved.
- Freshness-search detection is heuristic; borderline phrasings («تحریم چی شد؟») still fall through to the model — deliberately conservative to avoid hijacking conversational turns.
- `/fetch` explicit-command routing was already correct; the «چشم» replies were the model's, not the handler's — our fix is the doctrine + honesty layer, plus real verification UX.
- The group log itself was not persisted anywhere (per explicit instruction).

## 8. Verification
- `npm test` (all five suites, incl. new Cycle 102 source/behavior tests): **311 checks green**.
- Jalali correctness asserted against CLDR via node Intl for Nowruz anchors and 2026-12-29.


## Follow-up — Cycle 104 (leaked /fetch executes)

Live-fire: «برو ببین تازه ترین خبر ها چی هستن» →
`/fetch https://www.bbc.com/persian` as the literal reply.
Diagnosis: detectSearchIntent's anchored patterns missed
verb-led freshness+news phrasings, so the request reached the
LLM; the model answered with a tool command as text (the
pipeline only intercepted leaked /tts commands). Fixes:
freshness+خبر anywhere forces live search; whole-reply
`/fetch <url>` leaks execute via the shared
executeFetchCommand104 (also now backing the webhook /fetch).
Lesson: every tool the model can name in text needs a leak
interceptor, or its command syntax becomes user-visible noise.
