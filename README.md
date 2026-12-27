# Sylvie 🌱 — نسخه یکپارچه روی Cloudflare Worker

> «یا باید راهی پیدا کنم یا راهی بسازم.»

این ریپو حالا **یک پروژه واحد** است: ربات تلگرام + هسته هوش مصنوعی Sylvie، ادغام‌شده در یک Cloudflare Worker که به‌صورت خودکار روی هر push به `main` مستقر می‌شود.

- **رابط کاربر:** بات تلگرام (دستورات، کال‌بک، اینلاین، صدا، تصویر، سند)
- **هسته هوشمند Sylvie** در `worker/sylvie/` — پورت JavaScript همان منطق نسخه پایتون:
  - `fastpath.js` — نرمال‌سازی فارسی/عربی، استخراج واژه و تشابه کسینوسی (parity دقیق با پیاده‌سازی Python و Rust؛ طول نابرابر = امتیاز ۰)
  - `memory.js` — حافظه بلندمدت هر کاربر با بازیابی کسینوسی؛ روی KV اگر bind شده باشد، وگرنه در حافظه isolate
  - `router.js` — رجیستری providerها و مسیریابی بر اساس حالت (fast/smart/uncensored)؛ کلیدها **فقط از env**
  - `netguard.js` — گارد SSRF برای ابزار وب (`/fetch`) با اعتبارسنجی هر hop ریدایرکت
  - `godmode.js` — راهنمای فشرده builtin ‏godmode (غیرفعال‌سازی: `SYLVIE_GODMODE=0`)
- **مهارت‌های بات** در `worker/skills.js` — محاسبات دقیق (فارسی/انگلیسی)، ابزارهای متنی و رمز، تبدیل واحد، IP، ‏QR، ‏JWT، جدول، زمان و… + **کاتالوگ واحد** (`TOOL_CATALOG` شامل ۳۵ ابزار): پرامپت سیستم، متن `/help`، منوها و دستور `/skills` همگی از روی کاتالوگ تولید می‌شوند و تست drift نگهبان کامل‌بودنشان است.
- **موتور انتخاب مهارت** — هر preset متادیتای غنی دارد (alias فارسی/انگلیسی، keywordهای تریگر، مثال و ابزارهای مرتبط) و از روی همان یک manifest ماشین‌خوان (`buildSkillManifest`) ساخته می‌شود. اولویت مسیر‌یابی هر پیام: پیشوند تک‌پیامی ‏`/code …` > مهارت ثابت کاربر > تشخیص خودکار نیت (وقتی حالت روی عمومی/خودکار است) > پیش‌فرض عمومی. انتخاب با دکمه یا `/skill <نام>`/`/skill auto` در memory store ماندگار می‌شود (روی KV اگر bind باشد). هر turn فقط prompt متمرکز همان مهارت (~۱k کاراکتر به‌جای کاتالوگ کامل ۳٫۸k) به مدل می‌رسد؛ کاتالوگ کامل با `/help` در دسترس می‌ماند.
- **رابط تلگرام روانی‌تر:** منوی اصلی و `/start` از یک welcome مشترک می‌آیند (برگشت از زیرمنوها نسخهٔ کوتاه فقط-وضعیت می‌گیرد)، دکمهٔ «خودکار» راه برگشت به مسیریابی خودکار پردازش است، هر tap روی مهارت/حالت فقط یک پیام (تأیید + کیبورد به‌روزشده) با toast فوری تولید می‌کند، راهنمای تصویر/صدا از جعبه‌ابزار در دسترس است و `/status` برای providerهای سالم هرکدام یک خط می‌گیرد.

## معماری

```
Telegram ──webhook──▶ worker/index.js ──▶ skills.js      (ابزارهای قطعی محلی)
                        ├──▶ sylvie/memory.js   بازیابی/ثبت حافظه بلندمدت (KV یا Map)
                        ├──▶ sylvie/router.js   فراخوانی providerها (streaming) با fallback زنجیره‌ای
                        ├──▶ sylvie/fastpath.js نرمال‌سازی/واژه/کسینوس فارسی
                        └──▶ sylvie/godmode.js  راهنمای builtin در system prompt
```

### دستورات مهم تلگرام
`/start` شروع و منوی اصلی · `/clear` پاک‌کردن گفتگوی جاری · `/tts` خواندن متن · `/draw` تصویر · `/search` وب · `/summarize` خلاصه · `/json` فرمت JSON · `/sentiment` تحلیل لحن · `/review` بررسی کد · `/sql` بهینه‌سازی SQL · `/regex` توضیح ریجکس · `/commit` پیام کامیت · `/cron` تحلیل cron · `/base64` انکود/دیکود · `/time` تبدیل زمان · `/export` خروجی چت · `/remember <متن>` ذخیره در حافظه بلندمدت · `/memory` مشاهده حافظه · `/forget` پاک‌کردن حافظه · `/fetch <url>` دریافت صفحه (با گارد SSRF) · `/status` داشبورد وضعیت providerها · `/skill` نمایش/انتخاب مهارت فعال (`/skill auto` یعنی تشخیص خودکار) · `/jwt` کالبدشکافی JWT · `/quote` سخن روز · `/skills` فهرست مهارت‌ها و ابزارها · `/help` راهنمای کامل دستورات · و محاسبات ریاضی به‌صورت خودکار.

## استقرار روی Cloudflare Worker

استقرار خودکار با GitHub Actions (`.github/workflows/deploy.yml`) روی push به `main`: ابتدا تست‌ها اجرا می‌شوند، سپس با wrangler استقرار و ثبت webhook تلگرام انجام می‌شود.

برای استقرار دستی:

```bash
cd worker
npm i -g wrangler@4        # یا: npm install (Wrangler 4 در package.json تعریف شده است)
wrangler secret put TELEGRAM_BOT_TOKEN
wrangler deploy
```

### Secretها و متغیرها (همه اختیاری به‌جز توکن تلگرام)

| نام | کاربرد |
|---|---|
| `TELEGRAM_BOT_TOKEN` | توکن بات (الزامی) |
| `TELEGRAM_WEBHOOK_SECRET` | (اختیاری) احراز هویت وب‌هوک تلگرام — اگر ست شود فقط درخواست‌های دارای هدر معتبر `X-Telegram-Bot-Api-Secret-Token` پذیرفته می‌شوند |
| `SYLVIE_ALLOWED_CHAT_IDS` | (اختیاری، توصیه‌شده برای بات شخصی) فهرست جداشده با کاما/فاصله از chat idهای مجاز؛ اگر ست شود فقط همان چت‌ها پاسخ می‌گیرند |
| `GROQ_API_KEY` | provider سریع ‏Groq |
| `GEMINI_API_KEY` | ‏Gemini (هوشمند + بینایی) |
| `CROWLLM_API_KEY` | ‏CrowLLM |
| `KITANI_API_KEY` | ‏Kitani |
| `INFERCOM_API_KEY` | ‏Infercom |
| `OPENAI_API_KEY` + `OPENAI_BASE_URL` + `OPENAI_MODEL` | هر endpoint سازگار با OpenAI (OpenAI، DeepSeek، OpenRouter…) |
| `SYLVIE_GODMODE` | ‏`1`/`0` — فعال/غیرفعال بودن راهنمای godmode (پیش‌فرض فعال) |

**چک‌های سلامت:** `GET /health/live` همیشه ۲۰۰ با `{"status":"pass"}` برمی‌گرداند؛ `GET /health` وضعیت پابلیک‌سیف (تعداد ابزارها/اسکیل‌ها/پروایدرها و مدارهای باز) را برمی‌گرداند. در زمان deploy، منوی بومی دستورات تلگرام (`setMyCommands`) به‌صورت خودکار از کاتالوگ ابزارها ثبت می‌شود.

### تاب‌آوری (Resilience) خودکار

- **Circuit breaker پرووایدر:** بعد از ۳ خطای پیاپی، پرووایدر مدتی از چرخهٔ routing کنار گذاشته می‌شود (cooldown با هر بار بازشدن دوبرابر، تا سقف ۴ دقیقه) و با اولین پاسخ موفق برمی‌گردد؛ وضعیتش در `/status` با آیکون 🔴 مشخص است.
- **طبقه‌بندی خطای پروایدر:** خطاهای گذرا (408/429/5xx/timeout/پاسخ خالی) مدار را باز می‌کنند؛ خطاهای دائمی 4xx مثل بدنهٔ نامعتبر یا مدل اشتباه فقط همان درخواست را failover می‌کنند و مدار را بی‌دلیل باز نمی‌کنند.
- **ضدتکرار و سقف بدنهٔ Webhook:** بدنهٔ ورودی حداکثر ۱ MiB خوانده می‌شود و `update_id`های تکراری (بازارسال تلگرام) پس از احراز secret کنار گذاشته و با 200 تأیید می‌شوند تا اثر جانبی دوبار اجرا نشود؛ در ثبت webhook نیز `allowed_updates` فقط روی پیام/ویرایش/کال‌بک/اینلاین تنظیم می‌شود.
- **محدودیت نرخ AI:** مسیرهای مصرف‌کنندهٔ مدل به ۶۰ درخواست در دقیقه برای هر چت محدودند (sliding window داخل isolate؛ بین چند isolate سقف مؤثر چندبرابر می‌شود — این یک فیوز هزینه است نه سهمیهٔ دقیق سراسری).
- **تلاش مجدد روی 429 تلگرام:** ارسال و ویرایش پیام هنگام flood control، با رعایت `retry_after` یک بار تکرار می‌شود.
- **لاگ ساخت‌یافته:** رویدادهای مهم (رد وب‌هوک، خطای pipeline، باز شدن مدار پرووایدر) به‌صورت JSON تک‌خطی در Workers Logs ثبت می‌شوند — بخش `[observability]` در `wrangler.toml` فعال است.
- `TELEGRAM_WEBHOOK_SECRET` را به‌صورت **secret تکی** در GitHub ست کنید (نه فقط داخل MASTER ENV) تا همان مقدار هم secret ورکر شود و هم `secret_token` وب‌هوک؛ تا وقتی ست نشده، رفتار قبلی (بدون احراز وب‌هوک) برقرار است.

### روش سریع: فقط یک Secret واحد بسازید

در GitHub به مسیر **Settings → Secrets and variables → Actions → New repository secret** بروید، نامش را `SYLVIE_MASTER_ENV` بگذارید و **کل متن فایل MASTER ENV** خود را دقیقاً در مقدارش paste کنید. هنگام deploy، فقط کلیدهای مجاز (همان‌هایی که Worker می‌خواند) از داخل متن استخراج و به Worker منتقل می‌شوند — نام کلیدها در لاگ دیده می‌شوند ولی مقدارها هرگز چاپ نمی‌شوند. نیازی به ساخت تک‌تک secretها نیست؛ secretهای تکی (اگر ست شوند) روی همین مقادیر اولویت دارند.

بدون هیچ کلیدی هم بات کار می‌کند: providerهای بدون کلید (OVH، ‏LLM7، ‏Pollinations و Kilo) به‌عنوان backup و مهارت‌های محلی `skills.js` در دسترس‌اند.

### حافظه ماندگار (اختیاری)
برای حفظ حافظه بلندمدت بین deployها و cold startها:

```bash
wrangler kv namespace create SYLVIE_KV
```

سپس namespace id را در `worker/wrangler.toml` (بخش کامنت‌شده `[[kv_namespaces]]`) وارد کنید. بدون KV، حافظه در heap isolate می‌ماند و با cold start ریست می‌شود.

## توسعه و تست محلی

```bash
node test/test_pipeline.mjs      # تست مهارت‌های بات
node test/test_sylvie_core.mjs   # تست هسته ادغام‌شده (fastpath/memory/router/netguard/godmode)
node test/test_handler_smoke.mjs # تست دود هندلر تلگرام با fetchهای mock
npm --prefix worker test         # اجرای هر سه سوئیت با یک دستور
cd worker && wrangler dev        # اجرای محلی Worker
```

## امنیت

- کلیدهای API **فقط** از env/secrets خوانده می‌شوند؛ هیچ credentialای در سورس نیست.
- ⚠️ **توجه:** نسخه‌های قبلی این ریپو شامل چند کلید hard-code شده بود که در تاریخچه git باقی مانده‌اند. آن کلیدها را در پنل providerها **باطل/چرخش (rotate)** کنید.
- ابزار `/fetch` با `netguard.js` از SSRF جلوگیری می‌کند (فقط http/https عمومی؛ IPهای خصوصی/loopback/link-local/CGNAT و فرم mapped آن‌ها مسدودند و هر ریدایرکت دوباره بررسی می‌شود).
- راهنمای godmode صرفاً سبک/قاب‌بندی پاسخ است و هیچ سطح دسترسی یا ابزاری اعطا نمی‌کند.

## محدودیت‌های صادقانه رانتایم Worker

Cloudflare Worker ‏sandbox پایتون ندارد: subprocess (مثل bubblewrap و ffmpeg)، فایل‌سیستم و SQLite در دسترس نیستند. معادل‌های edge آن‌ها: ابزارها با `fetch`، حافظه با KV/Map، و محاسبات با Web APIها پیاده شده‌اند. پیاده‌سازی کامل پایتون Sylvie در تاریخچه git حفظ شده است (commit ‏`f755d59`) و هر زمان قابل بازیابی است.

## ساختار پروژه

```
worker/                  اپلیکیشن واحد Cloudflare Worker
  index.js               هندلر تلگرام و پایپ‌لاین یکپارچه AI
  skills.js              مهارت‌های قطعی بات
  sylvie/                هسته Sylvie (fastpath, memory, router, netguard, godmode)
  wrangler.toml
  package.json
test/                    تست‌های Node (بات + هسته)
.github/workflows/       test.yml (CI) و deploy.yml (استقرار + تست‌گیـت)
```
