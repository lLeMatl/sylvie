# Hermes: what was in the Cloudflare account, and where every part of it is

## The short version

There is **no Worker named `hermes`** in the account. The account runs five
Workers, and Hermes is not one of them: it is an **engine inside the `sylvie`
Worker** — a Python agent the Sylvie app launches over ACP. The Worker bundle
contains the engine's *registration, launch contract, skills and prompts*; it
does **not** contain the Hermes Python package itself, which the app expects at
`agents/hermes-agent` in its own source tree (upstream:
[NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent), MIT
per the engine metadata).

So "all of Hermes that exists inside Cloudflare" is exactly what this folder
holds. Everything below cites the byte offset in the bundle, so any claim here
can be checked against the downloaded file.

## What the account runs

| Worker | Code size | What it is |
| --- | --- | --- |
| `sylvie` | 27.4 MB | The Sylvie app. **Hosts Hermes.** D1 + Durable Object `Sylvie` + `BROWSER` bindings, workers.dev enabled |
| `doomplay` | 5.6 MB | unrelated project |
| `aroman` | 96 KB | unrelated project |
| `sylvie-private` | 32 KB | private front for Sylvie |
| `zeroclaw-tg-proxy` | 28 KB | **this repository's** Telegram relay (`deploy/zeroclaw-telegram/proxy`) |

Account-level inventory (names only) is in `_account/INVENTORY.md`: 1 KV
namespace (`zc-intake`), 5 D1 databases, 1 Durable Object namespace, 4 queues, no
R2 (not enabled), no Worker routes.

## Every Hermes part, with its citation

Source: `workers/sylvie/code/worker.js`, 27 385 574 bytes. The full index (102
entries, with context around each) is `extracted/references.json`; the table
below is the readable subset.

| Part | Line | Byte offset | Reference |
| --- | --- | --- | --- |
| Engine registration | 4566 | 9 355 384 | `hermes:{id:"hermes",name:"Hermes Agent",summary:"general-purpose agent with skills, memory and a rich toolset",protocol:"acp",approvals:"risky",sylvieTools:"acp-unadvertised",license:"MIT",source:"agents/hermes-agent",envBin:"SYLVIE_HERMES_PYTHON"}` |
| Where the package is expected | 4566 | 9 355 581 | `agents/hermes-agent` |
| Python binary override | 4566 | 9 355 617 | `SYLVIE_HERMES_PYTHON` |
| ACP launch contract | — | 9 351 561 | `extracted/snippets/acpLaunch-hermes.js` (2.6 KB, verbatim) |
| Skill map | — | ~7 870 100 | `HERMES_SKILLS = new Map([["obliteratus","mlops/obliteratus"],["godmode","security/godmode"]])` → `extracted/hermes-skills.json` |
| Which skills are active | 4014 | 7 870 173 | `activeHermesSkills()` = rows of the D1 `skills` table with `status="active"`, joined through `HERMES_SKILLS` |
| `HERMES_HOME` | 3961 | 7 858 886 | per-engine home, overridable by `SYLVIE_HERMES_HOME` |
| `config.yaml` written at launch | 3940 | 7 858 431 | `hermes/config.yaml` in the docs; the launcher writes `$HERMES_HOME/config.yaml` |
| Ephemeral system prompt | 3954 | 7 858 709 | `HERMES_EPHEMERAL_SYSTEM_PROMPT` |
| Model id | 3924 | 7 857 022 | `hermes-4-405b` |

`extracted/SUMMARY.md` is the same index in generated form; regenerate it with
`python3 cloudflare/hermes/tools/extract-hermes.py`.

## The launch contract, read off the bundle

`acpLaunch(id, model, hermesSkills, home)` does the following when
`id === "hermes"`, in order:

1. `PYTHONPATH = <repoRoot>/agents/hermes-agent` — the package root.
2. `PYTHONDONTWRITEBYTECODE=1` — no `__pycache__` in the deployment.
3. `HERMES_HOME` = `SYLVIE_HERMES_HOME` if set, otherwise a per-engine home
   directory. **A model is mandatory** here: without one the launcher throws
   `Hermes needs a model`.
4. If the model kind is `anthropic`, `ANTHROPIC_API_KEY` is exported from the
   selected model's key.
5. `optional-skills/<skill>` is copied from the repo into
   `$HERMES_HOME/optional-skills/<skill>`, one directory per active skill.
6. `$HERMES_HOME/config.yaml` is written with the chosen model
   (`model: {provider: …, default: …}`), so Hermes reads its model from YAML, not
   from the environment.

Everything above is the *whole* interface between the Sylvie Worker and Hermes:
a Python package on a path, a home directory, a YAML config, a handful of
environment variables, and ACP over stdio.

## Bindings of the hosting Worker (names only)

Cloudflare never returns secret values. `workers/sylvie/settings.json` holds the
declared bindings:

| type | names |
| --- | --- |
| `d1` | `D1` |
| `durable_object_namespace` | `SYLVIE` → class `Sylvie` |
| `browser` | `BROWSER` |
| `plain_text` | `KEEP_AWAKE`, `SYLVIE_BUILD_SHA`, `SYLVIE_MAX_UPLOAD_MB`, `SYLVIE_PRIORITY_PROVIDER` |
| `secret_text` | `FLYROUTER_API_KEY`, `GEMINI_API_KEY`, `GITHUB_TOKEN`, `GROQ_API_KEY`, `GROQ_BASE_URL`, `HF_TOKEN`, `MISTRAL_API_KEY`, `SYLVIE_ACCESS_TOKEN`, `SYLVIE_BUNDLE_SHARD_01..03`, `SYLVIE_BUNDLE_SHARDS`, `SYLVIE_CUSTOM_API_KEY`, `SYLVIE_CUSTOM_BASE_URL`, `SYLVIE_CUSTOM_MODELS`, `SYLVIE_SECRET_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_ID` |

A Worker is served minified, so this is the deployed artefact rather than a
source tree. It is still the authoritative record of what runs.

## What is *not* in this folder, and why

- **The Hermes Python package.** The bundle references it; it is vendored from
  upstream in the app's own tree. Not downloadable from Cloudflare.
- **Secret values.** Cloudflare stores them write-only.
- **D1 rows** (skills, memories, chat). The D1 *schema* is embedded in the
  bundle as `drizzle/0000_init.sql` and can be dumped when needed; the data lives
  in the account, not in the Worker.
- **An original source tree.** No sourcemap is embedded.

`SECRETS-SCAN.md` records what the credential scan found: nothing live. The four
matches in the bundle are self-test fixtures inside Sylvie's own leak detector
(`sk-ant-api03-ZZZZ…`, `ghp_abcdefghij…`, `ghp_0123…`).

## Reproducing all of this

```bash
# 1. download again (needs the Cloudflare token that lives in repository secrets)
#    Actions -> "Fetch the Hermes worker from Cloudflare", or touch
#    deploy/zeroclaw-telegram/.fetch-trigger
# 2. rebuild the index from the bundle
python3 cloudflare/hermes/tools/extract-hermes.py
# 3. prove nothing changed since the download
./cloudflare/hermes/verify.sh
```

The fetch workflow runs steps 2 and 3 itself and commits the result, so a
re-download is comparable with `git diff`.

## Connecting it to this project

Hermes is an ACP engine that needs a Python interpreter, a home directory and a
model. Three ways to make it part of this deployment, in increasing cost:

1. **Reference only (current state).** Everything is here, cited, and verified;
   nothing runs. Zero risk, zero behaviour change.
2. **Skills first.** The two Hermes skills (`obliteratus`, `godmode`) are ordinary
   skill bundles; they can be installed into the ZeroClaw agent's
   `shared/skills/` so the Telegram bot can invoke them without Hermes itself
   running.
3. **Hermes as a sidecar.** A small Python service next to `zeroclaw` in
   `docker-compose.yml`, holding the upstream package at a pinned commit, with
   `HERMES_HOME` on the same volume, launched over ACP. This is the only variant
   that actually runs Hermes, and it needs a model key of its own.
