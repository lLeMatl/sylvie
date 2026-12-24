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

Before switching any live gateway, verify the selected provider with synthetic
Persian, streaming and tool-call requests, then stage the gateway configuration
with private preimages and a tested recovery path. Preserve existing gateway
settings and do not deploy an untested route. The existing Telegram Worker and
its credentials are separate and must not be modified by this proxy's deploy.

## Current staged deployment (2026-12-24)

The isolated Worker was created in [run 51685226340](https://github.com/lLeMatl/sylvie/actions/runs/51685226340)
at `https://hermes-model-relay.altiora-ir.workers.dev`. A fresh client secret was
stored as `MODEL_RELAY_SECRET` on that Worker and in the private VPS file
`~/.config/hermes-model-relay/client-secret`. No provider keys have been
installed. [Run 51685533196](https://github.com/lLeMatl/sylvie/actions/runs/51685533196)
confirmed health and authenticated `/v1/models` from the VPS; the configured
model count was zero. Master-secret support was deployed and the existing
client secret and VPS connectivity rechecked in [run 51687885830](https://github.com/lLeMatl/sylvie/actions/runs/51687885830).
No master secret was created or bound in that run. The VPS diagnostic uses a
specific user agent, so it does not prove the Hermes SDK's request behavior. The
live gateway model route has not been changed. Do not reuse the client secret
for the Telegram Worker.

## Pasting a single master configuration

Cloudflare Worker secret variables are limited to 5 KB, so the complete provided
file cannot be reliably stored as one ordinary Worker secret. Cloudflare's
account-level Secrets Store supports up to 65,536 bytes per secret. Create an
account secret named `HERMES_MASTER_ENV` scoped to **Workers**, paste the whole
file there once, and bind it to this Worker using the binding name `MASTER_ENV`.
Never replace or remove the existing `MODEL_RELAY_SECRET` binding. Dashboard
bindings are not declared in the repository's Wrangler config: a later code
deployment must explicitly preserve or re-declare the Secrets Store binding,
then verify it. The Worker reads `MASTER_ENV` asynchronously and extracts only its fixed allowlist of
provider API keys; comments, blank keys, URLs and other settings are ignored.
A duplicate or malformed recognized key fails closed. No shell expansion or
arbitrary destinations from the pasted text are permitted. Separately-set Worker
secrets take precedence over entries in the master secret. The full master text
is nevertheless accessible to the Worker at runtime; do not include unrelated
credentials. The exposed keys should be rotated.

Only the provider/model routes hardcoded in `src/index.js` are implemented.
A key being present does not establish that its model exists, that it has
quota, that its quality is adequate, or that tool calls and streaming work.
Speech endpoints, empty keys and unrelated providers are not automatically
implemented; there is no automatic cross-provider fallback. After the binding
is installed, rerun the sanitized VPS probe and test synthetic model, tool and
streaming requests before any gateway switch. Adding keys alone does not change
Hermes or prove speed, quality, availability, pricing or provider privacy.
