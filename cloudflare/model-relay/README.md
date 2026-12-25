# Hermes model relay (separate from Telegram)

This Worker is a narrowly scoped OpenAI-compatible proxy. It reads provider
keys from Cloudflare secrets (individual Worker secrets or one account-level
Secrets Store secret) and accepts a separate long random `MODEL_RELAY_SECRET`
from Hermes. It never returns provider keys to Hermes, logs
no prompts or credentials, uses fixed upstream URLs, refuses redirects and
streams successful SSE responses. Only the explicitly mapped model IDs in
`src/index.js` are supported; there is no automatic fallback between providers.
Requests are limited to 2 MB. A provider request sends conversation content to
the selected provider and Cloudflare; verify each provider's privacy policy,
pricing and retention before use.

The Worker is initially created **without provider credentials**. A newly
created, unconfigured Worker rejects requests unless a client secret is
installed. Install or rotate only the needed provider secrets in the Cloudflare
dashboard as secret bindings, never in git or Actions inputs. Supported binding
names are `CROWLLM_API_KEY`, `KITANI_API_KEY`, `GROQ_API_KEY`,
`INFERCOM_API_KEY`, `AI_API_KEY`, `GEMINI_API_KEY`, `MISTRAL_API_KEY` and
`CROWLLM_API_KEY_2` through `_4`. The configured-provider list at
`GET /v1/models` is authenticated. An advertised model is not proof that its
provider account can use it or that it supports tools correctly.

Before switching a live primary route, verify the selected provider with synthetic
Persian, streaming and tool-call requests, then stage the gateway configuration
with private preimages and a tested recovery path. Preserve existing gateway
settings and do not deploy an untested route. A separately tested fallback has
been added as described below; this does not change the primary model. The
existing Telegram Worker and its credentials are separate and must not be
modified by this proxy's deploy.

## Current staged deployment (2026-12-24)

The isolated Worker was created in [run 51685226340](https://github.com/lLeMatl/sylvie/actions/runs/51685226340)
at `https://hermes-model-relay.altiora-ir.workers.dev`. A fresh client secret was
stored as `MODEL_RELAY_SECRET` on that Worker and in the private VPS file
`~/.config/hermes-model-relay/client-secret`. Master-secret support was deployed
in [run 51687885830](https://github.com/lLeMatl/sylvie/actions/runs/51687885830).
In [run 51688763336](https://github.com/lLeMatl/sylvie/actions/runs/51688763336),
a new Secrets Store secret was bound as `MASTER_ENV`; the user subsequently
updated its placeholder. The secret editor flattened the supplied text into one
line, so the parser now also handles space-delimited assignments. In
[run 51690245686](https://github.com/lLeMatl/sylvie/actions/runs/51690245686),
an authenticated VPS probe saw 20 mapped model IDs. Synthetic arithmetic
streaming and non-streamed tool-call checks passed for Kitani, Groq, Infercom
and Ahura; Gemini failed the arithmetic check, Crow routes returned 503 and
Mistral returned 502. These are individual samples, not general reliability or
quality results. A later [SDK probe](https://github.com/lLeMatl/sylvie/actions/runs/51690995106)
using a VPS virtual environment passed synthetic JSON, streamed tool call, and
tool-result follow-up checks for Kitani, Infercom and Ahura; Groq returned 403.
A later [probe](https://github.com/lLeMatl/sylvie/actions/runs/51692206259) used
a virtual environment mapped by the live gateway process: Infercom and Ahura
passed the same checks; Kitani failed JSON on that attempt. In
[run 51692951266](https://github.com/lLeMatl/sylvie/actions/runs/51692951266),
the gateway was configured with Infercom as a fallback while keeping the
existing Ahura primary and without restarting the gateway. The relay client
credential is also stored in the private gateway config for this fallback;
provider keys remain in the Secrets Store. Private pre/post images are retained
under `~/.local/share/hermes-model-fallback/51692951266/transaction` and contain
credentials. [Run 51693347494](https://github.com/lLeMatl/sylvie/actions/runs/51693347494)
tested the installed entry using Hermes' route resolver with synthetic JSON and
tool requests; [run 51693503716](https://github.com/lLeMatl/sylvie/actions/runs/51693503716)
confirmed the gateway active, fallback configured and primary unchanged. An
actual production-turn failover has not been forced or verified. Do not reuse the
client secret for the Telegram Worker.

## Pasting a single master configuration

Cloudflare Worker secret variables are limited to 5 KB, so the complete provided
file cannot be reliably stored as one ordinary Worker secret. Cloudflare's
account-level Secrets Store supports up to 65,536 bytes per secret. The account
secret `HERMES_MASTER_ENV` and Worker binding `MASTER_ENV` already exist. Edit
that account secret's placeholder value and paste the whole file there once;
keep its Workers scope. Never replace or remove the existing `MODEL_RELAY_SECRET` binding.
For future deployments, `npm run deploy` uses a temporary Wrangler configuration
resolved from the existing Worker bindings and fails closed if an unexpected
binding is present. It needs the standard Cloudflare account and API token
environment variables. Verify authenticated access after deployment. Do not run
`wrangler deploy` directly with the repository's bare configuration, which does
not declare this account's master binding. The Worker reads `MASTER_ENV`
asynchronously and extracts only its fixed allowlist of
provider API keys. In normal multiline input, comment lines, blank keys, URLs
and unrelated settings are ignored. In flattened input, whitespace separates
assignments and literal values; original comment boundaries cannot be recovered,
so avoid commented-out provider assignments. A duplicate or malformed
recognized key fails closed. No shell expansion or arbitrary destinations from
the pasted text are permitted. Separately-set Worker
secrets take precedence over entries in the master secret. The full master text
is nevertheless accessible to the Worker at runtime; do not include unrelated
credentials. The exposed keys should be rotated.

Only the provider/model routes hardcoded in `src/index.js` are implemented.
A key being present does not establish that its model exists, that it has
quota, that its quality is adequate, or that tool calls and streaming work.
Speech endpoints, empty keys and unrelated providers are not automatically
implemented; there is no automatic cross-provider fallback. After the binding
is installed, rerun the sanitized VPS probe and test synthetic model, tool and
streaming requests before any gateway switch. The existing Infercom fallback is not a
primary switch. Adding keys alone does not prove speed, quality, availability,
pricing or provider privacy.

## Optional bounded local compression bridge

`local_proxy.py` provides an authenticated loopback-only OpenAI-compatible
bridge for VPS paths that fail on large uploads to the Worker. It gzip-encodes
requests and forwards them over verified TLS to the fixed Worker; it does not
receive provider credentials, log messages, or truncate input. The Worker only
accepts the explicit `X-Hermes-Compression: gzip` extension after client
authentication and bounds both compressed and decompressed data at 2 MB.

On the measured VPS, unauthenticated 50 KB uploads to the Worker disconnected
while the same request from a GitHub runner worked. The bridge sends compressed
payloads of up to 24 KB directly; larger ones are split into authenticated
16 KB requests, assembled by an ephemeral Durable Object, then forwarded without
truncation. Each upload has a 120-second acceptance window and holds at most
1,024,000 compressed bytes in memory. No upload content is written to Durable
Object storage or logs; expiration cleanup is best-effort while the object is
alive, and eviction or missing chunks fails the request. The raw input limit is
still 2 MB. The Worker deployment requires the `UPLOADS` Durable Object binding
and its migration; the preserving deploy script declares both and refuses
unexpected bindings. The authenticated client secret is a trust boundary:
anyone holding it can submit model requests and temporary uploads.

The additive Worker and a parallel bridge were deployed and tested; the gateway
configuration now points at the parallel bridge without stopping the old one.
See `deploy/autodeploy/PERFORMANCE.md` for run links, rollback image location,
and the distinction between synthetic tests and an actual Telegram turn.
