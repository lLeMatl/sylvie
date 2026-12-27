# استقرار ZeroClaw روی VPS ایران با رله‌ی کلودفلر برای تلگرام

این پوشه ZeroClaw را روی VPS شما بالا می‌آورد و کانال تلگرامش را از طریق یک
Cloudflare Worker به تلگرام وصل می‌کند، چون هاست ایران به `api.telegram.org`
دسترسی ندارد.

```
        Telegram  (api.telegram.org)
             ▲
             │  خروجی از لبه‌ی کلودفلر
   ┌─────────┴──────────┐
   │ Cloudflare Worker  │  zeroclaw-tg-proxy  (این پوشه، proxy/)
   │ - فقط توکن ربات خودتان را می‌پذیرد
   │ - long-poll را به ۲۰ ثانیه محدود می‌کند
   └─────────▲──────────┘
             │  HTTPS به یک دامنه‌ی فیلترنشده
   ┌─────────┴──────────┐
   │ VPS ایران          │  docker compose، تصویر رسمی ZeroClaw
   │  zeroclaw daemon   │  کانفیگ در /opt/zeroclaw/data/.zeroclaw/config.toml
   └────────────────────┘
```

## چرا این شکل؟

- ZeroClaw یک باینری Rust برای ماشین همیشه‌روشن است (فایل‌سیستم، shell، سرویس).
  روی Cloudflare Workers اجرا نمی‌شود؛ پس خودش روی VPS می‌نشیند.
- ZeroClaw برای Bot API یک فیلد `api_base_url` دارد
  (`[channels.telegram.home]`). با ست‌کردن آن به آدرس Worker، همه‌ی فراخوانی‌ها
  از مسیر زیر می‌روند و به تلگرام نمی‌رسند مگر از لبه‌ی کلودفلر:
  - `POST {api_base}/bot<token>/<method>`
  - `GET {api_base}/file/bot<token>/<path>` (دانلود عکس/ویس)
- Worker توکن ربات را با secret خودش مقایسه می‌کند؛ بدون آن، هر کسی با هر توکنی
  می‌توانست از Worker شما به‌عنوان رله استفاده کند.

## سورس کد کجاست؟

کل سورس ZeroClaw `v0.9.1` (کامیت `3dfe4a29`) در [`source/zeroclaw/`](../../source/README.fa.md)
داخل همین مخزن است، با آرشیو رسمی و اثر انگشت SHA-256 و فهرست اثر انگشت همه‌ی
فایل‌ها؛ `./source/verify.sh` هر زمان نشان می‌دهد چه چیزی نسبت به بالادست عوض شده.
استقرار فعلی از ایمیج رسمی همان نسخه استفاده می‌کند. برای اجرای تغییرات خودمان،
workflow **Build ZeroClaw image** ایمیج را از همین سورس می‌سازد و در GHCR می‌گذارد
و workflow استقرار با دو ورودی `image_repo` / `image_tag` همان را بالا می‌آورد
(بخش «اجرای تغییرات خودمان» پایین‌تر).

## هرمس (Hermes) کجاست؟

کل کدی که از حساب کلادفلر مربوط به هرمس است در [`cloudflare/hermes/`](../../cloudflare/hermes/README.fa.md)
دانلود و مستند شده است. خلاصه‌ی مهم: **وورکری به اسم hermes وجود ندارد**؛ هرمس یک
*موتور ACP* داخل وورکر `sylvie` است و پکیج پایتونی‌اش در کلادفلر نیست (اپ آن را از
`agents/hermes-agent` در سورس خودش می‌خواند؛ بالادست MIT: NousResearch/hermes-agent).

- هر بخش هرمس با آفست بایت و شماره‌ی خط ارجاع داده شده: [`HERMES.md`](../../cloudflare/hermes/HERMES.md)
- ایندکس ماشین‌خوان: `cloudflare/hermes/extracted/references.json` (۱۰۲ ورودی)
- قرارداد اجرا (PYTHONPATH، `HERMES_HOME`، `config.yaml`، مهارت‌ها): `extracted/snippets/acpLaunch-hermes.js`
- صحت آرشیو در CI چک می‌شود: `./cloudflare/hermes/verify.sh`

سه سطح اتصال (تدریجی): فقط مرجع (فعلی) ← نصب مهارت‌های هرمس در `shared/skills/` ایجنت
← اجرای هرمس به‌صورت سرویس پایتونی کنار `zeroclaw` با ACP.

## پیش‌نیازها

### ۱. سکرت‌های ریپو

در `Settings → Secrets and variables → Actions` (همان‌هایی که در تصویر بود، به‌علاوه‌ی توکن ربات):

| نام | لازم؟ | کاربرد |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | ✅ | دیپلوی Worker (مجوز *Workers Scripts: Edit*) |
| `CLOUDFLARE_ACCOUNT_ID` | ✅ | شناسه‌ی اکانت کلودفلر |
| `TELEGRAM_BOT_TOKEN` | ✅ برای تلگرام | توکن ربات از [@BotFather](https://t.me/BotFather) |
| `VPS_HOST` | ✅ | IP یا دامنه‌ی سرور |
| `VPS_USER` | ✅ | کاربر SSH (root یا کاربری با `sudo` بدون رمز) |
| `VPS_SSH_KEY` | ✅ | کلید خصوصی SSH |
| `VPS_KNOWN_HOSTS` | ✅ | خروجی `ssh-keyscan -H <host>` |
| `AI_API_KEY` | ✅ برای پاسخ‌دادن | کلید endpoint سازگار با OpenAI (`https://ahura.site/v1`، مدل `puta`)؛ بدون آن ایجنت مدلی ندارد |
| `AI_BASE_URL` | اختیاری | پیش‌فرض `https://ahura.site/v1` |
| `AI_MODEL` | اختیاری | پیش‌فرض `puta` |
| `AI_AUTH_SCHEME` | اختیاری | ZeroClaw با `bearer` کار می‌کند؛ مقدار دیگر نیاز به `extra_headers` دارد |

سکرت‌ها فقط داخل رانر GitHub تزریق می‌شوند؛ نه من و نه هیچ‌کس دیگری مقدارشان را
نمی‌بیند — GitHub از اساس مقادیر را برنمی‌گرداند.

### ۲. سمت سرور

- `docker` + افزونه‌ی `docker compose`
- دسترسی `root` یا `sudo -n` برای نوشتن در `/opt/zeroclaw`
- پورت خروجی HTTPS باز (Worker و در صورت نیاز API مدل)

## اجرا

دو راه:

- **دکمه‌ی دیپلوی داخل ریپو:** هر پوشی که فایل `deploy/zeroclaw-telegram/.deploy-trigger`
  را تغییر بدهد، workflow را روی همان شاخه اجرا می‌کند. یک خط در آن فایل را عوض کنید
  و پوش کنید.
- **دستی:** `Actions → Deploy ZeroClaw → Run workflow` (پس از اینکه این workflow روی
  شاخه‌ی پیش‌فرض قرار گرفت).

| ورودی | پیش‌فرض | توضیح |
| --- | --- | --- |
| `deploy_proxy` | ✅ | ساخت/به‌روزرسانی Worker |
| `deploy_agent` | ✅ | استقرار ZeroClaw روی VPS |
| `telegram_enabled` | ❌ | با تیک‌خوردن، کانال تلگرام فعال می‌شود (نیازمند توکن) |
| `custom_domain` | خالی | دامنه‌ی اختصاصی روی Worker (بخش فیلترینگ را ببینید) |
| `proxy_url` | خالی | بازنویسی آدرس رله برای همین اجرا |
| `image_repo` | خالی | مخزن ایمیج؛ خالی = `ghcr.io/zeroclaw-labs/zeroclaw` |
| `image_tag` | خالی | تگ ایمیج؛ خالی = `v0.9.1` |

خروجی مفید در پایین صفحه‌ی اجرا (Summary) می‌آید: آدرس Worker، وضعیت کانال تلگرام،
و دستورهای بعدی.

## اجرای تغییرات خودمان (بیلد از `source/zeroclaw`)

```text
1) Actions → Build ZeroClaw image → Run workflow
     features: خالی (= همان مجموعه‌ی بالادست) یا مثلاً
               --no-default-features --features agent-runtime,gateway,channel-telegram
     tag:      source        (تگ ثابتی که همیشه به آخرین بیلد اشاره می‌کند)

2) Actions → Deploy ZeroClaw → Run workflow
     image_repo: ghcr.io/<owner>/sylvie-zeroclaw
     image_tag:  sha-<commit>   (یا source)
```

- workflow بیلد تصویر را در `ghcr.io/<owner>/sylvie-zeroclaw:sha-<commit>` پابلیش
  می‌کند و در Summary همان دو خط ورودی استقرار را چاپ می‌کند؛ کافی است کپی کنی.
- اگر پکیج GHCR خصوصی بماند، workflow استقرار توکن کوتاه‌عمر همان ران را روی سرور
  می‌گذارد، `docker login` می‌کند، pull می‌کند و بلافاصله logout می‌کند
  (فایل توکن هم با `~/zeroclaw-upload` پاک می‌شود).
- ورودی‌ها را خالی بگذار تا به ایمیج رسمی برگردیم (مثلاً برای مقایسه یا rollback).
- بیلد Rust سنگین است: اولین بیلد ممکن است ۳۰ تا ۹۰ دقیقه طول بکشد، بیلدهای بعدی با
  کش سریع‌ترند.

## وقتی استقرار شکست می‌خورد

آخرین job ورک‌فلوی استقرار (`Tell the operator a deploy failed`) فقط در صورت خرابی
اجرا می‌شود و یک پیام تلگرامی برای حساب اپراتور (همان `external_peers` در
`config.toml`) با لینک لاگ همان ران می‌فرستد. ران موفق پیامی نمی‌فرستد.

## بعد از استقرار: وصل‌کردن ربات

حساب اپراتور به‌صورت اعلانی در `config.toml` مجاز شده است:

```toml
[peer_groups.operator]
channel = "telegram.home"
agents = ["default"]
external_peers = ["8987218679"]
```

پس از نصب، همین حساب بدون هیچ دستور bind می‌تواند با ربات حرف بزند. اگر حساب
دیگری اضافه کردید، شناسه‌اش را به همان لیست اضافه کنید (هرگز `"*"` نگذارید).

راه قدیمی هم هنوز کار می‌کند: اگر هیچ حسابی مجاز نباشد، ربات یک پیام
«unauthorized» با **شناسه‌ی عددی شما** و دستور bind برمی‌گرداند.
2. روی سرور:

   ```bash
   ssh <VPS_USER>@<VPS_HOST>
   sudo docker exec -it zeroclaw zeroclaw channel bind-telegram <شناسه‌ی-عددی> --alias home
   ```

3. دوباره پیام بدهید؛ حالا جواب می‌گیرید.

راه جایگزین (بدون bind): بلوک `[peer_groups.operator]` انتهای
`config.toml` را از کامنت خارج کنید و شناسه‌ی خودتان را بگذارید. **این مقدار را
`"*"` نگذارید** — این ایجنت ابزار shell دارد و هر کسی که به ربات پیام بدهد به
سرور شما دسترسی اجرایی می‌گیرد.

## ثبت کلید مدل بدون دست‌زدن به تنظیمات گیت‌هاب

ربات نمی‌تواند کلید خودش را از تلگرام بگیرد: برای خواندن پیام به مدل نیاز دارد و
دستورهای کانال (`/bind`، `/model`، `/new`، `/stop`) هیچ‌کدام کلید provider را
نمی‌نویسند. به‌جایش Worker یک صفحه‌ی یک‌بارمصرف دارد:

1. اجرای workflow خطی به شکل `https://<worker>/intake?code=<code>` در annotationها
   چاپ می‌کند.
2. آن را روی موبایل باز کنید، کلید را بچسبانید و بفرستید؛ کلید در KV می‌نشیند و
   هیچ‌جا برگردانده نمی‌شود.
3. تریگر را دوباره بزنید: کلید از KV خوانده، در `.env` سرور نوشته و بعد رکورد KV
   پاک می‌شود.

اولویت: سکرت `AI_API_KEY` → صفحه‌ی intake → کلید موجود روی سرور. اجرایی که کلید
ندارد، کلید نصب‌شده روی هاست را پاک نمی‌کند.

## داشبورد

پورت ۴۲۶۱۷ فقط روی loopback سرور منتشر می‌شود:

```bash
ssh -L 42617:127.0.0.1:42617 <VPS_USER>@<VPS_HOST>
# سپس http://127.0.0.1:42617  (کد pairing در لاگ‌ها: docker logs zeroclaw)
```

## نکته‌ی فیلترینگ: `workers.dev` از ایران باز نمی‌شود

دامنه‌ی `*.workers.dev` معمولاً از ایران فیلتر است. اگر `curl` از VPS به Worker
جواب نداد، یک دامنه‌ی خودتان را که روی کلودفلر است به Worker وصل کنید:

1. دامنه در همان اکانت کلودفلر باشد.
2. workflow را با `custom_domain = tg.example.com` اجرا کنید (خط `routes` با
   `custom_domain = true` به `wrangler.toml` اضافه می‌شود و رکورد DNS خودکار ساخته می‌شود).
3. آدرس رله همان `https://tg.example.com` می‌شود و در `.env` سرور می‌نشیند.

تست سریع از سرور:

```bash
curl -fsS https://<آدرس-رله>/healthz
```

## عیب‌یابی

| نشانه | علت محتمل | کار |
| --- | --- | --- |
| کانتینر `restarting` | خطای کانفیگ یا خالی‌بودن توکن با `enabled=true` | `sudo docker logs --tail 80 zeroclaw` |
| لاگ: خطای شبکه در `getUpdates` | رله از هاست قابل دسترس نیست | `curl` به `/healthz`؛ در صورت فیلتر، `custom_domain` |
| ربات جواب نمی‌دهد ولی خطای شبکه نیست | کاربر مجاز نیست | مرحله‌ی bind |
| «no model» / خطای provider | `AI_API_KEY` خالی است | سکرت را بگذارید و تریگر را bump کنید؛ خروجی اجرا `provider_models_http=200` می‌دهد |
| `provider_models_http=401/403` | کلید یا آدرس endpoint اشتباه است | `AI_API_KEY`/`AI_BASE_URL` را چک کنید |
| `provider_models_http` خالی/تایم‌اوت | endpoint از ایران فیلتر است | مسیر `/llm` همان Worker را با `PROVIDER_UPSTREAM` و `uri` در کانفیگ فعال کنید |
| `docker compose pull` در ایران کند/خطا | دسترسی به `ghcr.io` | آینه‌ی رجیستری روی سرور تنظیم کنید یا تصویر را جای دیگر بکشید و `docker load` کنید |
| `Permission denied (publickey,password)` | کلید `VPS_SSH_KEY` در `authorized_keys` سرور نیست | روی سرور `ssh-keygen -lf ~/.ssh/authorized_keys` و اثر انگشت گزارش‌شده در لاگ را پیدا کنید؛ یا با `ssh-copy-id` کلید را اضافه و سکرت را به‌روز کنید |
| `needs root or passwordless sudo` | کاربر SSH نه root است نه sudo بدون رمز | یا `sudo` بدون رمز بدهید، یا کاربر را در گروه `docker` بگذارید؛ در غیر این صورت نصب در `~/zeroclaw` انجام می‌شود که همچنان به گروه docker نیاز دارد |
| `VPS_KNOWN_HOSTS has no usable entry` | سکرت کلید میزبان آن سرور را ندارد | خط گزارش‌شده در هشدار (`ssh-keyscan -p <port> <host>`) را در سکرت `VPS_KNOWN_HOSTS` بگذارید |
| ربات به تلگرام وصل نمی‌شود و لاگ `api_base_url` سالم است | `TELEGRAM_BOT_TOKEN` خالی است یا Worker قفل است | `curl <proxy>/healthz` باید `bot_api_configured: true` بدهد |

## امنیت (کوتاه ولی مهم)

- تصویر با تگ پین‌شده (`v0.9.1`) نصب می‌شود، نه `latest`.
- سطح اختیار ایجنت `supervised` است: عملیات پرخطر مسدود و متوسط نیازمند تأیید است.
  `full` را فقط روی جعبه‌ای بگذارید که حاضرید به یک غریبه shell بدهید.
- پورت داشبورد روی loopback است؛ برای دسترسی از بیرون از تونل SSH استفاده کنید.
- `.env` روی سرور با مود `600` و مالک root نوشته می‌شود؛ در گیت نیست.
- کلید VPS در رانر فقط در حافظه‌ی موقت همان اجرا نوشته می‌شود.

## نصب دستی (بدون GitHub Actions)

```bash
sudo mkdir -p /opt/zeroclaw/data/.zeroclaw
cd /opt/zeroclaw
sudo cp docker-compose.yml config.toml.example data/.zeroclaw/config.toml   # نام فایل را اصلاح کنید
sudo cp .env.example .env && sudo nano .env                                 # مقادیر را پر کنید
sudo chown -R 65534:65534 data
sudo docker compose pull && sudo docker compose up -d
```

فایل‌های این پوشه:

- `docker-compose.yml` — سرویس ZeroClaw (تصویر پین‌شده، پورت loopback، healthcheck)
- `config.toml` — کانفیگ v4 مینیمال: provider، agent، پروفایل‌ها، کانال تلگرام
- `.env.example` — قالب متغیرهای محیطی (توکن ربات، آدرس رله، کلید مدل)
- `proxy/` — Worker کلودفلر (`src/worker.js` + `wrangler.toml`)
