# Sylvie privacy architecture and threat model

## Status: strict mode is a quarantine, not a zero-knowledge assistant

The requested guarantee has two different parts:

1. **No user data on the VPS.** Strict mode disables the VPS execution plane:
   terminal/filesystem/browser/voice jobs, cron and feed state, the MTProto
   userbot, and workspace/source snapshots. The strict agent does not create
   its workspace, read legacy state, or emit dynamic journal messages. The
   deployment workflow has a `strict_privacy` input that skips those installers.
2. **Cloudflare (and other providers) must not be able to understand user
   data.** The current Telegram Bot API architecture cannot provide this
   guarantee. Telegram delivers a bot update as plaintext to the Worker, and
   Telegram/Cloudflare also observe metadata such as chat identifiers,
   timestamps, message sizes, IP addresses, and timing.

Accordingly, **strict mode is intentionally fail-closed**. It refuses Telegram
webhook requests before parsing their bodies, refuses VPS execution routes,
and permits only health checks plus an authenticated sealed liveness poll.
It does not answer normal Telegram questions. This is safer than presenting a
partly encrypted bot as private.

## What the cryptography does—and does not do

- `SYLVIE_DATA_KEY` encrypts values written through the Worker store wrapper.
  Strict storage envelopes use AES-256-GCM (`enc:v2:`), random 96-bit IVs, and
  key-bound additional authenticated data (AAD). Strict storage keys are
  deterministic HMAC pseudonyms (`key:v2:` for strict records, with `key:v1:`
  reserved for legacy cleanup), rather than readable chat ids.
- `SYLVIE_E2E_KEY` seals the Worker/VPS bridge with ChaCha20 + HMAC and
  domain-separated keys. Strict liveness payloads contain no cron notes,
  userbot events, jobs, or results.
- These keys are held by the Worker (and the bridge key by the agent). The
  Worker can decrypt values while processing them. **This is encryption at
  rest and in transit, not end-to-end encryption against Cloudflare.** A
  Cloudflare operator, compromised Worker, or someone with Worker secrets can
  access plaintext.
- Cloudflare's own KV/DO encryption and TLS do not change that trust model.
- Strict mode does not automatically prove that old data has been removed.
  Existing plaintext/v1 KV or DO records, VPS state files, Telethon session
  files, browser profiles, voice files, journals, and old source snapshots
  need an explicit, audited purge or migration. Store reads fail closed and
  strict writes/deletes remove legacy logical keys they touch, but untouched
  historical records must be handled by the operator. Already-running
  browser/userbot processes and isolate-local caches can also survive a mode
  transition until the service or isolate is recycled; strict routes do not
  expose them, but recycling and artifact purging are separate operational
  steps.
- Deployment order is fail-closed: `deploy.yml` with `strict_privacy=true`
  removes and verifies the Telegram webhook before secret upload/deployment,
  and `deploy-agent.yml` verifies a healthy strict live Worker before rotating
  Worker secrets. Strict quarantine is opt-in; old GitHub/MASTER_ENV strict
  values do not silently re-enable it on a standard deploy. Standard deploys
  clear `SYLVIE_STRICT_PRIVACY` and convert legacy strict values to the
  compatibility privacy mode (`SYLVIE_PRIVACY_MODE=1`), preserving the
  non-quarantine privacy protections.
- If the live Worker is strict, an ordinary deploy refuses with an actionable
  error. The deliberate recovery is `deploy.yml` with
  `strict_privacy=false` and `exit_strict_privacy=true`; it verifies live
  `strictPrivacy=false`, then verifies both Telegram `setWebhook` and
  `getWebhookInfo` before reporting recovery. If the GitHub copy of
  `SYLVIE_E2E_KEY` is absent during a strict deploy, `deploy.yml` checks only
  Cloudflare secret names and preserves an existing key without reading its
  value; missing keys from both sources still refuse deployment. The agent
  workflow repeats the webhook deletion check as a final strict safety net.
  No legacy-data purge is performed by either workflow.

## Required design for a genuine zero-knowledge deployment

A real implementation needs all of the following; adding another Worker
secret is not enough:

1. Generate and retain encryption keys in the user's browser/device, never in
   Cloudflare or the VPS. Use authenticated encryption with independent keys
   and a documented key-recovery/rotation policy.
2. Encrypt and authenticate messages before they leave that device. The
   server may relay ciphertext, but must not receive the decryption key.
3. Remove plaintext Telegram Bot API ingestion from this path. Telegram cloud
   chats and bot updates are not end-to-end encrypted client-to-client
   channels. A custom client or another transport is required.
4. Perform inference locally on the user's device, or use a user-controlled
   inference service that receives only ciphertext and has a separate trusted
   execution design. A cloud LLM cannot answer a prompt it cannot decrypt.
5. Address metadata separately (padding, timing, account/chat identifiers,
   and network addresses). Content encryption alone does not hide metadata.
6. Disable or explicitly purge VPS persistence and observability in the strict
   deployment, and test key loss, wrong keys, tampering, and mode transitions.

Until those pieces exist, the honest supported behavior is the quarantine
mode described above—not “Cloudflare cannot understand anything.”

## Audit checklist for the next implementation phase

- [ ] Client-held key generation and non-exportable key storage.
- [ ] Authenticated client-to-server encrypted transport and replay protection.
- [ ] Local/client-side inference or an explicitly trusted inference boundary.
- [ ] No plaintext Telegram webhook or userbot path in strict deployments.
- [ ] Explicit legacy KV/DO/VPS purge and verification, including journals and
      browser/voice/session artifacts.
- [ ] Metadata threat model and tests with synthetic user data only.
- [ ] Independent security review and the complete Steps 0–26 audit.
