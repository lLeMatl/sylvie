# Cycle 127 — Telegram ceiling audit: media captions + native command menu (steps 0–26)

Scope: «حرفه‌ای‌تر کن» with the full 26-step ritual. Step 0 measured every
user-facing surface against Telegram's hard limits after Cycle 126
paginated the two catalog walls:

| Surface | Measured | Ceiling | Verdict |
|---|---|---|---|
| `/help` / tools menu | 3 pages, ≤1490/page | 4096 | fixed in Cycle 126 |
| `/doctor` | 2245 chars | 4096 | ok |
| `/status`, `/start`, `/skills`, `/free`, `/vpsstatus` | ≤1585 | 4096 | ok |
| **native bot-command menu** | **94 commands** | **100** | **near cap, invisible** |
| **media captions** (`/draw`, QR, TTS audio) | **untruncated user text (≤~4000)** | **1024 after entities parsing** | **broken** |

## Findings (steps 0–2, research step 1)

1. **Captions overflow silently.** The draw caption embeds the raw user
   prompt; the QR caption embeds the raw payload. Telegram caps captions
   at 1024 chars *after entities parsing* (re-verified against current
   Bot API references this cycle — not carried over from memory). Any
   prompt/payload over the cap made every `sendPhoto` attempt fail with
   400; the draw flow burned its URL retry + byte-hedge upload on the
   same caption and finally posted an error link. The image was
   generated fine — the user just never saw it. Same class as the
   Cycle-122 visible-length fix for message text, missed on the caption
   paths (`sendPhoto`, `sendTelegramFileBytes`, TTS `sendAudio`).
2. **Native menu at 94/100, nowhere visible.** `buildBotCommands()`
   feeds `setMyCommands` at deploy. CI already pinned ≤100, but nothing
   in the product surfaced the headroom, and name validity
   (`^[a-z0-9_]{1,32}$`, description ≤256) was not pinned — Telegram
   rejects the *whole* payload for one bad entry, and deploy only
   echoes a warning. (Measured today: 94 valid, 0 invalid, both
   languages.)
3. **Docs drift:** `docs/cognitive-architecture.md` still said
   `SYLVIE_COGNITION` defaults to `"0"`; `wrangler.toml` has carried
   `"1"` since the owner's Cycle-125 decision (main PR #348).

Bundle size re-checked: ~450 KB gzipped Worker sources — no headroom
issue there.

## Fixes (steps 3–12)

- **`clampCaption127`** (`worker/index.js`): if the caption's visible
  length exceeds 1024, truncate with the existing HTML-balanced
  `splitTelegramHtml` at a 1000-char budget plus an ellipsis. Applied
  at every caption choke point: `sendPhoto` payload (the plain-text
  fallback still sends the *full* caption, so a QR payload is never
  lost), the draw caption build, `sendTelegramFileBytes` (covers Bot
  API multipart and the userbot job caption), and
  `deliverCloudTtsFallback` (covers `sendAudio` by URL).
- **Menu headroom in `/doctor`:** the uptime line now reads
  `دستورهای منوی بومی تلگرام: N/100`, with a warning hint at the cap
  (≥100, where deploy registration starts being rejected).
- **CI validity guard** in `test_pipeline.mjs` next to the existing
  ≤100 assertion: every command name in both languages must match
  `^[a-z0-9_]{1,32}$` and every description must be ≤256 chars.
- **Docs:** cognitive-architecture flag line updated to the live
  `"1"` value (set `"0"` to disable).

New integration suite `test_caption_limits127.mjs` (registered in the
chain): a 3000-char `/draw` prompt and a 3000-char QR payload must
produce `sendPhoto` captions ≤1024 visible chars, and `/doctor` must
show the headroom readout with the live command count.

## Self-doubt pass (steps 14–15, 22–23)

- *Caught before tests ran:* the doctor headroom constant was first
  declared **after** the hints block that uses it — a TDZ
  ReferenceError on every `/doctor`. Caught by reading the assembled
  function top-to-bottom, moved above first use. This is exactly the
  class of bug the doubt steps exist for; the integration test would
  have caught it too, but only after a wasted run.
- *Confirmation-bias check:* captions "worked" in every existing test
  because all test prompts are short. The defect only appears past
  1024 chars — measured with a 3000-char prompt instead of trusting
  the green suite. Mutation verified: raising the clamp threshold to
  100000 makes the new suite fail (`draw caption ... got 3035`);
  restored → pass.
- *Outdated-research check:* the 1024-after-parsing figure was
  re-fetched this cycle, and the fix deliberately reuses the
  visible-length machinery from Cycle 122 rather than raw `.slice`
  (which would count tags/entities and could split markup).
- *Complaints checked for falsity (step 23):* both roleplay
  complaints below were reproduced with measurements before fixing
  (94/100 count; 3035-char caption). Neither was vibes.

## Roleplay reviews (steps 20–21)

### غلام حسین عسکری به امیر زارعی — شکایت UI

«امیر، `/doctor` مرجع سلامت رباته ولی یه چیزو نشون نمی‌ده: منوی بومی
دستورات تلگرام ۹۴ از ۱۰۰ پره. همه‌چی مرتب به نظر میاد تا روزی که شیش تا
دستور دیگه اضافه کنیم، ثبت منو توی deploy بی‌صدا رد بشه و کاربر تازه
بفهمه. داشبوردی که سقف نزدیک رو نشون نده، داشبورد نیست؛ دکورِ.»

**رفع واقعی:** شمارندهٔ `N/100` در خط وضعیت `/doctor` + هشدار در سقف
کامل + گارد CI برای اعتبار نام و طول توضیح هر دستور در هر دو زبان.

### محمد جمشیدی به حسین کرمی — شکایت UX

«حسین، یه پرامپت بلند برای تصویر دادم، دیدم عکس ساخته شد ولی به‌جای
عکس یه متن خطا با لینک اومد. QR طولانی هم همین‌طور: متن payload اومد،
خود بارکد نه. کاربر از کجا بدونه مشکل از طول متن خودش بوده؟ ربات باید
خودش سقف کپشن تلگرام رو مدیریت کنه، نه اینکه عکس رو گروگان بگیره.»

**رفع واقعی:** `clampCaption127` در همهٔ نقاط choke کپشن؛ عکس/QR با
کپشن کوتاه‌شده و متعادل از نظر HTML تحویل داده می‌شود و fallback متنی
هم payload کامل را حفظ می‌کند. تست یکپارچه با پرامپت و payload
۳۰۰۰ نویسه‌ای قفلش می‌کند.

## Verification (steps 16–19, 24–26)

- `cd worker && npm test` — full chain pass (incl. new
  `test_caption_limits127` and the pipeline validity guard).
- `python3 agent/test_agent.py` — ALL PASS.
- `npm audit --audit-level=high` — 0 vulnerabilities.
- Mutation: clamp threshold 1024→100000 → new suite red (3035-char
  caption); restored → green.

Carried open (owner decisions, unchanged): the actual
`SYLVIE_AGENT_TERM_ALLOWLIST` value on the VPS; guest self-forget
policy. Seventh security audit in `docs/security-scan.md`.
