# Cycle 106: Pro Telegram ID Inspector, Bot API 7.11+ Copy Cards & Multi-Surface UX

## Overview
Cycle 106 upgrades Sylvie's Telegram ID subsystem (`1.98.0` Worker / `1.39.0` Agent) across functionality, visual UI, UX discoverability, and security hardening, drawing MIT-licensed design inspiration from `EvilNeko/TGID_bot`, `MasterGroosha/my-id-bot`, `RoxyBasicNeedBot/Telegram-ID-User-Info-Quick-ID-Bot`, and `vi2k6/Info-Bot`.

## Key Upgrades
- **Pro Telegram `<blockquote>` UI & Bot API 7.11+ `copy_text` Buttons**:
  - Tree-branch profile cards (`🔢`, `├`, `└`) inside Telegram `<blockquote>` and `<blockquote expandable>` blocks.
  - One-tap `copy_text` inline copy buttons across both PV and Groups (mobile-safe compact button text + automatic HTML-preserving `copy_text` stripping fallback in `sendHtmlSafe` / `editHtmlSafe`).
  - Clickable profile links (`https://t.me/<username>` / `tg://user?id=<id>`), capability/role badges (`⭐️ پریمیوم`, `✓ تأییدشده`, `🤖 ربات`, `👑 مالک گروه`, `🛡 ادمین`, `🧵 انجمن`, `🌐 DC`), and merged anonymous group-admin cards (eliminating duplicate group cards and embedding `topic_id` inside the group card).
- **Rich `/info` Inspector vs Compact `/id`**:
  - Separate compact `/id` cards and detailed `/info` profiles with live inline toggle (`id_detail_self` / `id_compact_self`).
  - Live `getChatMember` lookup for silent group members (`probeGroupMemberById`), `getChat` + `getChatMemberCount` group/channel stats (`enrichChatInfoViaBotApi`), media/sticker `file_id` & `file_unique_id` inspection (`extractMediaMeta`), and dual Tehran/UTC forward timestamps.
- **Multi-Surface Discovery & Batch Lookup**:
  - Personal `inline_query` cards (`is_personal: true` with `copy_text`).
  - `/start id_<id>` deep-links and `🧰 جعبه‌ابزار` (`🆔 آیدی تلگرام` -> `tool_id_card`) entry point.
  - Multi-target batch queries (`/id @a @b`, `علی و مهدی`) with unified missing-target tips and preservation of multi-word Persian full names.
  - Privacy-mode-gated public `t.me/<username>` existence probe (`probePublicTmeUsername`).

## Security Invariants Enforced
- Group bare numeric ID queries never fall back to global `getChat(userId)` (preventing cross-chat DM profile disclosure).
- `probePublicTmeUsername` is strictly blocked whenever `SYLVIE_PRIVACY_MODE` is enabled.
- Callback detail toggles validate strict `"self"` / `"id:<int>"` targets only.
- Telethon `_entity_summary` exposes non-sensitive badges (`isPremium`, `isVerified`, `dcId`, `memberCount`) and never leaks `phone`; `group_only=True` blocks bare numeric private-session lookups.
