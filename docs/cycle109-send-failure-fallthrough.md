# Cycle 109 — userbot no-reply: failed sends were reported as success

## Owner live-fire (post Cycle 108)

«هنوزم کار نمیکنه — صد درصد مشکل از VPS و انتقالش به تلگرامه، چون VPS ایرانیه و تلگرام فیلتره» with `/ubstatus` showing the new Cycle 108 line: «رویدادهای یوزربات: دریافتی ۱ · در صف ۱ · آخرین رویداد ۲۰ ثانیه پیش», relay frames moving, **no** «آخرین خطای کار» line.

## What the evidence proves / disproves

- The owner's filtering theory cannot explain this state: in relay mode the VPS never dials Telegram — the Cloudflare DO dials the DC and forwards frames over the agent's WS. An event dispatched+queued on the agent (seen=1, queued=1) *arrived from Telegram through that leg*. The pipe works.
- Cycle 108 instrumentation localizes the break to *after* the agent queue: drain → Worker gate → pipeline → send job. No `lastJobError` meant either no job ran, or the job failed through a path that never recorded errors.

## Root-cause class found by static audit

1. **`sendHtmlSafe` faked success** (`worker/index.js`): when the `userbot_send` job executed on the agent and returned `ok:False`, the function still returned `ubPseudoRes80(true)` — "queued" was treated as "sent". The pipeline never fell back to the Bot API and nothing was reported. (Its sibling `sendMessageViaUserbot80` already returned honest failure for the single-chunk case; the main pipeline path did not.)
2. **`_call` only recorded exceptions** (`agent/userbot.py`): manager methods that *return* `{"ok": False, "error": ...}` (peer not resolvable, floodwait, …) vanished without touching `lastJobError` — `/ubstatus` looked clean while every send failed.
3. **Resolve-to-self depended on cache luck** (`_resolve`): sending to the account's own id (Saved Messages) required the entity to already be in manager/session cache; `get_entity(int)` needs a cached peer (Telethon docs). `_after_login` also never seeded the self peer.

## Fixes

- `sendHtmlSafe`: track per-chunk outcomes; if a job ran and failed (or nothing could be queued), bug-report the exact error and **fall through to the Bot API send** — the owner gets the reply in the bot chat instead of silence. Still-queued jobs (wait timed out, `rec === null`) keep the optimistic path.
- `_call`: record `ok:False` returns into `lastJobError`; stamp `lastJobOkAt` on success. `drain_events` counts (`_events_drained`); status exposes `eventsDrained` + `lastJobOkAgeSec`.
- `_resolve`: self id always resolves via `get_me()`; `_after_login` seeds the self entity.
- Gate trace: `handleUserbotEvent80` takes a trace object and reports its exit stage; the poll handler persists `{at, chatId, accepted, stage}` to `sylvie:diag:ub_last_event`.
- `/ubstatus` now renders: drained count, last-ok-job age, sealed-job unseal drops (agent counter `_UB_JOB_UNSEAL_DROPS`, injected into the heartbeat), Worker seen-vs-gate-dropped diag counters, last gate stage in Persian, and the owner-key match — `SYLVIE_OWNER_CHAT_ID` (last 4) vs the userbot account id — the one silent gate mismatch that eats self-chat events whole.

Versions: Worker 1.101.0, agent 1.42.0. Coverage: agent unit checks (ok:False recording, lastJobOkAt, drain counter), pipeline Test 109, handler-smoke `/ubstatus` rendering (drained/last-ok/owner-match).

## Decision table for the next `/ubstatus` after a Saved Messages test

| Signal | Meaning |
|---|---|
| تحویل‌شده به ورکر stays 0 while در صف rises | poll drain/seal loss on the agent |
| ورودی ورکر: رسیده ↑, آخرین رویداد = «رد شد: ناهم‌خوانی شناسهٔ مالک» | `SYLVIE_OWNER_CHAT_ID` ≠ 9230279480 — fix the secret |
| آخرین رویداد = «پذیرفته و پردازش شد» but no Saved-Reply | reply went via Bot API fallthrough (check bot chat) — see آخرین خطای کار for the agent send error |
| آخرین کار موفق یوزربات updates | userbot_send works; any remaining gap is pipeline-side |

## Lesson

- "Queued" is not a delivery acknowledgement. Every async hand-off needs the *result* checked, and failure must degrade visibly (fallback + bug report), never silently succeed.
- Error recording must cover return-value failures, not just exceptions — most manager methods report failure by return dict by design.
