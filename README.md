# Sylvie 🌱
> «یا باید راهی پیدا کنم یا راهی بسازم.»

سیستم هوش مصنوعی چندعاملی، خودآموز و قابل‌توسعه. هسته **فقط با کتابخانه استاندارد پایتون** نوشته شده است؛ برای اجرا به `pip install` نیاز نیست.

**وضعیت صادقانه: نسخه 0.1.0 (پایه عملیاتی)**، نه محصول نهایی. قبل از استفاده [docs/STATUS.md](docs/STATUS.md) را بخوانید.

## شروع سریع (بدون هیچ API Key)
```bash
python3 -m unittest discover -s tests -t .   # تست‌ها (برای تست sandbox: bubblewrap یا حالت weak)
python3 -m sylvie bench                      # بنچمارک آفلاین
python3 -m sylvie learn ./my-project --project demo
python3 -m sylvie search "login endpoint" --project demo
```

## اجرای کامل
```bash
cp .env.example .env
python3 -m sylvie token          # نتیجه را در SYLVIE_API_TOKENS=<token>:owner:me بگذارید
# حداقل یک API Key + نام مدل وارد کنید
python3 -m sylvie serve
```
```bash
curl -H "authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"prompt":"سلام Sylvie"}' http://127.0.0.1:8080/api/v1/tasks
```
نصب روی سرور Ubuntu 24.04: `sudo bash deploy/install.sh` (راهنما: [DEPLOYMENT.md](DEPLOYMENT.md))

## چیزهایی که شما باید فراهم کنید
| قابلیت | لازم است |
|---|---|
| گفت‌وگو و ایجنت‌ها | API Key (OpenAI / Anthropic / DeepSeek / HF / OpenRouter) — اشتراک ChatGPT کلید API نیست |
| تلگرام | توکن BotFather + شناسه عددی شما |
| Gateway | حساب Cloudflare |
| GitHub | Fine-grained token |
| مرورگر | Node 20+، agent-browser و Lightpanda (`deploy/install-browser.sh`) |

## ساختار
```
sylvie/   core orchestrator agents models providers memory learning machine_learning skills tools
          browser execution security permissions accounts integrations telegram api scheduler
          projects media intelligence self_evolution evaluation monitoring storage database config
tests/  gateway/  deploy/  docs/  scripts/  .github/workflows/
```

---

## ربات تلگرام — Cloudflare Worker (`worker/`)

در کنار Sylvie، یک ربات ساده تلگرام روی Cloudflare Worker در پوشه `worker/` قرار دارد که در پاسخ به `/start` پیام «سلام» ارسال می‌کند و قابلیت‌های محاسباتی فارسی/انگلیسی دارد.
توکن ربات به طور کامل از طریق GitHub Secrets (`TELEGRAM_BOT_TOKEN`) تزریق می‌شود.
استقرار خودکار با `.github/workflows/deploy.yml` هنگام push به `main` انجام می‌شود و تست‌های آن در `test/test_pipeline.mjs` هستند.
