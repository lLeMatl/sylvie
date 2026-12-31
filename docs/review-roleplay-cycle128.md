# Cycle 128 — One test gate everywhere: CI/deploy parity with `npm test` (steps 0–26)

Scope: «حرفه‌ای‌تر کن» + «تمام کارها رو خودت انجام بده» with the full
26-step ritual. Step 0 compared the three places that define "the
tests pass" and they had silently diverged:

| Gate | Suites run | Missing |
|---|---|---|
| `worker/package.json` `npm test` | 26 | — (source of truth) |
| `.github/workflows/test.yml` | 12 | 14 |
| `deploy.yml` deploy gate | 9 | 17 (incl. all cognitive suites) |

The 14 suites CI never ran include every regression suite from
Cycles 125–127: `test_persian_commands`, `test_bot_self_id`,
`test_help_owner_view`, `test_pagination_doctor126`,
`test_object_injection126`, `test_caption_limits127`, plus the
visible-length/catalog/wordcut/voice proto suites and
`test_agent_route_auth`. A regression in plain-Persian routing,
pagination guest-hiding, or caption clamping would merge and deploy
with every check green. The deploy gate — the last line before
production — was the *narrowest* of the three.

## Fixes (steps 1–12)

1. **Both workflows run the one chain.** `test.yml`'s thirteen
   hand-listed steps collapsed into `npm --prefix worker test`
   (timeout 10m → 20m for the full chain); `deploy.yml`'s nine-line
   gate became the same invocation, keeping the cheap syntax loop.
   New suites now gate automatically — registration in
   `worker/package.json` is the only step a future cycle must
   remember, and it already does it.
2. **Source-lock (Test 52b in `test_pipeline.mjs`):** both workflow
   files must contain `npm --prefix worker test` and must not
   hand-list `node test/test_*.mjs` steps. Mutation-verified:
   replacing the step with a single hand-listed suite turns the
   pipeline red; restored → green.
3. **Syntax loop covers the whole tree.** The old glob
   `worker/sylvie/*.js` skipped `worker/sylvie/cognitive/*.js`
   (8 files); both workflows now `find` all 32 JS files outside
   `node_modules`. Both workflow files re-validated as YAML.

## Self-doubt pass (steps 14–15, 22–23)

- *Was the subset intentional?* Possibly a runtime concern when the
  chain was shorter — but the full chain runs locally in ~4 minutes
  on this sandbox, well inside a 20-minute CI budget, and the
  deploy job already allows 20. If runtime ever becomes the issue,
  the fix is sharding the one chain, not silently dropping suites.
- *Confirmation bias:* the green local `npm test` runs of Cycles
  125–127 created false confidence that CI had verified the same
  things. It had not. The lists were diffed mechanically
  (26 vs 12 vs 9) instead of eyeballed.
- *Examined, deliberately untouched:* after PR #352 moved the
  MTProto relay pipe from the Durable Object to a Worker route, the
  `MT_RELAY_DO` binding/migration in `wrangler.toml` looks unused.
  Removing a DO class needs a delete-class migration and a verified
  deploy; doing it blind in a CI-gate cycle would be the wrong risk
  trade. Recorded in the security doc for a dedicated, deploy-
  verified cleanup.
- *Complaints checked (step 23):* "14 suites missing" is a diff,
  not an impression; names are listed in the security doc.

## Roleplay reviews (steps 20–21)

### غلام حسین عسکری به امیر زارعی — شکایت UI

«امیر، بالای هر PR یه ردیف تیک سبز می‌بینم و دلم قرص می‌شه — بعد
می‌بینم CI فقط ۱۲ تا از ۲۶ تا تست رو اجرا کرده و گیت deploy فقط ۹ تا.
این تیک سبز ظاهر فریبنده‌ست؛ نشون می‌ده همه‌چیز سبزه درحالی‌که نصف
تست‌ها اصلاً توی صحنه نیستن. داشبوردی که نصف واقعیت رو نشون بده از
نداشتن داشبورد بدتره.»

**رفع واقعی:** هر دو workflow دقیقاً زنجیرهٔ کامل `npm test` را اجرا
می‌کنند و قفل Test 52b نمی‌گذارد فهرست دستی برگردد.

### محمد جمشیدی به حسین کرمی — شکایت UX

«حسین، من محلی `npm test` می‌گیرم، ۲۶ سوئیت سبز می‌شه، بعد توی CI یه
چیز دیگه اجرا شده، توی deploy یه چیز سوم. «روی ماشین من کار می‌کنه»
این‌جا وارونه شده: روی ماشین من سخت‌گیرانه‌تره. توسعه‌دهنده باید بتونه
به یه فرمان واحد اعتماد کنه؛ الان سه تا فرمان هست و هر سه تعریف
متفاوتی از “درسته” می‌دن.»

**رفع واقعی:** یک فرمان واحد در هر سه جا (`npm --prefix worker test`)؛
ثبت سوئیت جدید در `worker/package.json` به‌صورت خودکار آن را وارد هر
دو گیت می‌کند.

## Verification (steps 16–19, 24–26)

- `node test/test_pipeline.mjs` — pass incl. new Test 52b lock
  (mutation-verified red-then-green).
- YAML re-parsed for both workflows; syntax loop executed locally
  over all 32 JS files.
- Full `npm test` chain, agent tests, and `npm audit` re-run green
  before commit; the PR's own CI run (now the full chain) is the
  live proof, and the post-merge deploy run is watched to
  completion via `gh`.

Carried open (owner decisions, unchanged): the actual
`SYLVIE_AGENT_TERM_ALLOWLIST` value on the VPS; guest self-forget
policy. Eighth security audit in `docs/security-scan.md`.
