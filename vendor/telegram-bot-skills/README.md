# Telegram Bot Skills (Multi-Agent Suite)

A complete, source-verified collection of **Agent Skills** for building, debugging, migrating, and deploying Telegram bots, Mini Apps, and userbots across the 5 major Telegram ecosystems (verified as of December 2026):

| Skill | Library / Platform | Baseline (Dec 2026) | Best For |
| --- | --- | --- | --- |
| `telegram-serverless` | **Telegram Serverless** (`@tgcloud/cli`) | CLI `0.3.0+`, Bot API `10.5` | Zero-VPS bots, built-in SQLite/KV/tasks/cron, Mini Apps |
| `telegram-aiogram` | **aiogram v3** (`aiogram/aiogram`) | `v3.34.0`, Bot API `10.5` | High-concurrency async Python bots, Router tree, DI, FSM |
| `telegram-telebot` | **pyTelegramBotAPI** (`eternnoir/pyTelegramBotAPI`) | `v4.38.1`, Bot API `10.5` | Rapid Python bots (sync `TeleBot` & async `AsyncTeleBot`) |
| `telegram-pyrogram-kurigram` | **Kurigram & Pyrogram** (`kurigram-org/kurigram`) | `v2.2.28`, MTProto Layer `233` | Modern MTProto bots & userbots (`import pyrogram`, `kuricrypt`) |
| `telegram-telethon` | **Telethon** (`codeberg.org/Lonami/Telethon`) | `v1.46.0`, MTProto Layer `233` | MTProto bots, userbots, raw TL API, `client.conversation()` |

Follows the open [Agent Skills](https://agentskills.io) specification so it works out of the box with **Antigravity**, **OpenCode**, **Claude Code**, **Cursor**, **Codex**, **Gemini CLI**, **Windsurf**, **Cline**, **GitHub Copilot**, and 40+ other AI coding agents.

## Quick Install (`npx skills`)

### Install interactively (choose 1 skill or all 5)
```bash
npx skills add valhalla803/telegram-bot-skills
```

### Install ALL 5 skills globally
```bash
npx skills add valhalla803/telegram-bot-skills -g
```

### Install a specific skill
```bash
npx skills add valhalla803/telegram-bot-skills --skill telegram-aiogram
npx skills add valhalla803/telegram-bot-skills --skill telegram-telebot
npx skills add valhalla803/telegram-bot-skills --skill telegram-pyrogram-kurigram
npx skills add valhalla803/telegram-bot-skills --skill telegram-telethon
npx skills add valhalla803/telegram-bot-skills --skill telegram-serverless
```

### Target specific agents
```bash
# Antigravity
npx skills add valhalla803/telegram-bot-skills -a antigravity

# OpenCode
npx skills add valhalla803/telegram-bot-skills -a opencode

# Claude Code / Cursor / Codex / Gemini CLI
npx skills add valhalla803/telegram-bot-skills -a claude-code -a cursor -a codex -a gemini-cli
```

## Manual Installation

Copy any folder inside `skills/` into your agent's skills directory:

| Agent | Project Path | Global Path |
| --- | --- | --- |
| **Universal / Antigravity / OpenCode / Cursor / Codex** | `.agents/skills/` | `~/.agents/skills/` |
| **Antigravity** | `.agents/skills/` | `~/.gemini/antigravity/skills/` |
| **OpenCode** | `.agents/skills/` | `~/.config/opencode/skills/` |
| **Claude Code** | `.claude/skills/` | `~/.claude/skills/` |
| **Gemini CLI** | `.agents/skills/` | `~/.gemini/skills/` |
| **Cursor** | `.agents/skills/` | `~/.cursor/skills/` |
| **Windsurf** | `.windsurf/skills/` | `~/.codeium/windsurf/skills/` |

## Repository Structure

```text
telegram-bot-skills/
├── README.md
├── LICENSE
└── skills/
    ├── telegram-serverless/
    ├── telegram-aiogram/
    ├── telegram-telebot/
    ├── telegram-pyrogram-kurigram/
    └── telegram-telethon/
```

## License

MIT
