# Telegram relay and production deployment

**Status:** implemented but not yet verified against the owner's VPS, Cloudflare account or Telegram bot. Do not assume an active systemd service means Telegram works. Read and complete these steps before enabling production Actions. The existing Ahura `https://ahura.site/v1` / `puta` configuration and SQLite + private encrypted Hugging Face backup design are unchanged.

## Architecture and limits

The existing single Hermes gateway polls Telegram through `Hermes → HTTPS Worker → api.telegram.org`; standalone sends use the same relay. The VPS keeps SQLite and the existing backup timer. The Worker accepts requests only with a shared bearer secret, replaces the placeholder bot token with the real Cloudflare secret and only contacts Telegram. `/health` tests the Worker alone; authenticated `/ready` calls Telegram `getMe` without exposing its response. Neither checks message delivery. The Worker passes Telegram 429/`retry_after` through; Hermes/PTB handles retries. It does not retry writes itself (which could duplicate messages). Upstream errors are sanitized; polling is capped at 70 seconds and other requests at 180 seconds. Uploads/downloads are subject to Cloudflare plan request-body limits, Telegram Bot API limits and client deadlines; large media may fail. Cloudflare runtime updates, network interruptions or quotas can interrupt long polling. Telegram retains pending updates for at most 24 hours. An active webhook conflicts with `getUpdates`. Test these constraints with your actual workload.

The Worker bearer secret grants full access to the bot API, including reading updates and sending messages. Store it like a bot token; restrict who can edit the Worker, read VPS configuration, deploy or read CI secrets. Avoid logging request headers, complete upstream URLs, bodies or secrets in Cloudflare, reverse proxies and systemd. Turn off Workers request tracing/logging or verify your logging policy cannot capture credentials. TLS verification is required. HTTPS proxy administrators or a compromised trust store may be able to intercept traffic. There is no built-in per-client/IP rate limiting.

## First-time Worker setup using a GitHub runner

The manual `.github/workflows/bootstrap-relay.yml` can create and configure the Worker on a GitHub-hosted runner, so the operator does not need to run Wrangler locally. This requires Actions to be enabled and the workflow to be present on `main`; workflows on a draft PR cannot be dispatched before merge. No workflow here deploys from a PR. On the initial merge, the normal Worker job deliberately fails if this Worker has not been provisioned; the VPS job may also fail if its secrets are not configured. Do not configure production VPS deployment until the relay and actual VPS prerequisites are verified.

1. Create fresh, scoped Cloudflare API credentials and add the GitHub Secrets listed below, plus a **temporary** `TELEGRAM_BOT_TOKEN` repository secret containing the real bot token. Use GitHub settings, never chat, a command argument, code or a log. The API token needs Worker read/write permission and, for first creation, the permission Cloudflare requires to create a Worker. Enable the `workers.dev` subdomain in the Cloudflare dashboard if needed. `TELEGRAM_RELAY_URL` must be the expected HTTPS origin for the Worker in this account; verify it through the dashboard. Confirm no unrelated Worker already uses the fixed name `hermes-telegram-relay`.
2. After review and merge to `main`, open Actions → **Bootstrap Telegram relay** → Run workflow on `main`. With only the Cloudflare account ID and token available, choose `create-unconfigured` and enter `hermes-telegram-relay` as confirmation. It deploys without Worker secrets: authenticated calls fail closed and Telegram connectivity is not tested. To create and configure in one run instead, choose `create` after setting all the additional secrets above. Either creation mode checks absence using Cloudflare's API and runs tests before deploying. Initial creation is not atomic; if it fails after creating the Worker, inspect it and rerun with `configure-existing` only if you have confirmed it is the intended Worker. That mode overwrites the existing Worker's two secrets; it does not deploy code. It checks `/health` and authenticated `/ready`, not message delivery. Do not use it on an unrelated Worker. API errors are fail-closed but the existence check cannot prevent another operator racing to create the same name.
3. Remove `TELEGRAM_BOT_TOKEN` from GitHub Secrets after successful bootstrap; it remains in Cloudflare. Keep the other secrets for routine deployments. Configure the VPS and test real message receipt, reply and files as described below. A subsequent push to `main` or manual run of **Test and deploy** deploys the existing Worker and, independently, the existing VPS service; inspect each job. Rotate any credential previously posted in chat before use.

## Alternative first-time Worker setup (owner's computer)

1. Install Node 22 and run `cd cloudflare/telegram-relay && npm ci`. Authenticate Wrangler using Cloudflare's normal interactive authentication, or provide `CLOUDFLARE_ACCOUNT_ID` and an API token in your environment. Create/deploy the Worker once using `npm run deploy`. This initially has no secrets and returns 503 on authenticated routes. The Worker name is fixed in `wrangler.toml`; ensure it does not overwrite an existing production Worker.
2. Generate a long, random URL-safe shared secret (at least 32 characters, only letters, digits, `_`, `-`). Set `RELAY_SECRET` and the **real** `TELEGRAM_BOT_TOKEN` as Worker secrets through the Cloudflare dashboard or `npx wrangler secret put RELAY_SECRET` / `npx wrangler secret put TELEGRAM_BOT_TOKEN` interactively. Never commit or paste them in chat or shell command arguments. Keep the exact same relay secret for Hermes and GitHub below. Rotate both locations together when needed. Use a dedicated bot and restrict allowed users in Hermes as in `deploy/ubuntu24/README.md`.
3. Record the actual `https://…workers.dev` origin. On the VPS, set these in the service's protected Hermes home `.env` (typically `~/.hermes/.env`, permissions 600, verify `HERMES_HOME` first), without printing values:

   ```dotenv
   TELEGRAM_BOT_TOKEN=0:relay
   HERMES_TELEGRAM_RELAY_URL=https://YOUR-WORKER.workers.dev
   HERMES_TELEGRAM_RELAY_SECRET=YOUR_SHARED_SECRET
   ```

   Do not put the real bot token on the VPS. Check that existing systemd environment settings do not override the file. Backups of Hermes configuration contain the shared secret and must remain private and encrypted off-host. If changing an existing bot from direct polling, stop the existing gateway first; do not start a second poller. Verify the live service and checkout paths rather than assuming names. Restart the **same** service only after checking configuration. Check journal output for a healthy connection without exposing secrets, then test sending a message to the bot, receiving a reply, and sending/downloading representative files. Test `getUpdates` only with the production poller stopped: an independent manual poller can consume messages. Do not disable a webhook without understanding its current use.

## GitHub Actions setup

`.github/workflows/deploy.yml` runs validation and then parallel, independent Worker and VPS jobs on push to `main` or manual dispatch **on main only**, never on PRs. The VPS job is skipped until the repository Actions variable `HERMES_VPS_DEPLOY_ENABLED` is explicitly set to `true` after the VPS service and SSH prerequisites are verified. The Worker job requires the existing relay's authenticated `/ready` check to pass before it deploys. GitHub concurrency prevents simultaneous executions in this repository but pending runs can be superseded; it is not a durable deployment queue. Protect `main`, require review and restrict who can dispatch workflows or edit secrets. A manual run deploys the selected main SHA; VPS requires a fast-forward. GitHub Actions must be enabled.

Set these repository or environment secrets in GitHub settings (never commit values):

| Secret | Purpose |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| `CLOUDFLARE_API_TOKEN` | Scoped deployment token: edit only this Worker after initial creation; add only permissions/routes actually required |
| `TELEGRAM_RELAY_URL` | Exact HTTPS Worker origin, no path/query/credentials and default HTTPS port |
| `TELEGRAM_RELAY_SECRET` | Same URL-safe shared secret as Worker `RELAY_SECRET` and VPS `HERMES_TELEGRAM_RELAY_SECRET` |
| `VPS_HOST` | IPv4 address or DNS hostname of the VPS (IPv6 literals are not supported) |
| `VPS_USER` | Existing SSH account running the gateway |
| `VPS_SSH_KEY` | Dedicated private SSH deployment key for the existing account |
| `VPS_KNOWN_HOSTS` | Full, independently verified OpenSSH known_hosts entry for `VPS_HOST` |

For the manual runner bootstrap only, the real bot token is temporarily needed as the `TELEGRAM_BOT_TOKEN` GitHub secret; delete that GitHub secret after successful setup so the token remains only in Cloudflare. Verify the host key fingerprint through an independent trusted console before recording known_hosts; blindly trusting `ssh-keyscan` defeats host verification. Ensure the VPS can fetch `origin/main` noninteractively with separately configured read-only access if the repository is private. No SSH agent forwarding is used. Protect and rotate the deployment key. The deploy account can execute repository code and access local secrets; restrict Actions write/dispatch permissions accordingly.

If the relay is unhealthy, the pre-deploy `/ready` gate blocks an automatic code update; investigate and recover it manually using Cloudflare version rollback or a carefully reviewed manual deployment before retrying. It also blocks the initial deployment until bootstrap completes.

The manual **Inspect VPS safely** workflow uses these SSH secrets with strict host-key verification. It only reads selected systemd and Git metadata and whether a Telegram token is present in the default Hermes home; it does not print token values or start, stop, or modify a service. Other service names, user units, alternative Hermes homes, and external secret managers may not be detected.

The VPS script discovers an **already running system** service named `hermes-vps.service` or `hermes-gateway.service`, owned by the SSH user, and obtains its `WorkingDirectory` from systemd. It requires this directory to be the `hermes-agent` subdirectory of a clean clone of this repository, on `main`; it refuses other layouts, dirty checkouts, unrecognized or multiple active services, divergence and unavailable sudo. It does not install or create a gateway. The account needs noninteractive `sudo -n systemctl stop/start` permission for the selected unit, configured and independently reviewed by the owner; avoid broad passwordless sudo. This is deliberately fail-closed and has **not** been verified with the actual VPS. Inspect the live unit (`systemctl cat` and `systemctl show`) and adapt only after understanding its service manager, account and layout. Do not run both services/pollers.

The script locks locally, checks that the exact requested commit is an ancestor of fetched `main`, stops the service, creates a private local Hermes backup, fast-forwards, runs `setup-hermes.sh --runtime-only`, then starts the same service and checks systemd after 15 seconds. Hermes migrates stores on open; there is no separate migration command here. The local ZIP contains configuration and potentially secrets, is **not encrypted**, and is retained under `~/.local/share/hermes-deploy/backups/` with private permissions: protect disk, monitor space and establish retention. The independent HF backup should remain encrypted and private; test restoration separately. A concurrent backup timer or other writer is not stopped by this script; coordinate it yourself.

## Failure and rollback

Before new code starts, failure attempts to reset a clean checkout to its old commit and restart the old service; dependency preparation can still have altered its environment, so verify manually. Once new code might have opened/migrated databases, failure stops the service and leaves code/state in place: no automatic data downgrade. Worker and VPS jobs fail independently; a deployment can be partial. A failed Worker health check does not automatically roll back its deployed version. Investigate each job; never retry blindly.

For recovery, stop the existing service and backup current state first. Using a trusted console, inspect the previous commit and pre-deploy ZIP path printed by the job, and restore compatible code **and** state following `hermes import` documentation and `deploy/ubuntu24/README.md`; importing can overwrite state and lose changes. Test recovery before production. Use Cloudflare dashboard version rollback or Wrangler's version rollback for the Worker, retaining its appropriate secrets; verify `/health`, authenticated `/ready` and real message exchange afterwards. Manual VPS rollback can create a non-fast-forward state that blocks the next automated deploy until resolved. Do not use `git reset --hard` on a dirty checkout. Limit backup access and delete old archives according to a tested policy.

## Verification checklist

- CI tests are mock/local tests, not a real deployment. Check the Actions job results, Worker deploy version and VPS service journal.
- Confirm only one active gateway; exercise message receipt, reply, attachments, downtime/reconnect, and rate-limit handling with the real bot.
- Confirm no webhook conflict, verify `/ready` with a protected bearer header, and test large files within both services' limits.
- Merge a second reviewed change to `main`, confirm both independent jobs update and health checks pass, then test a controlled failure and rollback using non-production state first.
- Validate the daily encrypted HF backup, privacy and restoration; never infer restore success from upload alone.
