# هرمس: کل کدی که در کلادفلر بود، و هر بخشش کجاست

## خلاصه‌ی مهم

در حساب کلادفلر **هیچ وورکری به اسم `hermes` وجود ندارد**. پنج وورکر داری
(`sylvie`، `sylvie-private`، `doomplay`، `aroman`، `zeroclaw-tg-proxy`) و هرمس
یکی از آن‌ها نیست: هرمس یک **موتور (engine) داخل وورکر `sylvie`** است — یک ایجنت
پایتونی که اپ Sylvie با پروتکل ACP اجرا می‌کند.

باندل وورکر شاملِ *ثبت موتور، قرارداد اجرا، مهارت‌ها و پرامپت‌ها*ی هرمس است، ولی
**خودِ پکیج پایتونی هرمس داخل کلادفلر نیست**؛ اپ آن را از مسیر
`agents/hermes-agent` در سورس خودش می‌خواند (بالادست:
[NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent)، لایسنس MIT
طبق خودِ متادیتای موتور).

پس «تمام هرمسی که داخل کلادفلر هست» دقیقاً همین پوشه است. مرجع هر ادعا، آفست بایتی
در باندل است و در `extracted/references.json` (۱۰۲ ورودی با متن اطراف) قابل بررسی است.

## هر بخش هرمس با ارجاع دقیق

فایل منبع: `workers/sylvie/code/worker.js` — ۲۷٬۳۸۵٬۵۷۴ بایت.

| بخش | خط | آفست بایت | مقدار |
| --- | --- | --- | --- |
| ثبت موتور | 4566 | 9,355,384 | `hermes:{id:"hermes",name:"Hermes Agent",…protocol:"acp",approvals:"risky",license:"MIT",source:"agents/hermes-agent",envBin:"SYLVIE_HERMES_PYTHON"}` |
| مسیر پکیج | 4566 | 9,355,581 | `agents/hermes-agent` |
| باینری پایتون | 4566 | 9,355,617 | `SYLVIE_HERMES_PYTHON` |
| قرارداد اجرا | — | 9,351,561 | `extracted/snippets/acpLaunch-hermes.js` |
| نقشه‌ی مهارت‌ها | ≈ | 7,870,100 | `obliteratus → mlops/obliteratus` و `godmode → security/godmode` |
| مهارت‌های فعال | 4014 | 7,870,173 | `activeHermesSkills()`: ردیف‌های جدول `skills` در D1 با `status="active"` |
| `HERMES_HOME` | 3961 | 7,858,886 | خانه‌ی هر موتور، قابل بازنویسی با `SYLVIE_HERMES_HOME` |
| `config.yaml` | 3940 | 7,858,431 | لانچر آن را در `$HERMES_HOME/config.yaml` می‌نویسد |
| پرامپت موقت | 3954 | 7,858,709 | `HERMES_EPHEMERAL_SYSTEM_PROMPT` |
| شناسه‌ی مدل | 3924 | 7,857,022 | `hermes-4-405b` |

## قرارداد اجرای هرمس (از خود باندل)

وقتی `acpLaunch` با `id === "hermes"` صدا زده می‌شود:

1. `PYTHONPATH = <repoRoot>/agents/hermes-agent`
2. `PYTHONDONTWRITEBYTECODE=1`
3. `HERMES_HOME` = `SYLVIE_HERMES_HOME` یا خانه‌ی مخصوص همان موتور
4. اگر نوع مدل `anthropic` باشد، `ANTHROPIC_API_KEY` از کلید مدل ست می‌شود
5. هر مهارت فعال از `optional-skills/<name>` به `$HERMES_HOME/optional-skills/` کپی می‌شود
6. `$HERMES_HOME/config.yaml` با مدل انتخابی نوشته می‌شود (مدل در YAML، نه env)

بدون مدل، لانچر خطای `Hermes needs a model` می‌دهد. کل رابط بین وورکر و هرمس
همین است: پکیج پایتون روی یک مسیر، یک خانه، یک config.yaml، چند متغیر محیطی و ACP.

## چیزهایی که اینجا نیست (و چرا)

- **پکیج پایتونی هرمس** — در کلادفلر نیست؛ اپ آن را از سورس خودش می‌خواند.
- **مقادیر سکرت‌ها** — کلادفلر فقط نام binding را برمی‌گرداند، نه مقدار.
- **داده‌های D1** — فقط *اسکیمای* D1 داخل باندل است (`drizzle/0000_init.sql`).
- **سورس اصلی** — باندل sourcemap ندارد؛ همان چیزی است که اجرا می‌شود.

نتیجه‌ی اسکن اعتبارنامه‌ها در `SECRETS-SCAN.md` است: هیچ کلید زنده‌ای نیست؛ چهار
تطبیق موجود، نمونه‌های تستِ خودِ سیستم leak-detector اپ است
(`sk-ant-api03-ZZZZ…`, `ghp_abcdefghij…`).

## بررسی و بازتولید

```bash
# ۱) دانلود مجدد (توکن کلادفلر در سکرت‌های ریپو است)
#    Actions → "Fetch the Hermes worker from Cloudflare" یا تغییر .fetch-trigger
# ۲) ساخت ایندکس از باندل
python3 cloudflare/hermes/tools/extract-hermes.py
# ۳) اثبات اینکه چیزی عوض نشده
./cloudflare/hermes/verify.sh
```

## اتصال به پروژه

هرمس یک موتور ACP است که مفسر پایتون، یک خانه و یک مدل می‌خواهد. سه سطح اتصال:

1. **فقط مرجع (وضعیت فعلی)** — همه‌چیز اینجاست، مستند و تأییدشده؛ چیزی اجرا نمی‌شود.
2. **اول مهارت‌ها** — دو مهارت `obliteratus` و `godmode` مهارت‌باندل‌های معمولی‌اند و
   می‌شوند در `shared/skills/` ایجنت ZeroClaw نصب شوند تا ربات تلگرام بتواند
   صداشان بزند؛ بدون نیاز به اجرای خودِ هرمس.
3. **هرمس به‌صورت سرویس کنارِ ZeroClaw** — یک سرویس پایتونی کوچک در
   `docker-compose.yml` با پکیج بالادست روی یک کامیت پین‌شده، `HERMES_HOME` روی
   همان والیوم، و اجرا با ACP. تنها حالتی که واقعاً هرمس را اجرا می‌کند و کلید مدل
   جداگانه می‌خواهد.
