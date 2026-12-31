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
