# What this is

The Worker code that was already running in the Cloudflare account, downloaded
through the Cloudflare API by `.github/workflows/fetch-cloudflare.yml` and
committed here so it can be read, referenced and connected to this project.

Downloaded: 2026-12-27T11:45:28Z
Account: `secrets.CLOUDFLARE_ACCOUNT_ID` (not written to the repository)
Workers: aroman, doomplay, sylvie, sylvie-private, zeroclaw-tg-proxy

## Layout

```
cloudflare/hermes/
  workers/<name>/
    code/               the deployable modules, exactly as served
    worker-metadata.json  the multipart metadata part (bindings, main module)
    settings.json       bindings, compatibility date, usage model
    subdomain.json      workers.dev exposure
    schedules.json      cron triggers
  _account/             account-level inventory: routes, KV, D1, R2, queues, durable objects
  SECRETS-SCAN.md       what the redaction pass found
  MANIFEST.sha256       per-file digests of everything above
```

## Notes

- Secret *values* are never returned by the API, only binding names; anything that
  still looked like a credential was replaced with `REDACTED` and listed in
  `SECRETS-SCAN.md`.
- This is the deployed bundle, not the original source tree: a Worker is stored
  minified or bundled as served. It is the authoritative record of what runs.
- 35 files, manifest in `MANIFEST.sha256`.
