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

۱. در ریپو این سکرت‌ها را بسازید (Settings ← Secrets and variables ← Actions):
   - `VPS_HOST` — آی‌پی یا هاست VPS
   - `VPS_SSH_KEY` — کلید خصوصی SSH (دسترسی به VPS)
   - `SYLVIE_AGENT_TOKEN` — یک رمز قوی تصادفی (مثل `openssl rand -hex 32`)
   - `SYLVIE_WORKER_URL` — آدرس Worker، مثل `https://sylvie.<your-subdomain>.workers.dev`
۲. همان **همین توکن** را به‌عنوان سکرت Worker هم بگذارید:
   `npx wrangler secret put SYLVIE_AGENT_TOKEN`
   (بدون آن، پل از سمت Worker غیرفعال است و `/doctor` و `/vpsstatus` خبرش می‌دهند.)
۳. برای KV (لازم): مطمئن شوید بایندینگ `SYLVIE_KV` در Worker فعال است؛ بدون آن صف کارها بین isolateها نمی‌ماند.
۴. از تب Actions، ورک‌فلو **Deploy VPS agent** را با دکمهٔ «Run workflow» اجرا کنید؛
   کاربر SSH (مثلاً `root`)، پورت و مسیر سندباکس را همان‌جا می‌دهید.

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

## متغیرهای محیطی ایجنت

| متغیر | پیش‌فرض | توضیح |
|---|---|---|
| `SYLVIE_WORKER_URL` | — (اجباری) | آدرس Worker |
| `SYLVIE_AGENT_TOKEN` | — (اجباری) | دقیقاً برابر سکرت Worker |
| `SYLVIE_AGENT_WORKSPACE` | `~/sylvie-workspace` | پوشهٔ سندباکس؛ همهٔ فایل‌ها و دستورها اینجاست |
| `SYLVIE_AGENT_PROXY` | خالی | پراکسی HTTP لوکال برای عبور از فیلتر |
| `SYLVIE_AGENT_POLL_INTERVAL` | `3` ثانیه | فاصلهٔ poll |
| `SYLVIE_AGENT_TERM_TIMEOUT` | `15` ثانیه | سقف اجرای هر دستور ترمینال |
| `SYLVIE_AGENT_TERM_ALLOWLIST` | خالی = آزاد (برای مالک) | مثل `echo,pwd,ls,uptime,git` — فقط این پیشوندها اجرا می‌شوند |

## امنیت — مهم

- توکن یعنی **دسترسی کامل به اجرای دستور** با کاربر ایجنت روی VPS. مثل کلید SSH از آن نگه‌داری کنید؛
  اگر لو رفت، عوضش کنید (هر دو طرف: Worker secret و `agent.env`) و سرویس را ری‌استارت کنید.
- ایجنت را با کاربر کم‌اختیار جدا (`sylvie`) اجرا کنید، نه root.
- دستورهای ترمینال شل واقعی‌اند اما cwd همیشه سندباکس است، خروجی بریده می‌شود، دستور طولانی kill می‌شود،
  و توکن هرگز به محیط پروسه‌های فرزند نمی‌رسد. برای VPS دائمی، `SYLVIE_AGENT_TERM_ALLOWLIST` را حتماً ست کنید.
- سمت تلگرام فقط چتِ برابر با `SYLVIE_OWNER_CHAT_ID` می‌تواند کار ثبت کند (fail-closed).

## دستورهای تلگرامی

| دستور | کار |
|---|---|
| `/vps <دستور>` | اجرای واقعی دستور در سندباکس VPS؛ نتیجه در همان چت می‌آید |
| `/vpsls [مسیر]` | فهرست فایل‌های سندباکس |
| `/vpsfile <مسیر>` | خواندن فایل متنی (سقف‌دار، ضد traversal) |
| `/vpsresult <jobId>` | دوباره‌خوانی نتیجهٔ ذخیره‌شده (نگهداری ۲۴ ساعت) |
| `/vpsstatus` | وضعیت پل: توکن، آخرین تپش ایجنت، طول صف |

## تست

```bash
python3 agent/test_agent.py        # واحد، بدون شبکه، روی پوشهٔ موقت
python3 agent/sylvie_agent.py --once   # یک چرخهٔ واقعی poll/execute/post
```
