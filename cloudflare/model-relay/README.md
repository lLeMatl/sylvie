# Hermes model relay (separate from Telegram)

This Worker is a narrowly scoped OpenAI-compatible proxy. It stores provider
keys as Cloudflare Worker secrets and accepts a separate long random
`MODEL_RELAY_SECRET` from Hermes. It never returns provider keys to Hermes, logs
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
`INFERCOM_API_KEY`, and `AI_API_KEY`. The configured-provider list at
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
model count was zero. The VPS diagnostic uses a specific user agent, so it does
not prove the Hermes SDK's request behavior. The live gateway model route has
not been changed. Do not reuse the client secret for the Telegram Worker.

To stage the highest-priority Crow route, the account owner can rotate its
exposed provider key and add it as a **secret** named `CROWLLM_API_KEY` in
Cloudflare's settings for `hermes-model-relay`; do not send it through chat or a
workflow dispatch input. Do not replace or remove `MODEL_RELAY_SECRET`. Then
rerun the sanitized VPS probe and perform synthetic model, tool and streaming
tests before any gateway switch. Other supported provider keys may be added the
same way if wanted. Adding keys alone does not change Hermes or prove speed,
quality, availability, pricing or provider privacy.
