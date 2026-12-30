---
name: telegram-serverless
description: Complete architecture, decision-making, SDK, SQLite database, Bot API 9.4-10.5 Rich Messages & styled buttons, production bot patterns, Mini Apps, background tasks, and CLI guide for building and migrating Telegram bots on Telegram Serverless (core.telegram.org/bots/serverless and @tgcloud/cli). Use whenever designing, building, debugging, upgrading, or migrating Telegram bots or Mini Apps on Telegram Serverless, writing tgcloud/handlers, endpoints, tasks, schema.js, tgcloud.jsonc, sdk/db, sdk/kv, sdk/cache, sdk/api, sdk/fetch, sendRichMessage, styled buttons, forced subscription, broadcasts, or Telegram Stars payments.
---
# Telegram Serverless — Complete Bot Engineering Guide

Master guide for designing, architecting, building, testing, migrating, and operating production Telegram bots and Mini Apps on **Telegram Serverless** (`core.telegram.org/bots/serverless`, `@tgcloud/cli` 0.3.0+, Bot API 9.4–10.5).

## Reference Library (Load Only What You Need)

1. `references/architecture-and-runtime.md`: Mental model, `tgcloud/` layout, V8 isolate allowed/forbidden APIs, module import rules, CPU/response limits, BotFather UI vs CLI, and privacy/lock-in trade-offs.
2. `references/sdk-and-storage.md`: Complete SDK reference (`sdk`, `sdk/api`, `sdk/db`, `sdk/kv`, `sdk/cache`, `sdk/fetch`, `sdk/tasks`), SQLite schema DSL, no-foreign-keys rule, two-step migrations, DB vs KV sessions, flood-safe broadcasts, and data export strategy.
3. `references/rich-messages-and-ui.md`: Bot API 9.4–10.5 UI & Rich Messages (`sendRichMessage`, `InputRichMessage`, `InputRichBlockButtons`, `RichMessageButton`, `RichTextButton`, compact tables, collapsible `details`, `editMessageText` with `rich_message`, colored `style` buttons, `copy_text`, `icon_custom_emoji_id`, `ReplyKeyboardMarkup`, and HTML formatting).
4. `references/bot-patterns-playbook.md`: Battle-tested production bot patterns (persistent `file_id` media & multi-file bundles, forced subscription + `chat_join_request` + `chat_member` cleanup, 1-step channel adding via forward/`@username`, multi-step wizard state machines, RBAC + Ban/Unban, configurable auto-delete, `protect_content`, Telegram Stars `XTR`, Guest Mode, and streaming drafts).
5. `references/handlers-endpoints-miniapps.md`: Update handler routing & timing rules, Mini App static hosting (`https://app<app_id>.tgcloud.ai/`), zero-trust RPC `endpoints/` with `ctx.initData` and `EndpointError`, and UTC cron `schedules`.
6. `references/cli-and-workflows.md`: Complete `@tgcloud/cli` command reference, authentication, cloud sandbox testing (`tgcloud run`), offline validation (`node --check`, `node:test`), safe production deployment sequence, and Python/grammY/Telegraf migration guide.

## Architectural Decision Matrix (Choose the Best Approach First)

Before writing code, evaluate the bot's requirements against these defaults:

| Decision | Best Choice | Why |
| --- | --- | --- |
| **Persistent app data** (users, admins, channels, links, bans, settings) | `sdk/db` (`tgcloud/schema.js`) | Relational SQLite, indexed queries, counts, cursor pagination, durable across deploys. |
| **Multi-step admin/user wizard state** | `sessions` table in `sdk/db` (primary) or `sdk/kv` with TTL | Keyed by `${chatId}:${userId}` with `expiresAt`. SQLite `sessions` is strongly consistent and immune to KV API differences; `sdk/kv` is great when zero schema changes are desired. |
| **Ephemeral cooldowns / anti-spam locks** | `sdk/cache` | Fast volatile storage with short TTL; never store irreplaceable state here. |
| **Rich UI / Dashboards / Tables / In-Message Buttons** | `api.sendRichMessage` + `editMessageText({ rich_message })` (Bot API 10.3+) | Native headings, compact bordered tables, collapsible `details`, and colored buttons inside the message body. |
| **Simple alerts / plain text / link previews** | `api.sendMessage` with `parse_mode: 'HTML'` + `escapeHtml` | Lightweight, supports `link_preview_options`, never breaks on `_` or `*` unlike legacy Markdown. |
| **Storing user/admin media for sharing links** | Save `{ contentType, fileId, text, entities }` in SQLite (`stored_content` + `content_items`) | `file_id` persists on Telegram servers even if the admin deletes the original message or clears chat history; never rely solely on `copyMessage`. |
| **Delayed actions, broadcasts, multi-admin alerts** | `tgcloud/tasks/<name>.js` via `tasks.enqueue` | V8 isolates have no `setTimeout` and drop unawaited promises; tasks support `{ delay }` / `{ at }` up to 24h and cursor-based 429 flood-wait recovery. |
| **Recurring daily/hourly jobs** | `schedules` in `tgcloud.jsonc` (5-field UTC cron) | Bot-wide serialized cron ticks; keep cron tasks short and fan out heavy work to `tasks.enqueue`. |
| **Mini App backend calls** | `tgcloud/endpoints/<name>.js` + `Telegram.WebApp.Serverless.call` | Telegram verifies `ctx.initData.user` cryptographically before code runs; never trust `input.userId`. |

## Core Engineering Workflow

1. **Inspect & scope first**
   - Check `package.json`, `tgcloud.jsonc`, `tgcloud/schema.js`, `tgcloud/handlers/`, `tgcloud/tasks/`, `tgcloud/endpoints/`, and `tgcloud/lib/`.
   - Never read, print, commit, or log `.tgcloud/` or any CLI token (`app<id>:<secret>`).
   - For migrations (e.g., from Python `pyTelegramBotAPI`/`aiogram` or Node `grammY`/`Telegraf`), map every global variable, JSON file, `sleep`/`setTimeout`, and `create_task` to SQLite tables, sessions, and `tgcloud/tasks/`.

2. **Enforce V8 isolate & layout rules strictly**
   - All backend code lives inside `tgcloud/` as plain ES modules (`.js`).
   - `tgcloud/handlers/`, `tgcloud/endpoints/`, and `tgcloud/tasks/` MUST be flat (no subdirectories). Only `tgcloud/lib/` allows nested subdirectories.
   - Only create handler files for update types the bot actually uses (every non-empty handler wakes an isolate).
   - Use relative imports with explicit `.js` extensions (`../schema.js`, `../lib/db.js`) and bare specifiers strictly for `'sdk'` or `'sdk/*'`.
   - Never use Node built-ins (`fs`, `path`, `Buffer`, `process.env`), runtime npm packages, `setTimeout`, `setInterval`, `queueMicrotask`, or unawaited promises.

3. **Design clean SQLite schemas without foreign keys**
   - Never use `.references()` in `tgcloud/schema.js` (`PRAGMA foreign_keys` is disabled). Model relationships via indexed `integer()` / `text()` columns and enforce integrity in `tgcloud/lib/db.js`.
   - Store Telegram `user_id` and `chat_id` as `integer()` (SQLite 64-bit) or `text()` (especially for channel IDs that may be `@username` or `-100...`).
   - Always `await` every DB query (`.run()`, `.get()`, `.all()`, `.values()`, `db.$count()`).

4. **Build resilient, fast handlers and tasks**
   - Call `api.answerCallbackQuery` promptly in `callback_query.js` to clear the client spinner, and `api.answerPreCheckoutQuery` within 10 seconds in `pre_checkout_query.js`.
   - Remember Bot API raw JSON uses `from` (not `from_user` as in Python wrappers) on `message`, `callback_query`, and `chat_join_request`.
   - Guard admin/owner actions with explicit RBAC checks, and enforce `banned_users` checks early in both `message.js` and `callback_query.js`.
   - For `sendRichMessage`, keep direct `RichText` strings unescaped (never run `escapeHtml` on block text), put required `align` and `valign` on every table cell, and keep interactive `buttons` in top-level `type: 'buttons'` blocks (not inside `details` or `table` cells due to iOS client tap limitations).

5. **Validate locally before deploying**
   - Run `node --check tgcloud/schema.js tgcloud/handlers/*.js tgcloud/tasks/*.js tgcloud/lib/*.js`.
   - Audit for forbidden tokens (`setTimeout`, `setInterval`, `process.env`, `.references(`, `node:`) and broken/extensionless relative imports.
   - Test handlers/tasks on Telegram's cloud sandbox without deploying via `npx tgcloud run handlers/<type> '<json5>'` or `npx tgcloud run tasks/<name> '<json5>'`.

6. **Follow the safe two-step deployment sequence**
   - Never run live `tgcloud push` or `tgcloud migrate` without explicit user confirmation.
   - Whenever `tgcloud/schema.js` changes:
     1. `npx tgcloud push schema`
     2. `npx tgcloud migrate` (review safe/warning/manual classification and confirm)
     3. `npx tgcloud push` (atomic deploy of modules, schedules, and static assets)
     4. `npx tgcloud webhook sync` (whenever handlers are added/removed or bot is silent)

## Critical Gotchas

- **Enabling Serverless replaces your webhook**: Turning on Serverless in `@BotFather` stops delivery to any previous webhook. Always test on a separate bot first.
- **No timers or floating promises**: Unawaited async work is killed when the handler returns. Always `await` I/O or offload via `tasks.enqueue`.
- **Task timestamps & limits**: `{ at }` expects **Unix seconds** (or `Date`), never `Date.now()` milliseconds; max lead time is 24h (`86400`s); max 10 `tasks.enqueue` calls per invocation; at-most-once execution (no auto-retry).
- **No `editRichMessage` method**: Edit rich messages via `api.editMessageText({ chat_id, message_id, rich_message: { blocks } })` (pass `rich_message` OR `text`, never both).
- **Button `style` differences**: `InlineKeyboardButton` supports `primary`, `success`, `danger` (never `link`); `RichMessageButton` supports `primary`, `success`, `danger`, and `link` (`link` only with `callback_data`).
- **No built-in DB dump or secrets manager**: Never invent `sdk.secrets`; build an admin-only export command early if data portability matters.
