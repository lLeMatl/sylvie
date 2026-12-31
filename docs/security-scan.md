# ممیزی امنیتی با ابزار (Cycle 118)

این سند نتیجهٔ اسکن کامل کد با ابزارهای استاندارد است، نه بررسی دستی. هر یافته triage شده است.
دستورها قابل تکرار هستند.

## ابزارها و دستورها

```bash
# Python agent (+ تست‌ها): bandit
python3 -m venv /tmp/sec-venv && /tmp/sec-venv/bin/pip install bandit
/tmp/sec-venv/bin/bandit -q -r agent/ -f json -o /tmp/bandit.json

# Worker JavaScript: eslint + eslint-plugin-security (قانون recommended)
npm i -s eslint@8 eslint-plugin-security@1   # در یک پوشهٔ جدا
npx eslint --no-eslintrc -c .eslintrc.json -f json worker/index.js worker/*.js worker/sylvie/*.js worker/sylvie/cognitive/*.js

# جمع‌بندی وابستگی‌ها
cd worker && npm audit --audit-level=high
```

## نتایج Python agent (bandit، ۱۰٬۰۲۶ خط)

| شدت | قانون | تعداد | triage |
|---|---|---|---|
| HIGH | B602 `shell=True` | ۲ | `/term` مالک (با allowlist اختیاری) و hook خروجی اپراتور. ویژگی مستند است؛ حذف آن ویژگی را می‌شکند. **پذیرفته‌شده با مستند** |
| HIGH | B324 SHA1 | ۱ | در تست: کلید `Sec-WebSocket-Accept` طبق RFC 6455 با SHA1 است. **مثبت کاذب** |
| MEDIUM | B314 `ET.fromstring` | ۱ | تجزیهٔ فید RSS از URL کاربر. **اصلاح شد**: هر اعلان DOCTYPE/ENTITY پیش از تجزیه رد می‌شود؛ تست اضافه شد |
| MEDIUM | B310 `urlopen` | ۲ | یکی به `127.0.0.1` ثابت؛ دیگری در voice فقط با `https://` (بررسی‌شده در کد). **پذیرفته** |
| MEDIUM | B108 /tmp | ۳ | مسیرهای ثابت و fixture تست. **پذیرفته** |
| LOW | B110 try/except pass | ۸۳ | عمداً برای مسیرهای best-effort؛ بررسی نشد خط‌به‌خط. **کم‌خطر، باز** |
| LOW | B603/B606/B607 subprocess | ۱۸ | فرمان‌های ثابت یا allowlist‌شده |

نکتهٔ بررسی‌شده: `feedwatch` URL را از کاربر می‌گیرد؛ `_feed_url_problem` loopback، غیر-http و IP خصوصی را رد می‌کند (تست موجود).

## نتایج Worker JavaScript (eslint-plugin-security، ۳۲ فایل، ۶۴۳ یافته)

| قانون | تعداد | triage |
|---|---|---|
| `detect-bidi-characters` | ۱۱۸ | بیشترش LRM/RLM (U+200E/200F) در متن فارسی است، طبیعی و بی‌خطر. **بررسی سخت‌گیرانه**: فقط ۳ نویسهٔ کنترل جهت (U+202A، U+202E، U+061C) در `access.js` خط ۱۱۴ پیدا شد و آن‌ها **داخل یک regex پاک‌کننده** هستند (نه پنهان‌کاری). **بدون مشکل** |
| `detect-object-injection` | ۴۳۶ | غالباً `obj[key]` با کلیدهای داخلی. الگوی pollution بررسی شد: `Object.assign`/`[k]=` روی JSON کاربر یافت نشد؛ دو مورد (`netguard.js`، `id_exposure.js`) روی هدرهای داخلی کد هستند. **کم‌خطر، بازبینی جزئی** |
| `detect-unsafe-regex` | ۸۱ | heuristic (star height). ۱۰ regex که روی متن کاربر اجرا می‌شوند با ورودی خصمانهٔ ۵٬۰۰۰ نویسه زمان‌بندی شدند: بیشینه **۰٫۲۸ ms**؛ ReDoS عملی یافت نشد |
| `detect-non-literal-regexp` | ۴ | همهٔ ورودی‌ها با `escapeRegExp` یا از نام‌های ثابت؛ `attrName` همیشه literal است (فراخوانی‌ها بررسی شد) |
| `detect-possible-timing-attacks` | ۴ | `auth === "disabled"`: مقایسهٔ یک enum وضعیت، نه راز. **مثبت کاذب** |

## وابستگی‌ها

- `npm audit --audit-level=high` (worker): ۰ آسیب‌پذیری.
- agent: stdlib-only؛ وابستگی‌های اختیاری در `agent/README.md` مستند هستند.

## آنچه این ممیزی **پوشش نمی‌دهد**

- بررسی خط‌به‌خط دستی `worker/index.js` (حدود ۹٬۹۰۰ خط) انجام نشده؛ ابزار الگوها را پوشش می‌دهد نه منطق کسب‌وکار.
- ابزارهای DAST (تست نفوذی روی سرویس زنده) اجرا نشده‌اند؛ سرویس زنده در دسترس نیست.
- یافته‌های LOW با `try/except pass` بررسی نشدند.

## بازبینی دستی callback ها (Cycle 119)

- دکمه‌های حذف و ریست مخرب (`know_forget_yes`، `mem_forget_yes`، `userdata_reset_yes`، `selfrules_clear_yes`) مالک را **داخل خود handler** هم بررسی می‌کنند، نه فقط در دروازهٔ نقش. **بدون مشکل.**
- دکمه‌های بازخورد `cog_fb_*` حالا به حسابی که برایش ساخته شده قفل‌اند؛ فشار از حساب دیگر (مثلاً پیام فوروارد شده) رد می‌شود. **اصلاح شد** (Cycle 119).
- مقدار حساب (scope) در callback از فرستنده خوانده می‌شود، نه از داده‌های دکمه؛ بنابراین کاربر نمی‌تواند به حافظهٔ دیگری بنویسد.

## بازبینی مسیر VPS (Cycle 120)

- `/vpswrite`: دروازهٔ مالک، سقف ۱۲٬۰۰۰ نویسه، مسیر از طریق `resolve_in_workspace` در ایجنت. **بدون مشکل.**
- جاب‌های write و read ایجنت: symlink داخل workspace که به پوشه یا فایل بیرون اشاره کند **رد می‌شود** و هدف بیرونی تغییر نمی‌کند. تست منظم اضافه شد.
- تست userbot برای `wait_connected` مسابقه‌ای بود (یک connect loop زنده همان state را تغییر می‌داد). با یک manager جدا و بدون start قطعی شد؛ سه اجرای متوالی سبز.

- تست smoke هندلرها: drain کاربر-بات دیگر تا سقف ۲۵ ثانیه‌ای ساعت دیواری نمی‌چرخد (در ۵ از ۸ مورد اندازه‌گیری شده بود). علت دقیق خرابی گاه‌به‌گاه CI هنوز تأیید نشده است.

## دور دوم ممیزی (Cycle 121)

| یافته | وضعیت | شواهد |
|---|---|---|
| `know_forget_yes` / `mem_forget_yes`: باز کردن برای مهمان در گروه باز است، اما تأیید رد می‌شود | **تصمیم مالک لازم** | آزمایش: `/forget` و `/forgetknowledge` تأیید را باز می‌کنند؛ سیاست 13f تأیید را رد می‌کند. ناسازگار است و تغییر سیاست لازم دارد: (الف) حذف حافظهٔ خود توسط مهمان، یا (ب) باز کردن را هم فقط برای مالک کنیم |
| `selfrules_clear_yes` / `userdata_reset_yes` در گیت پیش‌بررسی | **افزوده شد** (هندلر از قبل گیت داشت) | `test/test_cognitive_e2e.mjs` (گروه با مالک حاضر) |
| مسیرهای `/agent/status`, `/agent/blob/`, `/agent/diag/reset`, `/telegram/userbot-events`, `/agent/poll`, `/agent/result` | **تأیید شد** | `test/test_agent_route_auth.mjs` |
| `/term` با allowlist: دور زدن با `;` / `&&` / `$()` | **رفع شد** (تست: ۷ مورد) | `agent/test_agent.py` |
| `/term` با allowlist خالی | **تصمیم مالک لازم** | اجرای مالک طبق مستندات؛ allowlist را ست کنید |
| `_parse_feed` B314 | **گارد DOCTYPE تست شد** | تست حذف‌گارد شکست می‌خورد؛ billion-laughs را expat 2.5 هم رد می‌کند |
| ReDoS `NOISE_YEAR_RE` (۳۲ کیلوبایت: ۵۸۰ میلی‌ثانیه) | **رفع شد** (سقف ۲۵۶ نویسه) | `test/test_id_exposure.mjs` |
| bidi خام در `access.js` | **به escape تبدیل شد** | رفتار یکسان؛ بدون بایت bidi خام |
| eslint-plugin-security: ۴ timing | false positive | مقایسه در `timingSafeEqualStr` |
| eslint-plugin-security: ۴ RegExp غیرثابت | امن | ورودی‌ها escape یا ثابت |
| eslint-plugin-security: `detect-object-injection` (۳۲۳) | **triage نشده به‌تفکیک** | الگوی عمومی؛ گزارش کامل نیست |

**هنوز باز:** ممیزی کامل نیست. `detect-object-injection` به‌تفکیک بررسی نشد؛ مسیرهای `/learn` و ورودی‌های سمت کاربر در گروه‌ها بازبینی سطحی شدند.

### خلاصهٔ چرخهٔ ۱۲۱ (نقش‌آفرینی و ممیزی)
- `/vpsstatus` برای مهمان: نسخهٔ ایجنت حذف شد (فقط زنده بودن). **اصلاح شد.**
- `/help` و جعبه‌ابزار مهمان: دستورهای مالک حذف شدند. **اصلاح شد.**
- `/forget` و `/forgetknowledge` برای مهمان: رد فوری (پیش از دکمهٔ مرده). **اصلاح شد.** سیاست خودحذفی مهمان هنوز **تصمیم مالک** است.
- بیداری حلقهٔ آپدیت یوزربات: تغییر وضعیت از کنترل ۱۲۰ ثانیه‌ای خارج شد. **اصلاح شد.**
- وابستگی زمانی تست smoke به همین گارد: **فرضیه**، تأیید نشده.

## دور سوم ممیزی (Cycle 122)

| یافته | وضعیت | شواهد |
|---|---|---|
| `$constructor` در پیام کاربر → تزریق `function Object()` در system prompt | رفع شد | تست `test_skill_catalog_proto` (روی کد قبلی شکست می‌خورد) |
| `constructor` در متن فارسی → TTS | رفع شد | تست `test_persian_proto` (روی کد قبلی شکست می‌خورد) |
| `guardtoggle_<proto>` callback | رفع شد (با catalog) | کاتالوگ null-prototype |
| ReDoS: regex تگ HTML با `[^>]*` (۳ جا) | رفع شد | ۱۶ KB: ۴۷ ms → ۱ ms؛ ۶۵ KB: ۱۷۹ ms → ۱ ms (`splitTelegramHtml`) |
| ReDoS: `NOISE_YEAR_RE` | کاهش‌یافته (cap 256) | ورودی ۴ KB و ۸ KB: زیر ۵۰ ms |
| ReDoS: `FA` whitespace regex | غیرقابل‌دسترس | فاصله‌های طولانی قبل از regex حذف می‌شوند |
| Object-injection (۳۲۳ هشدار ESLint) | بازبینی دستی؛ کلیدهای عددی (chatId/acct/idx) و کاتالوگ‌ها رفع شد | کلیدهای رشته‌ای کاربر: `persian.js`، کاتالوگ‌ها، term counts |
| B314 فید RSS/Atom | کاهش‌یافته | DOCTYPE/ENTITY قبل از parse رد می‌شود؛ حجم محدود است |

**باز:** پوشش ReDoS ورودی‌های بزرگ‌تر از ۶۴ KB بررسی نشده؛ اندازه‌گیری روی Cloudflare Workers انجام نشده.


## مرور دستی مرزهای اعتماد (Cycle 124)

این بخش مرور دستی کد است (نه ابزار خودکار) روی مرزهایی که ورودی بیرونی به آن‌ها می‌رسد.

| مرز | بررسی | نتیجه |
|---|---|---|
| وبهوک تلگرام (`index.js` ~۳۸۰۰) | مقایسهٔ توکن secret با `timingSafeEqualStr` (هش SHA-256 + مقایسهٔ ثابت‌زمان) | سالم. **اما** اگر `TELEGRAM_WEBHOOK_SECRET` ست نشده باشد، هر POST پذیرفته می‌شود؛ یعنی هر کسی که URL وبهوک را داشته باشد می‌تواند آپدیت جعلی با `from.id` مالک بفرستد. **اقدام مالک لازم است:** secret را در Worker و `setWebhook` ست کنید. `/vpsstatus` این هشدار را نشان می‌دهد. تغییر پیش‌فرض به fail-closed عمداً انجام نشد، چون می‌تواند بوت زندهٔ فعلی را قطع کند. |
| `/learn <url>` و fetchهای عمومی (`netguard.js`) | `redirect: "manual"`، اعتبارسنجی هر hop، حذف هدرهای حساس بین دامنه‌ها | سالم. |
| `assertPublicUrl` | آزمایش دستی: localhost، 127.0.0.1، 0.0.0.0، ۱۰.x، ۱۹۲.۱۶۸.x، ۱۰۰.۶۴.x، ۱۶۹.۲۵۴.۱۶۹.۲۵۴ (متادیتا)، `[::1]`، `[fd00::]`، `[::ffff:127.0.0.1]`، شکل‌های hex/decimal/octal IP، userinfo، `file:` | همه بسته شدند؛ `https://example.com` باز است. تست‌های موجود در `test_security_hardening` و `test_sylvie_core` همین را پوشش می‌دهند. |
| **محدودیت:** hostname عمومی که به IP خصوصی resolve شود | Workers به DNS دسترسی مستقیم برای بررسی IP ندارد | **باقی‌مانده.** شبکهٔ Cloudflare به شبکهٔ داخلی VPS یا LAN مسیر ندارد، پس اثر عملی محدود است، اما اثبات نشده. |
| `subprocess` در agent | `_egress_run_hook` با `shell=True` از `SYLVIE_EGRESS_ROTATE_CMD` (متغیر محیطی اپراتور)؛ `run_term` با `shell=True` پشت allowlist و مالک | ورودی کاربر مستقیم به shell نمی‌رسد. `run_term` در Cycle 120/121 تست شده است. |
| `eval` / `new Function` / pickle / yaml.load | جستجو در `worker/` و `agent/` | یافت نشد (به‌جز متن مستندات مهارت‌ها). |
| کلیدهای رشته‌ای از متن کاربر به نگاشت‌های plain | جستجو و رفع | رفع شد (Cycle 122): کاتالوگ‌های مهارت و جدول‌های فارسی null-prototype شدند. |
| ReDoS | regex تگ HTML رفع شد؛ `NOISE_YEAR_RE` با سقف ورودی | ورودی‌های بالای ۶۴ KB هنوز تست نشده‌اند؛ ورودی‌های واقعی زیر ۵۰ ms. |

**نتیجه:** مرور دستی سه مرز (وبهوک، fetch عمومی، shell) انجام شد. مرور خط‌به‌خط کل `index.js` (~۹۹۰۰ خط) هنوز انجام نشده و در گزارش باز مانده است.
## دور چهارم ممیزی (Cycle 124 — سطح getMe و آیدی خود ربات)

| یافته | وضعیت | شواهد |
|---|---|---|
| ساخت آیدی عددی ربات توسط مدل (عدد ساختگی در چت) | رفع شد | `resolveBotSelfIdentity` + برچسب bot-self؛ تست `test_bot_self_id` (جهش‌زایی تأیید شد) |
| URL فراخوانی getMe تحت کنترل کاربر | وجود ندارد | میزبان ثابت `api.telegram.org`، بدنهٔ ثابت، تایم‌اوت ۴٫۵ ثانیه |
| نشت توکن در لاگ/کش | وجود ندارد | توکن فقط در کلید کش درون‌حافظه‌ای ایزولیت (حداکثر ۴ رکورد)؛ لاگ نمی‌شود؛ با `resetLocalDirectory` پاک می‌شود |
| کوبیدن API هنگام خطا | مهار شده | کش خطا ۶۰ ثانیه؛ کش موفقیت ۱۰ دقیقه |
| تزریق نام ربات به پرامپت | خنثی | `sanitizeDisplayLabel` + `normalizeUsername` قبل از گراندینگ |
| افشای آیدی عددی ربات با `/id bot` | عمدی و امن | شناسهٔ عمومی ربات است (در هر پیام ربات قابل مشاهده)؛ مهاجرت سطح حمله ندارد |

**باز (بدون تغییر):** triage کامل `detect-object-injection`، تصمیم مالک دربارهٔ حذف حافظه توسط مهمان، و allowlist خالی `/term` همچنان بازند.

## دور پنجم ممیزی (Cycle 125 — دستورهای فارسیِ بدون اسلش)

| یافته | وضعیت | شواهد |
|---|---|---|
| ساخت «کرون» بین‌کلمه‌ای و مسیریابی «قوانین مالک» به زمان‌بند VPS | رفع شد | تطابق کامپکت با شرط مرز توکن؛ تست `test_persian_commands` (جهش‌زایی تأیید شد) |
| دور زدن ردِ پیش‌دستانهٔ مهمان با عبارت فارسیِ «حافظه‌م رو پاک کن» | مهار شد | `/forget(knowledge)?` به `OWNER_ONLY_REWRITE_RE` افزوده شد؛ تأییدشده با تست |
| دسترسی تازهٔ دستورها از راه فارسی | وجود ندارد | همهٔ مسیرها به همان هندلر اسلش و همان گیت‌های مالک/ایجنت می‌رسند؛ سطح حملهٔ جدیدی نیست |
| نوشتن فایل در VPS با عبارت مبهم | مهار شده | مسیر+محتوا در همان پیام لازم است و `agentGateReply` پابرجاست |
| حدس jobId برای `/vpsresult` | مهار شده | فقط شکل واقعی `job-…` پذیرفته می‌شود؛ بدون آن مسیر فعال نمی‌شود |
| باگ `/learn` تنها → self-heal (کد مرده) | رفع شد | حذف alias از شرط self-heal؛ قفل منبع در تست |

**باز (بدون تغییر):** تصمیم مالک دربارهٔ خودحذفی مهمان، allowlist خالی `/term`، و triage کامل `detect-object-injection`.

