# Cycle 104 — Real Telegram Numeric ID Awareness & `/id` Lookup (Worker 1.96.0)

_Date: 2026-12-29 · Branch: `arena/cc01930d-sylvie` · Status: unit, handler-smoke, privacy, security, Python agent tests & wrangler dry-run green._

## 1. Objective
Make Sylvie genuinely see and return real numeric Telegram IDs (`from.id`, `chat.id`, `sender_chat.id`, `forward_origin`, `reply_to_message`, `text_mention`, `users_shared`/`chat_shared`, `contact`, group members, `@username`, and userbot MTProto events) across Bot PV, groups, and Userbot/Saved Messages — without ever fabricating numbers or leaking private data across chats.

## 2. Architecture & Multi-Tier Lookup Cascade
1. **Extractor (`worker/sylvie/identity.js`)**:
   - Bot API 7.0+ `MessageOrigin` (`forward_origin`: `user`, `channel`, `chat`, `hidden_user`) + legacy `forward_from`/`forward_from_chat`/`forward_sender_name`.
   - Reply metadata (`reply_to_message.from`, `sender_chat`, `forward_origin`, `contact`, `via_bot`, `external_reply`).
   - Entities (`text_mention` for username-less users, `tg://user?id=`, `@mention`, caption entities).
   - Native PV picker payloads (`users_shared`, `user_shared`, `chat_shared`) and `contact` cards.
   - Telethon userbot events enriched asynchronously with 1.5s timeouts in `agent/userbot.py` (`_enrich_event_identities`, keeping `serialize_event` synchronous).
2. **Resolver (`resolveTargetIdentity`)**:
   - Direct context (picker response -> reply/forward/mention/sender/chat).
   - Chat-scoped participant directory (`sylvie:dir:v1:${chatId}` via DO-fused encrypted `SYLVIE_KV`, isolate LRU, 45s debounce).
   - Bot API `getChatAdministrators` (groups) & `getChat` (`@username`).
   - Live MTProto `userbot_lookup` (`agent/userbot.py` `lookup_target`, `groupOnly: !isPrivate`).
   - Honest `hidden_user` / not-found guidance with zero fabricated IDs + PV-only native `KeyboardButtonRequestUsers`/`RequestChat` picker fallback.
3. **Grounded System Prompt (`buildNowGroundingBlock102` + `buildIdentityGroundingLines`)**:
   - Injects sanitized `speakerName`, `speakerUsername`, `speakerId`, `chat_id`, `topic_id`, reply/forward IDs, and matched members from the **current chat's** directory on text, search, document, voice (`stt`), and userbot pipelines.

## 3. Open-Source Attribution (`THIRD_PARTY_NOTICES.md`)
- `EvilNeko/TGID_bot` (MIT): informed Bot API 7.0+ `MessageOrigin` extraction, reply identity formatting, HTML escaping, and plain-text fallback patterns.

## 4. Security & Privacy Audit (Step 16)
- **Cross-chat isolation**: directories live exclusively under `sylvie:dir:v1:${chatId}`; Group A members are never readable from Group B or PV.
- **No unaddressed group leakage**: unaddressed group chatter triggers zero Bot API sends, zero AI calls, and zero KV writes (only bounded isolate RAM observation when owner is present); father-absent groups observe nothing.
- **Userbot `groupOnly` boundary**: group `/id` queries never enumerate owner's personal MTProto dialogs; PV userbot lookup is strictly restricted to the owner.
- **Prompt injection & XSS**: `sanitizeDisplayLabel` strips `\r\n`, control chars, `[`, `]`, and bidi overrides before system prompts; `escapeIdentityHtml` + `sendHtmlSafe` prevent Telegram HTML injection and fall back cleanly to stripped text.
- **`_PLAN_FORBIDDEN`**: `userbot_lookup` is blocked inside autonomous skill plans.

## 5. UI & UX Audits (Steps 20–21)
- **UI (غلام حسین عسکری)**: tap-to-copy `<code>` numeric IDs, clear role headers (`🎯`, `🔄`, `🆔`, `💬`, `📢`, `🔎`), raw HTML via `sendHtmlSafe` so `@user_name` underscores never break, one-time self-cleaning PV picker keyboard (`❌ بستن کیبورد انتخاب`), zero group `ReplyKeyboardMarkup`.
- **UX (محمد جمشیدی)**: natural Persian & English queries (`آیدی من چنده؟`, `آیدی علی چنده؟`, `چت آیدی چیه؟`, `what is my telegram id?`), captioned forwarded photos/media short-circuited before vision, forwarded stickers & contacts handled cleanly, honest explanation + native PV picker for `hidden_user` forwards.

## 6. Verification & Honest Limits
- Verified via `test/test_identity.mjs`, `test/test_pipeline.mjs`, `test/test_sylvie_core.mjs`, `test/test_security_hardening.mjs`, `test/test_access_policy.mjs`, `test/test_handler_smoke.mjs`, `agent/test_agent.py`, and `npx wrangler deploy --dry-run`.
- Honest platform limit: Telegram hides numeric IDs of `hidden_user` forwards on Bot API; for those users without a shared group or `@username`, Bot PV's native `request_users` picker is the Telegram-sanctioned path.
