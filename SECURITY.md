# Security Policy

## Supported versions

| Version | Supported |
|---|---|
| 1.27.x | Yes |
| 1.26.x | Yes |
| 1.25.x | Yes |
| 1.24.x | Yes |
| < 1.26 | No |

## Reporting a vulnerability

Please do **not** open a public issue containing secrets, live tokens, or a
ready-to-use exploit.

- Prefer GitHub's private vulnerability reporting for this repository when
  it is enabled.
- Otherwise, contact the maintainer privately and include: affected version
  or commit, reproduction steps, impact, and whether any credential may be
  exposed (never paste the credential itself).

Expect an initial acknowledgement after review; timelines depend on impact
and maintainer availability. Fixes are released through the normal
test → merge → deploy pipeline on `main`.

## Operator notes

- At-rest encryption (`SYLVIE_DATA_KEY`), privacy mode
  (`SYLVIE_PRIVACY_MODE=1`), log scrubbing, and the honest limits of
  hiding content from platform operators are documented in
  [`SECURITY_HARDENING.md`](SECURITY_HARDENING.md).
- Credentials live only in environment secrets (`wrangler secret put` or
  GitHub Actions secrets). Never commit tokens or API keys.
- Set `TELEGRAM_WEBHOOK_SECRET` so Telegram webhook requests are
  authenticated with `X-Telegram-Bot-Api-Secret-Token`.
- For a personal/single-owner bot, set `SYLVIE_ALLOWED_CHAT_IDS` to limit
  which chats can use the bot.
- Older revisions of this repository contained hard-coded keys. Anyone who
  deployed those revisions should rotate the affected provider keys; keys
  from old history must be treated as compromised.
