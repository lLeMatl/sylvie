# ایجنت VPS سیلوی (پل ترمینال و سندباکس)

سیلوی روی Cloudflare Worker اجرا می‌شود؛ Worker فایل‌سیستم، ترمینال و نصب پکیج ندارد. این ایجنت کوچک
(فقط پایتون استاندارد، بدون هیچ وابستگی) روی VPS شما اجرا می‌شود و «دست‌های» سیلوی می‌شود:
ترمینال واقعی، پوشهٔ سندباکس برای فایل‌ها، و خواندن/نوشتن در آن — در حالی که «مغز» روی کلودفلر می‌ماند.

ایجنت **هیچ پورتی باز نمی‌کند**؛ هر چند ثانیه با HTTPS به Worker وصل می‌شود (poll)، کارها را می‌گیرد،
داخل پوشهٔ سندباکس اجرا می‌کند و نتیجه را برمی‌گرداند. پس روی VPS ایرانی هم، با یک پراکسی عبور از
فیلتر که خودتان تعیین می‌کنید، کار می‌کند.

## معماری در یک نگاه

```
تلگرام ←→ Worker (Cloudflare) ←→ KV صف کارها ←→ ایجنت روی VPS (outbound poll)
            /vps <دستور>            /agent/poll        اجرای واقعی در ~/sylvie-workspace
```

## نصب

### روش ۱ — ورک‌فلو گیت‌هاب (پیشنهادی)

۱. سکرت‌های زیر باید در ریپو باشند (Settings ← Secrets and variables ← Actions):
   - `VPS_HOST` — آی‌پی یا هاست VPS
   - `VPS_USER` — کاربر SSH (ورودی dispatch می‌تواند override کند)
   - `VPS_SSH_KEY` — کلید خصوصی SSH
   - `VPS_KNOWN_HOSTS` — (اختیاری) خطوط known_hosts برای بررسی سخت‌گیرانهٔ هویت میزبان
   - `CLOUDFLARE_API_TOKEN` و `CLOUDFLARE_ACCOUNT_ID` — همان‌هایی که deploy-bot استفاده می‌کند
۲. توکن ایجنت را ورک‌فلو **خودش تولید** می‌کند و با `wrangler secret put` در Worker ست می‌کند؛
   آدرس Worker هم از خروجی deploy/API خوانده می‌شود. پس نیازی به ساخت دستی `SYLVIE_AGENT_TOKEN`
   یا `SYLVIE_WORKER_URL` نیست. هر dispatch توکن تازه می‌سازد و هر دو طرف را هم‌گام می‌کند.
۳. برای KV (لازم): مطمئن شوید بایندینگ `SYLVIE_KV` در Worker فعال است؛ بدون آن صف کارها بین isolateها نمی‌ماند.
۴. از تب Actions، ورک‌فلو **Deploy VPS agent** را با «Run workflow» اجرا کنید؛
   پورت SSH، مسیر سندباکس، پراکسی عبور از فیلتر (در صورت نیاز) و آیدی چت مالک
   (`owner_chat_id`، برای فعال‌شدن دستورهای `/vps`) را همان‌جا می‌دهید.
   خلاصهٔ نتیجهٔ نصب در Job Summary نوشته می‌شود.

### روش ۲ — دستی روی VPS

```bash
sudo useradd -m -s /bin/bash sylvie        # کاربر کم‌اختیار جدا بسازید (توصیه‌شده)
sudo mkdir -p /opt/sylvie-agent /opt/sylvie-workspace
sudo cp sylvie_agent.py sylvie-agent.service /opt/sylvie-agent/
sudo chown -R sylvie:sylvie /opt/sylvie-agent /opt/sylvie-workspace
sudo tee /opt/sylvie-agent/agent.env >/dev/null <<'EOF'
SYLVIE_WORKER_URL=https://sylvie.<your-subdomain>.workers.dev
SYLVIE_AGENT_TOKEN=<همان توکن Worker>
SYLVIE_AGENT_WORKSPACE=/opt/sylvie-workspace
EOF
sudo cp /opt/sylvie-agent/sylvie-agent.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now sylvie-agent
journalctl -u sylvie-agent -f   # لاگ زنده
```

## عبور از فیلتر (VPS ایرانی)

ایجنت برای رسیدن به کلودفلر/گیت‌هاب از پراکسی استفاده می‌کند؛ دو راه:

- اگر روی VPS یک کلاینت عبور از فیلتر (xray/v2ray/… ) دارید که روی پورت لوکال HTTP می‌دهد،
  در `agent.env` بگذارید:
  `SYLVIE_AGENT_PROXY=http://127.0.0.1:8118`
- یا متغیرهای استاندارد `http_proxy`/`https_proxy` را در محیط سرویس ست کنید
  (در یونیت: `Environment=http_proxy=http://127.0.0.1:8118`).

برای `git` هم اگر روی VPS ریپو کلون می‌کنید:
`git config --global http.proxy http://127.0.0.1:8118` (و `https.proxy`).

## سیاست داده روی VPS (چرخهٔ ۱۰۸)

این ماشین **فقط آموزش و اجرا** است. اطلاعات کاربر (پروفایل، حافظه، دانش
یادگرفته‌شده) روی VPS ذخیره نمی‌شود: فقط در مخزن کلادفلر و فشرده
(`gz1:`) می‌ماند و از طریق چت (`/remember`، `/memory`، `/learn`،
`/knowledge`) خوانده می‌شود.

- `USER.md` و پوشهٔ `memory/` دیگر seed نمی‌شوند؛ نسخهٔ قدیمی‌شان در اولین
  استارت بعد از آپدیت حذف می‌شود (مارکر `.userdata-policy.json`،
  یک‌بار per `USER_DATA_POLICY_VERSION`).
- `/vpswrite` روی این مسیرها با پیام روشن رد می‌شود؛ مدل هم در بدنهٔ اسکیل
  `memory` همین را می‌خواند.
- چیزی که می‌ماند: `SOUL.md`، `IDENTITY.md`، `TOOLS.md`، `HEARTBEAT.md`،
  `AGENTS.md`، `skills/`، `recipes/`، `personas/` و اسکریپت‌های خودتان.

## متغیرهای محیطی ایجنت

| متغیر | پیش‌فرض | توضیح |
|---|---|---|
| `SYLVIE_WORKER_URL` | — (اجباری) | آدرس Worker |
| `SYLVIE_AGENT_TOKEN` | — (اجباری) | دقیقاً برابر سکرت Worker |
| `SYLVIE_E2E_KEY` | خالی = کانال قدیمی | کلید مهرکردن پل (چرخهٔ ۶۰): poll/info، jobها و resultها لایهٔ اپلیکیشن رمز می‌شوند؛ ورک‌فلو دیپلوی خودکار در هر دو طرف ست می‌کند |
| `SYLVIE_AGENT_STATE_KEY` | پیش‌فرض = `SYLVIE_E2E_KEY` | کلید رمز فایل‌های حالت ایجنت (cron.json، feeds.json، plans/) در حالت سکون |
| `SYLVIE_AGENT_WORKSPACE` | `~/sylvie-workspace` | پوشهٔ سندباکس؛ همهٔ فایل‌ها و دستورها اینجاست |
| `SYLVIE_AGENT_PROXY` | خالی | پراکسی HTTP لوکال برای عبور از فیلتر |
| `SYLVIE_EGRESS_PROXIES` | خالی | استخر پراکسی چرخش خروجی: چند `http(s)` با ویرگول جدا (مکانیزم ۱) |
| `SYLVIE_EGRESS_ROTATE_SEC` | `300` | دورهٔ چرخش خروجی کلاس تست‌نفوذ (بین ۶۰ تا ۳۶۰۰ بریده می‌شود) |
| `SYLVIE_EGRESS_PROBE_URL` | `https://api.ipify.org?format=json` | آدرس تست سلامت خروجی (باید IP خروجی را برگرداند) |
| `SYLVIE_EGRESS_BLOCK_IPS` | خالی | آی‌پی/CIDRهای مسدودشدهٔ خروجی (همیشه رد می‌شوند) |
| `SYLVIE_EGRESS_AUTOPOOL_URLS` | خالی = غیرفعال | استخر خودکار: ‏`default` یا لیست URLهای متنی پروکسی (محتوای غیرقابل اعتماد — همه با همان گیت سلامت پروب می‌شوند) |
| `SYLVIE_EGRESS_TOR_CONTROL` | خالی | `host:port` کنترل تور برای NEWNYM (مکانیزم ۲؛ + `SYLVIE_EGRESS_TOR_PASSWORD` اختیاری) |
| `SYLVIE_EGRESS_ROTATE_CMD` | خالی | دستور اپراتور هنگام چرخش، مثل سوییچ کانفیگ WireGuard (مکانیزم ۳) |
| `SYLVIE_AGENT_POLL_INTERVAL` | `3` ثانیه | فاصلهٔ poll |
| `SYLVIE_AGENT_TERM_TIMEOUT` | `15` ثانیه | سقف اجرای هر دستور ترمینال |
| `SYLVIE_AGENT_TERM_ALLOWLIST` | خالی = آزاد (برای مالک) | مثل `echo,pwd,ls,uptime,git` — فقط این پیشوندها اجرا می‌شوند. با allowlist، کاراکترهای کنترل شل (`; & | < > ` $ ( ) { }`، خط جدید) رد می‌شوند (چرخهٔ ۱۲۱) |
| `SYLVIE_VOICE_DIR` | `$WORKSPACE/.sylvie-voice` | مسیر کش مدل‌های Piper TTS (`.onnx`) و `whisper.cpp` (`.bin`) |
| `SYLVIE_PIPER_BIN` | شناسایی خودکار | مسیر باینری `piper` (در نبودش `/opt/sylvie-agent/venv` یا `python3 -m piper`) |
| `SYLVIE_WHISPER_BIN` | شناسایی خودکار | مسیر باینری `whisper-cli` (در نبودش `pywhispercpp`) |
| `SYLVIE_WHISPER_MODEL` | `ggml-small.bin` | مدل پیش‌فرض STT روی VPS (`tiny`/`base`/`small`/`medium`/`large-v3-turbo-fa`) |

## چرخش آی‌پی خروجی (Egress Manager — چرخهٔ ۶۴)

ایجنت برای هر job یک هویت خروجی جدا نگه می‌دارد:

- **کلاس تست‌نفوذ** (browse/shot/browser/term/cron/feedwatch/pdf): آی‌پی خروجی هر ۵ دقیقه (`SYLVIE_EGRESS_ROTATE_SEC`) عوض می‌شود.
- **کلاس تلگرام** (هر job‌ که مقصدش telegram.org/t.me/telegra.ph باشد): هویت ثابت می‌ماند و **فقط** با تریگر هوشمند عوض می‌شود — سیگنال بلاک (HTTP 403/429/407 یا متن rate-limit)، ۳ خطای متوالی، یا درخواست دستی. هرگز با تایمر.
- **پل Worker↔ایجنت** (poll/result رمز‌شده): هرگز چرخانده نمی‌شود؛ کانال مدیریت روی خروجی ثابت می‌ماند.

مکانیزم چرخش (اولینِ پیکربندی‌شده برنده است): `SYLVIE_EGRESS_PROXIES` (استخر پراکسی HTTP(S)، چرخش = پراکسی سالم بعدی) → `SYLVIE_EGRESS_TOR_CONTROL` (SIGNAL NEWNYM) → `SYLVIE_EGRESS_ROTATE_CMD` (هوک اپراتور، مثل `wg-quick down wg0 && wg-quick up wg1`). هیچ‌کدام ست نباشد، خروجی همان آی‌پی مستقیم VPS است و وضعیت صادقانه همین را می‌گوید.

**فقط آی‌پی سالم و غیرمشکوک:** هر کاندید قبل از استفاده پروب زنده می‌شود (`SYLVIE_EGRESS_PROBE_URL`)؛ باید آی‌پی عمومی unicast باشد، در `SYLVIE_EGRESS_BLOCK_IPS` نباشد و نام reverse-DNS آن (اگر resolve شد) نشان tor/vpn/proxy/abuse نداشته باشد. دو پروب ناموفقِ متوالی = قرنطینه تا پایان عمر پروسه. کرون مرورگر بعد از چرخش با پروکسی جدید relaunch می‌شود (`--proxy-server`) و jobهای ترمینال `http_proxy` را به ارث می‌برند.

**به‌روزرسانی حرفه‌ای (چرخهٔ ۶۵):** انتخاب کاندید امتیازمحور است — تأخیر هر پروکسی با EWMA دنبال می‌شود و سریع‌ترین خروجی سالم برنده است، نه صرفاً بعدی در صف. فاصلهٔ چرخش jitter دارد (−۲۰٪/+۲۵٪) تا دورهٔ دقیق ۵ دقیقه خودش اثرانگشت نشود. خروجی برای هر مقصد (host) تا دو پنجرهٔ چرخش **پین** می‌شود تا آی‌پی یک سایت وسط فلو نپرد. برای کلاس تست‌نفوذ هم مثل تلگرام تریگر هوشمند هست: سیگنال بلاک (403/429/407، ‏captcha، ‏rate limit…) چرخش فوری می‌دهد و دو خطای متوالی job هم همین‌طور. پروکسی شفاف (خروجی‌اش همان آی‌پی مستقیم VPS است) مردود می‌شود. ‏**SOCKS5** به‌صورت بومی پشتیبانی می‌شود (دست‌دادن RFC 1928 روی stdlib؛ ‏SOCKS4 عمداً رد می‌شود تا نشت مستقیم رخ ندهد) و با `SYLVIE_EGRESS_AUTOPOOL_URLS=default` ایجنت از لیست‌های عمومیِ به‌روز (proxifly) کاندید جمع می‌کند و فقط سالم‌های تأییدشده را نگه می‌دارد — پیش‌فرض خاموش است. وضعیت کامل در `/egress`: ‏`mech/rotN/last/next/pins/auto/q` و دلیل آخرین چرخش (timer/block/fail/smart/manual).

از تلگرام (فقط مالک): ‏`/egress` وضعیت · ‏`/egress rotate` چرخش فوری کلاس تست‌نفوذ · ‏`/egress rotate telegram` چرخش دستی هویت تلگرام · ‏`/egress probe` تست سلامت خروجی فعلی. وضعیت نشست هم در ‏`/vpsstatus` دیده می‌شود. توجه: خروجی مستقیم خودِ Worker از استخر اشتراکی کلودفلر است و انتخاب/چرخش آی‌پی توسط کد Worker ممکن نیست — چرخش واقعی روی VPS انجام می‌شود.

## امنیت — مهم

- توکن یعنی **دسترسی کامل به اجرای دستور** با کاربر ایجنت روی VPS. مثل کلید SSH از آن نگه‌داری کنید؛
  اگر لو رفت، عوضش کنید (هر دو طرف: Worker secret و `agent.env`) و سرویس را ری‌استارت کنید.
- ایجنت را با کاربر کم‌اختیار جدا (`sylvie`) اجرا کنید، نه root.
- دستورهای ترمینال شل واقعی‌اند اما cwd همیشه سندباکس است، خروجی بریده می‌شود، دستور طولانی kill می‌شود،
  و توکن هرگز به محیط پروسه‌های فرزند نمی‌رسد. برای VPS دائمی، `SYLVIE_AGENT_TERM_ALLOWLIST` را حتماً ست کنید.
- سمت تلگرام فقط چتِ برابر با `SYLVIE_OWNER_CHAT_ID` می‌تواند کار ثبت کند (fail-closed).
- چرخهٔ ۶۰: با ست بودن `SYLVIE_E2E_KEY`، بدنهٔ درخواست‌های poll/result و پاسخ job رمز‌شده‌اند (ChaCha20+HMAC، سازگار با `worker/sylvie/security.js`) و فایل‌های حالت ایجنت در دیسک رمز‌شده ذخیره می‌شوند. ورک‌فلو Deploy VPS agent هر دو کلید را خودکار تولید و در هر دو طرف provision می‌کند؛ چرخش = دیسپچ دوباره. بدون کلید، رفتار قدیمی (plaintext روی TLS) برمی‌گردد.

## دستورهای تلگرامی

| دستور | کار |
|---|---|
| `/vps <دستور>` | اجرای واقعی دستور در سندباکس VPS؛ نتیجه در همان چت می‌آید |
| `/vpsls [مسیر]` | فهرست فایل‌های سندباکس |
| `/vpsfile <مسیر>` | خواندن فایل متنی (سقف‌دار، ضد traversal) |
| `/vpswrite <مسیر>` + متن در خط‌های بعد | نوشتن فایل متنی در سندباکس (محافظت‌شده، اتمیک، سقف ۱۲۰۰۰ نویسه) |
| `/vpssend <مسیر>` | ارسال فایل واقعی (باینری) به چت به‌صورت پیوست تلگرام — عکس/فیلم/آهنگ/سند بر اساس پسوند؛ سقف ۱MB، رلهٔ base64 از همان صف KV |
| job نوع `grep` (از `/vpsgrep` در ورکر) | جستجوی متن ثابت (بدون regex) در فایل‌های فضای کاری — سقف ۵۰ نتیجه/۴۰۰ فایل، رد کردن باینری‌ها و پوشه‌های سنگین |
| job نوع `browse` (از `/browse` در ورکر) | بازکردن URL در مرورگر هدلس VPS با اجرای JS و بودجهٔ زمانی مجازی، برگرداندن DOM رندرشده به‌صورت متن (URL فقط http(s) یا مسیر فایل Workspace با پسوند `.html/.svg/.txt/.md` — گارد مسیر و argv-only) |
| job نوع `shot` (از `/shot` در ورکر) | اسکرین‌شات مرورگر هدلس روی VPS (chromium/chrome/firefox اگر نصب باشد؛ URL فقط http(s) یا مسیر فایل Workspace و بدون شل) و برگشت PNG با همان رلهٔ base64 | — دیسپچ ایجنت مرورگر را خودکار (best-effort) نصب می‌کند و ایجنت وجودش را در heartbeat گزارش می‌دهد تا ورکر اول از VPS بگیرد
| job نوع `browser` (از `/vpsbrowser` در ورکر) | نشست تعاملی مرورگر روی CDP: `open` با URL یا مسیر فایل Workspace، `snapshot` با ارجاع‌های `@eN`، `click`/`fill` با سلکتور یا رفرنس، `text` و `shot` (برگشت base64) و `close` — یک Chromium ماندگار با پروفایل داخل Workspace؛ فقط مالک و غیرقابل زمان‌بندی با کرون |
| job نوع `pdf` (از `/vpspdf` در ورکر) | `info`/`extract`/`replace` روی PDFهای Workspace با stdlib (یا `pdftotext` اگر باشد)؛ جایگزینی فقط Classic-Xref و خروجی همیشه `<name>.edited.pdf` |
| `/redevalpack [مسیر]` (از job نوع `write`) | ساخت بستهٔ کامل ارزیابی ردتیم برای مدل‌های خودتان و نوشتنش در Workspace (کاربرگ مدل تهدید، ماتریس تست، روبریک امتیازدهی)؛ مالکانه و ضد بازنویسی |
| job نوع `skills` (از `/vpsskills` در ورکر) | فهرست اسکیل‌های فضای کاری با ایموجی، توضیح و هشدار باینری/محیطِ غایب |
| job نوع `skill` (از `/vpsskills <نام>` در ورکر) | خواندن بدنهٔ یک اسکیل (با گارد traversal) |
| job نوع `skillinstall` (از `/vpsskills install <url>` در ورکر) | نصب اسکیل از URL ‏HTTPS (SSRF-guarded، بدون بازنویسی) با اعتبارسنجی فرانت‌متر؛ برای URL پین‌شدهٔ گیت‌هاب کل پوشهٔ اسکیل (اسکریپت‌ها/رفرنس‌ها) هم نصب می‌شود |
| job نوع `skilldelete` (از پنل ربات، مالک) | حذف پوشهٔ نصب‌شدهٔ یک اسکیل از ورک‌اسپیس (slug-validated، محدود به `skills/`، رد symlink) |
| job نوع `cron` (از `/vpscron` در ورکر) | زمان‌بند ماندگار: `add` با payloadهای `term`/`read`/`prompt`/`note`/`job`، فهرست، فعال/غیرفعال، حذف و لاگ اجرا |
| job نوع `tools` (از `/vpstools` در ورکر) | رجیستری مشخصات ابزارها (`JOB_SPECS`) برای ورکر |
| job نوع `plan` (از `/vpsplan` در ورکر) | پلن چندمرحله‌ای ماندگار با چک‌پوینت per-step و ادامه بعد از رستارت |
| job نوع `feedwatch` (از `/vpsfeeds` در ورکر) | پایش RSS/Atom: افزودن، فهرست، اسکن تغییرات و حذف (جایگزین باینری blogwatcher) |
| `/vpsresult <jobId>` | دوباره‌خوانی نتیجهٔ ذخیره‌شده (نگهداری ۲۴ ساعت) |
| `/vpsstatus` | وضعیت پل: توکن، آخرین تپش ایجنت، طول صف و وضعیت موتور صوتی VPS |
| `/voice` | پنل تنظیمات صوت (انتخاب گویندهٔ Piper، سرعت و حالت پاسخ ویسی خودکار/دستی) |
| job نوع `tts` (از `/tts` و پاسخ‌های ویسی در ورکر) | تبدیل متن به گفتار فارسی/انگلیسی روی VPS با `Piper TTS` (پیش‌فرض زن طبیعی `fa_IR-mana-medium`) + کدگذاری `OGG/Opus` با `ffmpeg` برای ارسال نیتیو به‌صورت وویس تلگرام |
| job نوع `stt` (از دریافت voice/audio/video_note در ورکر) | تبدیل گفتار به متن روی VPS با `whisper.cpp` (و دکود `ffmpeg` ۱۶kHz مونو) — با fallback خودکار به Groq در نبود VPS؛ فایل‌های بزرگ از `/agent/blob/<id>` رمز‌شده رله می‌شوند |
| job نوع `voice` (از `/voice download` در ورکر، مالک) | مدیریت/بررسی وضعیت و دانلود مدل‌های Piper و Whisper در `.sylvie-voice` روی VPS |
| `/egress [rotate\|rotate telegram\|probe\|harvest]` | وضعیت/چرخش آی‌پی خروجی VPS (چرخه‌های ۶۴–۶۵) |

## اسنپ‌شات کد خودِ سیلوی

هر dispatch ورک‌فلو، یک کپی از کد فعلی (`worker/`, `agent/`, README و CHANGELOG — بدون `node_modules`)
را در `sylvie-src/` داخل سندباکس همگام می‌کند؛ پس سیلوی می‌تواند کد خودش را بخواند:

`/vpsfile sylvie-src/worker/index.js` · `/vpsls sylvie-src/worker`

وضعیت همگام‌سازی (تعداد فایل و آخرین زمان) در `/vpsstatus` و تپش قلب ایجنت دیده می‌شود.
این اسنپ‌شات **پیش‌نویس** است؛ تغییر واقعی کد از مسیر گیت انجام می‌شود (بخش بعدی).

## مسیر واقعی تغییر کد: گیت روی VPS (اختیاری، مالک)

```bash
# روی VPS، یک‌بار: کلید SSH فقط‌خواندنی برای همین ریپو بسازید
ssh-keygen -t ed25519 -f ~/.ssh/sylvie-deploy -C sylvie-vps -N ""
cat ~/.ssh/sylvie-deploy.pub
# کلید عمومی را در GitHub › Settings › Deploy keys اضافه کنید.
# پیش‌فرض read-only است؛ فقط اگر سیلوی اجازهٔ push می‌خواهید تیک Allow write access را بزنید.
mkdir -p ~/sylvie-workspace/repo && cd ~/sylvie-workspace/repo
GIT_SSH_COMMAND="ssh -i ~/.ssh/sylvie-deploy" git clone git@github.com:lLeMatl/sylvie.git .
```

بعد از آن از تلگرام با `/vps` می‌توانید روی همین کلون کار کنید (`git status`, `git diff`, ویرایش، تست، commit و push)؛
دیپلوی نهایی همچنان از مسیر PR/CI خودکار انجام می‌شود. کلید write یعنی دسترسی کامل نوشتن به ریپو — مثل توکن از آن نگه‌داری کنید.

## وابستگی‌های اختیاری پایتون (چرخهٔ ۱۱۶)

ایجنت با کتابخانهٔ استاندارد پایتون کار می‌کند؛ فایل `requirements` ندارد. بسته‌های زیر **اختیاری** هستند و فقط با
`pip install` در صورت نیاز نصب می‌شوند. هیچ‌کدام در زمان import الزامی نیستند:

| بسته | برای چه؟ | اگر نصب نباشد |
|---|---|---|
| `telethon` | پل یوزربات (ارسال و دریافت از حساب کاربری تلگرام) | یوزربات خاموش می‌ماند؛ بقیهٔ ایجنت کار می‌کند |
| `websockets` | پل WebSocket یوزربات | همان‌طور، یوزربات خاموش |
| `cryptography` | تسریع ChaCha20 برای رمزنگاری پیام‌ها و وضعیت | پیاده‌سازی خالص پایتون با **خروجی یکسان** (کندتر) |

## مغز مگس (connectome FlyWire) — `agent/fly_brain.py`

- job کدِ `fly` با عملیات `stimulate` / `feedback` / `reset` / `status`. استاندارد-only و بدون وابستگی جدید.
- داده: `agent/fly_data/connectome.bin.gz` (کپی بایت‌به‌بایت از `snedea/flybrain`). **مجوز داده CC BY-NC 4.0 — فقط غیرتجاری.** جزئیات و استنادها در `agent/fly_data/README.md`.
- `FLY_CONNECTOME_PATH` مسیر دیگری می‌دهد؛ مقدار خالی یعنی غیرفعال.
- اندازه‌گیری‌شده روی فایل واقعی: parse حدود ۱ ثانیه، RSS حدود ۷۲–۹۵ MiB، حدود ۷۷ میلی‌ثانیه برای هر tick روی جمعیت بزرگ.
- تست: `cd agent && python3 -m unittest test_fly_brain` (در CI هم اجرا می‌شود).

## تست

```bash
python3 agent/test_agent.py        # واحد، بدون شبکه، روی پوشهٔ موقت
python3 agent/sylvie_agent.py --once   # یک چرخهٔ واقعی poll/execute/post
```
