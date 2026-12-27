# REST API — `/api/v1`
احراز هویت: `Authorization: Bearer <token>`. نقش‌ها: owner, operator, viewer. سند ماشینی: `GET /openapi.json`.

| Method | Path | توضیح |
|---|---|---|
| GET | /health | عمومی |
| GET | /status | منابع، Providerها، Sandbox |
| POST | /tasks | `{prompt, project?}` |
| GET | /tasks , /tasks/{id} | فهرست / وضعیت |
| GET | /tasks/{id}/stream | SSE رویدادها و نتیجه |
| POST | /tasks/{id}/cancel , /resume , /feedback | feedback: `{score, comment}` |
| POST | /chat | `{message, conversation?}` |
| GET | /agents /models /skills /projects /metrics | |
| GET | /memory/search?q=&project= | |
| DELETE | /memory/{id} | اول 202 + approval_id |
| POST | /files | بدنه خام + هدر `X-Filename` |
| POST | /learn | `{source: "https://…", project?}` |
| GET/POST | /approvals , /approvals/{id} | `{approve: true}` |
| GET | /audit/verify | صحت زنجیره |

خطاها: 400، 401، 403، 404، 413، 429، 503. Webhook اختیاری `SYLVIE_WEBHOOK_URL` با امضای HMAC.
توقف وظیفه: پروسه‌های Sandbox کشته می‌شوند؛ درخواست LLM در حال انجام تا پایان همان فراخوانی ادامه می‌یابد.
