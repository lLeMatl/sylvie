---
name: telegram-telethon
description: Complete architecture, MTProto SDK reference, Telethon v1.46 (Layer 233) TelegramClient lifecycle, SQLiteSession and StringSession, Connection modes and python-socks proxies, events system and client.conversation wizards, Button style and HTML formatting, history/participant iteration, moderation, inline mode, raw TL functions/types, cryptg acceleration, entity cache, and production patterns. Use whenever building, debugging, or migrating Telegram bots or userbots with Telethon.
license: MIT
---
# Telethon - Complete MTProto Engineering Guide

Master engineering guide for building, debugging, and operating Telegram bots and userbots with **Telethon (`v1.46.0+`, MTProto Layer 233, upstream moved to `codeberg.org/Lonami/Telethon`)**.

## Reference Library (Load Only What You Need)

1. `references/architecture-sessions-connections.md`: Release baseline (`v1.46.0`, Layer 233, v2 status), `telethon[cryptg]` & optional deps, `TelegramClient` lifecycle, single-event-loop invariant, `SQLiteSession`/`StringSession`/`MemorySession`, connection modes, `python-socks[asyncio]`, and execution parameters (`flood_sleep_threshold`, `catch_up`, `sequential_updates`, `entity_cache_limit`).
2. `references/sdk-events-conversations-buttons.md`: Complete `telethon.events` reference (`NewMessage`, `CallbackQuery`, `Album`, `ChatAction`, `Raw`), `events.StopPropagation`, `@events.register` modular handlers, `client.conversation()` wizard API, `Button` (`style`/`icon` in v1.43+), and HTML formatting (`<tg-emoji>`, expandable `<blockquote>`).
3. `references/raw-tl-media-entities.md`: High-level `TelegramClient` methods (`send_message`, `send_file`, `download_media`, `iter_messages`, `iter_participants`, `get_input_entity`, `edit_admin`, `edit_permissions`), raw TL API (`functions.*`, `types.*`), `utils.get_peer_id`/`pack_bot_file_id`, and `telethon.errors`.
4. `references/production-patterns-and-traps.md`: Runnable templates for bot vs userbot, modular handlers, `conversation()` wizard, `events.Album`, forced subscription + `events.Raw(types.UpdateBotChatInviteRequester)`, flood-safe broadcast, and practitioner traps.
5. `references/complete-api-reference.md`: Categorized full `TelegramClient` method catalog plus runnable examples for history/search/participant iteration, group & channel moderation, inline mode, raw TL Layer 233 (reactions, forum topics, boosts, bot commands), takeout, and proxies.

## Architectural Decision Matrix

| Decision | Best Choice | Why |
| --- | --- | --- |
| **Crypto acceleration** | `pip install -U "telethon[cryptg]"` | Replaces slow pure-Python `pyaes` (~100 KB/s) with C-accelerated AES (MB/s throughput). |
| **Session backend** | `SQLiteSession` (local persistent server with `catch_up=True`) or `StringSession` (containers/stateless deploys) | `SQLiteSession` caches entities and update states across restarts; `StringSession` is portable env-var auth but does not persist entity cache or `takeout_id`. |
| **Entity lookups** | `await client.get_input_entity(peer)` (or `event.input_chat` / `event.input_sender`) | Uses local cache (0 API calls); `get_entity()` always hits Telegram servers and risks flood waits. |
| **Multi-step dialogs** | `async with client.conversation(chat, timeout=60) as conv:` | Native async wizard API with timeout handling (`asyncio.TimeoutError`). |
| **Formatting mode** | `parse_mode="html"` | Supports code-block language tags, `<tg-emoji>` (v1.41+), and expandable `<blockquote>` (v1.43+); Telethon v1 `'md'` lacks these. |
| **Proxies** | `pip install "python-socks[asyncio]"` | Native asyncio proxy support; legacy `pysocks` triggers warnings in v1.43+. |

## Core Engineering Workflow

1. **Install Telethon with recommended extras**
   - Core + fast crypto: `pip install -U "telethon[cryptg]"`
   - Recommended media/proxy extras: `pip install pillow hachoir aiohttp "python-socks[asyncio]" isal`

2. **Manage `TelegramClient` lifecycle on a single event loop**
   - Always use async `from telethon import TelegramClient` (avoid `telethon.sync` in production apps).
   - Never create a `TelegramClient` in one `asyncio.run()` and use it in another.
   - Always disconnect cleanly (`async with client:` or `try/finally: await client.disconnect()`) so SQLite session state flushes and never locks.

3. **Register modular event handlers and control propagation**
   - Use `@events.register(...)` in separate handler modules and attach them via `client.add_event_handler(fn)`.
   - Remember Telethon runs **every** matching handler in registration order unless a handler executes `raise events.StopPropagation`.

4. **Handle `chat_join_request` via Raw MTProto updates**
   - Telethon v1 has no high-level `events.ChatJoinRequest` class. Listen with `@client.on(events.Raw(types.UpdateBotChatInviteRequester))` and approve/decline using `functions.messages.HideChatJoinRequestRequest`.

5. **Respect entity cache, `BytesIO.name`, and `FloodWaitError`**
   - Set `buf.name = "image.jpg"` on in-memory `BytesIO` uploads (`imghdr` was dropped in v1.31).
   - Catch `errors.FloodWaitError as e` and `await asyncio.sleep(e.seconds + 1)`.

## Critical Gotchas

- **`ValueError: Could not find the input entity`**: Telethon cannot fabricate an `access_hash` from a bare integer ID. Populate the cache first via `get_dialogs()`, `get_participants()`, or resolve by username/invite link.
- **`AuthKeyDuplicatedError`**: Never run two processes or IPs with the same `StringSession` or `.session` file simultaneously; Telegram immediately invalidates the auth key.
- **`sqlite3.OperationalError: database is locked`**: Never open the same `.session` file from two scripts/clients at once; always disconnect cleanly.
- **`event.chat` and `event.sender` can be `None`**: Properties never make network calls; use `await event.get_chat()` and `await event.get_sender()` when needed.
- **Calling `connect()` alone does not receive updates**: Call `await client.get_me()` (or use `await client.start(...)`) to initialize update delivery.
