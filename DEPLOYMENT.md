# استقرار روی Ubuntu 24.04 (۲ هسته / ۴GB)
```bash
unzip sylvie-full-project.zip && cd sylvie
sudo bash deploy/install.sh
sudo nano /etc/sylvie/sylvie.env
sudo -u sylvie bwrap --unshare-all --ro-bind / / true && echo "sandbox OK"
sudo systemctl start sylvie && journalctl -u sylvie -f
curl http://127.0.0.1:8080/api/v1/health
```
## Cloudflare Gateway (اختیاری)
```bash
cd gateway/cloudflare
npx wrangler login
npx wrangler secret put SYLVIE_GATEWAY_SECRET   # حداقل ۳۲ کاراکتر تصادفی
npx wrangler deploy
```
سپس `SYLVIE_GATEWAY_URL` و همان Secret را در env بگذارید. دسترسی به سرویس‌ها از شبکه شما تضمین‌شده نیست؛ آزمایش کنید. `git clone` و web fetch از Gateway عبور نمی‌کنند.

## Skillهای Hermes و Superpowers
```bash
sudo -u sylvie bash -c 'cd /opt/sylvie && SYLVIE_DATA_DIR=/var/lib/sylvie python3 -m sylvie skills sync'
```
۱۸۵ + ۱۵ مهارت در commit پین‌شده دریافت و شمارش آن‌ها تأیید می‌شود. ۲۶ مهارت Hermes به دلیل الگوهای پرریسک در قرنطینه می‌مانند تا خودتان بررسی کنید.

## مرورگر
`bash deploy/install-browser.sh`

## HTTPS نمونه (Caddy)
```
sylvie.example.com {
    reverse_proxy 127.0.0.1:8080
}
```
پشت Proxy، Rate limit داخلی همه را یک کلاینت می‌بیند؛ محدودیت per-IP را در Proxy بگذارید.
