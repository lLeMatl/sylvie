# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.0] - 2026-12-27

### Added

- Webhook hardening: 1 MiB request-body cap, in-isolate duplicate `update_id` suppression (15-minute TTL, bounded), and Telegram `allowed_updates` restricted to handled update types.
- English-localized Telegram command menu registered at deploy time alongside the Persian fallback menu.

### Changed

- Native Telegram menu now includes runtime commands (`/start`, `/clear`, `/memory`, `/forget`) in addition to catalog commands.
- Provider failures are classified as transient vs permanent; only transient failures (408/409/425/429/529/5xx/timeout/empty) trip the circuit breaker.
- CI test jobs are cancellable when superseded and bounded by timeouts; production deploys are serialized and never cancelled midway.

## [1.1.0] - 2026-12-27

### Added

- Telegram-native command menu: `setMyCommands` registered from the tool catalog at deploy time.
- This changelog.

- Catalog-aware system (`TOOL_CATALOG`): the system prompt, `/help`, `/skills`, menus, and the MCP-style tool manifest are all generated from one registry; a drift-guard test keeps exports and catalog in sync, so new skills/tools announce themselves everywhere automatically.
- Health endpoints: `GET /health` (public-safe JSON status) and `GET /health/live`.
- Inline-mode web search for news/search intents.
- Date-aware system prompt (today's UTC date) for anchored "latest news" answers.
- `/skills` command listing all skills and tools deterministically.

### Changed

- CI on `actions/checkout@v5` / `actions/setup-node@v5`, Node 22, wrangler@4.
- Unified search-intent detection (`detectSearchIntent`: punctuation- and Arabic-script-tolerant), shared by chat and inline routing.
- Streaming-capped downloads (`readTextCapped`) for `/fetch` and document ingestion instead of buffering whole bodies.

### Fixed

- News queries ("چخبر؟") are answered from live web search instead of training-data caveats about having no internet access.
- Bare search commands ("سرچ کن" with no topic) now search the day's headlines instead of falling through to general chat.

## [1.0.0] - 2026-12-27

### Added

- Unified product: Sylvie core + Telegram bot merged into a single Cloudflare Worker, auto-deployed from `main`.
- 35-tool deterministic skill set, long-term memory (KV or isolate), multi-provider router with circuit breaker and failover, one-paste `SYLVIE_MASTER_ENV` deploy flow.
