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
