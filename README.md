# Sylvie — پنل خصوصی VLESS

پنل فارسی، راست‌به‌چپ و واکنش‌گرا برای ساخت، مدیریت و اعتبارسنجی کانفیگ VLESS روی **Cloudflare Workers + D1**. فرانت‌اند استاتیک در همان Worker سرو می‌شود. هیچ لینک، UUID، توکن یا دامنهٔ خصوصی در API عمومی نمایش داده نمی‌شود. UUID خام در D1 ذخیره نمی‌شود؛ از یک کلید محرمانه و salt تصادفی مشتق می‌شود.

> **محدودیت مهم:** Cloudflare Workers در این پروژه فقط کنترل‌پلین (پنل و API مدیریت) است؛ ترافیک عمومی VPN یا پروکسی را منتقل نمی‌کند. شرایط فعلی Cloudflare، بند §2.2.1(j)، ارائهٔ VPN یا خدمات پروکسی مشابه را بدون اجازهٔ کتبی صریح محدود می‌کند. این پروژه برای پنهان‌کردن سرویس از Cloudflare یا دورزدن قوانین طراحی نشده است. برای کانفیگ واقعی به یک سرور مستقل Xray روی میزبانی مجاز و دامنهٔ TLS نیاز است. اگر آن سرور پیکربندی نشده یا تست شکست بخورد، کانفیگ فعال یا لینک ساختگی نمایش داده نمی‌شود. [شرایط Cloudflare](https://www.cloudflare.com/terms/) · [مستندات Workers](https://developers.cloudflare.com/workers/) · [مستندات Xray VLESS](https://xtls.github.io/en/config/outbounds/vless.html)

## قابلیت‌ها

- داشبورد تیره، RTL، فارسی، سازگار با Android؛ فونت Vazirmatn محلی و بدون درخواست به سرویس فونت خارجی.
- ورود مدیر با توکن، نشست HttpOnly/SameSite/secure، بررسی Origin، محدودیت نرخ و ثبت رویداد بدون IP یا UUID.
- ساخت گروهی تا ۵ کانفیگ در هر درخواست؛ نام فارسی، UUID v4، لینک VLESS و JSON سازگار با Xray/v2rayN (VLESS + WebSocket + TLS، بدون flow).
- لینک پیش‌فرض مخفی است؛ نمایش دستی، کپی، دانلود TXT/JSON و QR محلی. اطلاعات در `localStorage` یا `sessionStorage` ذخیره نمی‌شوند؛ با خروج، تغییر تب یا یک دقیقه پس از نمایش پاک می‌شوند.
- تست واقعی: ارتقای WebSocket و TLS، احراز هویت VLESS با UUID، و درخواست HTTPS از مسیر کلاینت Xray به مقصد مشخص با پاسخ مورد انتظار. فقط پاسخ `200` و marker مطابق پذیرفته می‌شود.
- غیرفعال‌سازی دسترسی، خطاهای دقیق، آمار و مصرف منابع سرور مستقل، تاریخ آخرین تأیید و گزارش خصوصی.
- بررسی دوره‌ای هر ۱۵ دقیقه برای حداکثر ۸ کانفیگ قدیمی‌تر در هر اجرا؛ اطلاعات محرمانه فقط اگر آخرین تست کمتر از ۳۰ دقیقه قدیمی باشد قابل دریافت است. تعداد فعال فقط تأییدهای تازه را می‌شمارد.

## معماری و مرز امنیتی

```text
مرورگر مدیر ──HTTPS──> Cloudflare Worker / Static Assets
                          │
                          ├─ D1: فقط metadata، salt، هش نشست و رویداد
                          └─ HTTPS + Bearer ──> Agent مستقل روی VPS
                                                  │
                                                  ├─ Xray gRPC (فقط loopback)
                                                  └─ کلاینت Xray موقت ──TLS/WS──> Xray مستقل ──> مقصد HTTPS
```

- Cloudflare **هیچ ترافیک پروکسی کاربر را relay نمی‌کند**. دامنهٔ Xray باید مستقیم به سرور مستقل اشاره کند؛ اگر از DNS کلودفلر استفاده می‌کنید، رکورد را **DNS only** نگه دارید، نه proxied.
- دامنهٔ کنترل Agent باید HTTPS معتبر داشته باشد؛ Agent به‌صورت پیش‌فرض فقط روی `127.0.0.1:9000` گوش می‌دهد و از طریق TLS reverse proxy مستقل در دسترس Worker قرار می‌گیرد.
- Worker به دامنهٔ کنترل فقط برای عملیات مدیریت/اعتبارسنجی متصل می‌شود. هیچ مسیر عمومی برای fetch دلخواه یا relay وجود ندارد.
- UUID در D1 ذخیره نمی‌شود. D1 شامل salt تصادفی و metadata است؛ فقط مدیر با نشست معتبر می‌تواند UUID را از Worker دریافت کند. Xray برای احراز هویت باید UUID را در حافظهٔ خود داشته باشد؛ Agent آن را روی دیسک ذخیره نمی‌کند.
- اگر Xray یا VPS ری‌استارت شود، کاربران دینامیک در حافظهٔ Xray از بین می‌روند. Worker در چرخهٔ بعدی آن‌ها را مجدداً اضافه و تست می‌کند. برای دسترسی پایدار، سرور مستقل باید پایدار باشد؛ این پروژه uptime یا اینترنت رایگان تضمین نمی‌کند.
- برای حفاظت بیشتر می‌توانید Cloudflare Access را جداگانه روی دامنهٔ پنل فعال کنید؛ این جایگزین توکن مدیر نیست. `noindex` فقط جلوی ایندکس را می‌گیرد و جای احراز هویت را نمی‌گیرد.

## اجرای محلی

Node.js 22 یا جدیدتر و npm لازم است.

```bash
npm ci
npm run db:local
cp .dev.vars.example .dev.vars
# مقادیر را فقط در .dev.vars محلی وارد کنید؛ این فایل در gitignore است.
npm run dev
```

پیش‌نمایش: `http://localhost:5173` (Vite روی `0.0.0.0`؛ API به Worker محلی روی `127.0.0.1:8787` پروکسی می‌شود). برای اجرای Worker و استاتیک در یک پورت: `npm run preview`.

`.dev.vars.example` فقط نام متغیرها را دارد؛ مقادیر واقعی را در چت، Git یا فایل عمومی نگذارید. برای تولید مقادیر مستقل:

```bash
openssl rand -hex 32
```

## Secrets و متغیرهای Worker

فقط نام‌ها در این جدول آمده‌اند؛ هیچ مقدار واقعی در مخزن نیست.

| نام                | محل                        | توضیح                                                                                                                     |
| ------------------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `ADMIN_TOKEN`      | Cloudflare Secret          | حداقل ۳۲ کاراکتر؛ توکن ورود مدیر.                                                                                         |
| `CONFIG_KEY`       | Cloudflare Secret          | حداقل ۳۲ کاراکتر؛ کلید HMAC برای مشتق‌کردن UUID. پس از ساخت کانفیگ آن را عوض نکنید؛ در غیر این صورت UUIDها تغییر می‌کنند. |
| `UPSTREAM_TOKEN`   | Cloudflare Secret          | همان `AGENT_TOKEN` روی سرور مستقل؛ حداقل ۳۲ کاراکتر.                                                                      |
| `UPSTREAM_URL`     | Cloudflare Secret          | مبدا HTTPS کنترل Agent، بدون path/query/credential؛ مثلاً `https://control.example.com`.                                  |
| `XRAY_PUBLIC_HOST` | Cloudflare Secret          | دامنهٔ TLS سرور مستقل؛ مثلاً `edge.example.com`.                                                                          |
| `XRAY_PORT`        | Cloudflare Secret یا var   | پیش‌فرض `443`.                                                                                                            |
| `XRAY_PATH`        | Cloudflare Secret          | مسیر WebSocket؛ پیش‌فرض `/sylvie`؛ مسیر را با Xray و Caddy هماهنگ کنید.                                                   |
| `D1_DATABASE_ID`   | GitHub variable یا محیط CI | ID واقعی D1؛ حساس نیست. اگر موجود نباشد، workflow پایگاه را بر اساس نام پیدا یا می‌سازد.                                  |
| `SYLVIE_URL`       | GitHub variable            | آدرس نهایی Worker برای health check اختیاری؛ نه UUID و نه توکن.                                                           |

تنظیم در Cloudflare:

```bash
npx wrangler login
npx wrangler secret put ADMIN_TOKEN
npx wrangler secret put CONFIG_KEY
npx wrangler secret put UPSTREAM_TOKEN
npx wrangler secret put UPSTREAM_URL
npx wrangler secret put XRAY_PUBLIC_HOST
npx wrangler secret put XRAY_PATH
```

اگر `ADMIN_TOKEN` تنظیم نشده باشد، ورود مدیر با `503` و پیام دقیق شکست می‌خورد. اگر سرور مستقل یا کلید کانفیگ تنظیم نشده باشد، ساخت با `503 UPSTREAM_NOT_CONFIGURED` شکست می‌خورد؛ هیچ کانفیگ فعال ساخته نمی‌شود.

## راه‌اندازی سرور مستقل Xray

1. یک سرور مستقل با مجوز استفاده از Xray و دو نام DNS با TLS معتبر تهیه کنید. در این محیط هیچ VPS یا endpoint واقعی ارائه نشده است.
2. Xray رسمی را نصب کنید؛ نمونهٔ تنظیم در `agent/xray.server.example.json` است. `clients` عمداً خالی است؛ Agent کاربران را با gRPC اضافه می‌کند. API فقط روی loopback باشد.
3. `agent/Caddyfile.example` را برای دامنه‌های خود تنظیم کنید. رکوردهای DNS باید به IP مستقل اشاره کنند؛ اگر از Cloudflare DNS استفاده می‌کنید، DNS only. Caddy روی همان سرور مستقل TLS و WebSocket را سرو می‌کند.
4. مخزن را روی `/opt/sylvie` کپی کنید، `npm ci` اجرا کنید و یک کاربر سیستم `sylvie` بسازید. `agent/sylvie-agent.service` نمونهٔ systemd است؛ `EnvironmentFile` روی `/etc/sylvie/agent.env` باید فقط برای سرویس خواندنی باشد (`chmod 600`).
5. `.env.example` را به `/etc/sylvie/agent.env` کپی و مقادیر واقعی را فقط در محیط سرور تنظیم کنید. `AGENT_TOKEN` باید همان `UPSTREAM_TOKEN` در Cloudflare باشد. هیچ مقدار واقعی در مخزن قرار ندهید.
6. `XRAY_BIN` باید مسیر Xray رسمی باشد. `PROBE_URL` باید HTTPS و `PROBE_MARKER` یک رشتهٔ کوتاه و پایدار در پاسخ همان مقصد باشد؛ پیش‌فرض `https://example.com/` و `Example Domain` است. Agent هیچ URL دلخواهی از مرورگر قبول نمی‌کند.
7. `systemctl enable --now sylvie-agent` و بررسی `journalctl -u sylvie-agent`. Agent فقط روی loopback گوش می‌دهد؛ Xray API هم فقط loopback است.

## استقرار Cloudflare و GitHub

Workflowهای `ci.yml` و `deploy.yml` اضافه شده‌اند. برای استقرار واقعی، حساب Cloudflare و توکن معتبر لازم است؛ مقدار `CLOUDFLARE_API_TOKEN` یا `CLOUDFLARE_ACCOUNT_ID` در محیط محلی قرار داده نشده است. این پروژه با نام Worker `sylvie-private` و پایگاه `sylvie-private-db` مستقر می‌شود؛ Worker قدیمی `sylvie` که ممکن است Durable Object داشته باشد، تغییر داده نمی‌شود.

```bash
node scripts/configure-d1.mjs   # پس از wrangler login؛ ID واقعی را پیدا/می‌سازد
npm run db:remote
npm run deploy
npm run health -- https://YOUR-WORKER.workers.dev
```

`wrangler.toml` برای توسعه محلی آماده است اما ID واقعی D1 را نمی‌داند؛ مقدار `REPLACE_WITH_REAL_D1_ID` فقط برای local است و workflow قبل از deploy آن را با ID واقعی جایگزین می‌کند. برای GitHub Actions، `CLOUDFLARE_ACCOUNT_ID` و `CLOUDFLARE_API_TOKEN` باید در GitHub Secrets باشند؛ توکن باید مجوز Worker/D1 مناسب داشته باشد. `deploy.yml` روی `main` یا اجرای دستی فعال می‌شود. پس از استقرار، workflow در صورت نبود `CONFIG_KEY` یک مقدار تصادفی می‌سازد و فقط در Cloudflare Secrets ذخیره می‌کند؛ مقدار هرگز چاپ نمی‌شود و اگر کلید موجود باشد، روی آن بازنویسی نمی‌کند.

## API

| مسیر                                 | دسترسی          | توضیح                                                                                    |
| ------------------------------------ | --------------- | ---------------------------------------------------------------------------------------- |
| `GET /api/health`                    | عمومی           | سلامت Worker فقط؛ هیچ دامنه/UUID/توکن برنمی‌گرداند.                                      |
| `POST /api/login`                    | عمومی، محدودشده | `{ "token": "..." }`؛ نشست امن صادر می‌کند.                                              |
| `POST /api/logout`                   | مدیر            | نشست را باطل می‌کند.                                                                     |
| `GET /api/admin/me`                  | مدیر            | وضعیت نشست.                                                                              |
| `GET /api/admin/configs`             | مدیر            | فقط metadata؛ بدون UUID یا salt.                                                         |
| `POST /api/admin/configs`            | مدیر            | `{ "label": "خصوصی", "count": 1 }`؛ حداکثر ۵.                                            |
| `GET /api/admin/configs/:id/secret`  | مدیر            | فقط برای کانفیگ فعال با تست تازه؛ لینک، JSON و UUID.                                     |
| `POST /api/admin/configs/:id/verify` | مدیر            | تست واقعی مجدد.                                                                          |
| `PATCH /api/admin/configs/:id`       | مدیر            | `{ "disabled": true }`؛ در صورت شکست لغو، وضعیت `disable_failed` و اطلاعات مخفی می‌ماند. |
| `GET /api/admin/stats`               | مدیر            | تعدادها و منابع سرور مستقل.                                                              |
| `GET /api/admin/audit`               | مدیر            | رویدادها بدون اطلاعات حساس.                                                              |

## تست‌ها

```bash
npm test                 # Worker/D1، امنیت، UUID، لینک و JSON
npm run build            # TypeScript + Vite
npm run test:e2e         # Playwright؛ ابتدا npx playwright install chromium
npm run test:integration # Xray واقعی؛ اگر binary موجود نباشد، skip صریح
```

تست integration محلی یک سرور Xray واقعی با TLS/WebSocket و یک مقصد HTTPS محلی راه می‌اندازد، سپس کلاینت Xray واقعی را از مسیر SOCKS5 اجرا می‌کند و UUID معتبر/نامعتبر را بررسی می‌کند. برای اجرای محلی، `XRAY_BIN` را به مسیر Xray رسمی تنظیم کنید. CI باینری رسمی `v26.12.22` را با SHA256 پین‌شده دانلود می‌کند. تست endpoint مستقل اختیاری با `XRAY_TEST_HOST`, `XRAY_TEST_PORT`, `XRAY_TEST_PATH`, `XRAY_TEST_UUID`, `XRAY_TEST_TARGET`, `XRAY_TEST_MARKER` انجام می‌شود؛ UUID تست فقط در GitHub Secret باشد.

## عیب‌یابی

- `ADMIN_NOT_CONFIGURED`: `ADMIN_TOKEN` در Cloudflare Secrets تنظیم نشده یا کوتاه است.
- `UPSTREAM_NOT_CONFIGURED`: یکی از `UPSTREAM_URL`, `UPSTREAM_TOKEN`, `CONFIG_KEY`, `XRAY_PUBLIC_HOST` تنظیم نشده یا معتبر نیست.
- `UPSTREAM_UNREACHABLE` / `UPSTREAM_REJECTED`: Agent یا TLS کنترل در دسترس نیست، یا توکن Agent/Worker یکسان نیست.
- `TLS_FAILED`: گواهی دامنهٔ Xray معتبر نیست؛ SNI و DNS مستقیم را بررسی کنید.
- `WEBSOCKET_FAILED`: مسیر WebSocket، reverse proxy یا firewall را بررسی کنید.
- `VLESS_AUTH_FAILED`: Xray API یا inbound tag و UUID را بررسی کنید.
- `EGRESS_FAILED`: مسیر Xray به مقصد HTTPS پاسخ مورد انتظار نداد؛ این با handshake موفق فرق دارد.
- `DISABLE_FAILED`: لغو در سرور تأیید نشد؛ اطلاعات در پنل فوراً مخفی می‌شود و باید دوباره تلاش کنید.
- `NOT_ACTIVE` / تست منقضی: اطلاعات محرمانه فقط پس از تأیید تازه نمایش داده می‌شود.

هیچ مقدار واقعی توکن، UUID، IP یا دامنهٔ خصوصی در این README وجود ندارد؛ نمونه‌های `example.com` صرفاً مستندات هستند.
