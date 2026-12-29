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
- **Strict privacy is currently a fail-closed quarantine mode, not a
  zero-knowledge Telegram assistant.** Telegram delivers plaintext bot
  updates and metadata to the Worker; a Worker-held encryption key does not
  change that trust boundary. Read [`PRIVACY_ARCHITECTURE.md`](PRIVACY_ARCHITECTURE.md)
  before enabling strict mode or claiming end-to-end privacy. Strict deploys
  remove the Telegram webhook and disable VPS execution; legacy data still
  requires an explicit purge/migration. Strict mode is enabled only with the
  explicit `strict_privacy=true` deploy input. To return a quarantined Worker
  to normal Telegram service, dispatch `deploy.yml` with
  `strict_privacy=false` and `exit_strict_privacy=true`; recovery verifies
  both Worker health and the registered webhook rather than assuming success.
- Credentials live only in environment secrets (`wrangler secret put` or
  GitHub Actions secrets). Never commit tokens or API keys.
- Set `TELEGRAM_WEBHOOK_SECRET` so Telegram webhook requests are
  authenticated with `X-Telegram-Bot-Api-Secret-Token`.
- For a personal/single-owner bot, set `SYLVIE_ALLOWED_CHAT_IDS` to limit
  which chats can use the bot.
- Older revisions of this repository contained hard-coded keys. Anyone who
  deployed those revisions should rotate the affected provider keys; keys
  from old history must be treated as compromised.
