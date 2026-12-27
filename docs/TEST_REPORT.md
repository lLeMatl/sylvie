# گزارش تست (محیط ساخت: Debian، Python 3.11، Node 20، ۲ هسته، ۲GB RAM — نه Ubuntu 24.04)
| آزمون | نتیجه |
|---|---|
| unittest | 40/40 موفق (هم با و هم بدون bubblewrap) |
| Sandbox bubblewrap | بدون شبکه، `/home` و `/etc/passwd` نامرئی، لغو ≈0.5s |
| ruff (F,E9) | بدون خطا |
| Gateway contract | ۶/۶ موفق (امضا، Replay، دست‌کاری، مقصد و مسیر غیرمجاز، بدون امضا) |
| skills sync | hermes 185/185 (159 فعال، 26 قرنطینه) · superpowers 15/15 |
| agent-browser 0.45.1 + Lightpanda 4dedbab | open، snapshot، screenshot، click موفق (صفحه محلی) |
| agent-browser 0.27.0 + Lightpanda | ❌ ناسازگار (`--timeout`) |
| Memory hit@3 | 1.0 (مجموعه کوچک ۶ سندی) |
| Code learning / Injection / Redaction | 1.0 (مجموعه کوچک) |
| دقت دسته‌بند (leave-one-out) | 0.953 |
| تأخیر بازیابی | ≈1ms |

بنچمارک‌ها کوچک‌اند و کیفیت در داده واقعی را تضمین نمی‌کنند.

## مصرف منابع (اندازه‌گیری)
سرور در حالت بیکار پس از یادگیری یک مخزن ۲۳۹ فایلی: **VmRSS ≈ 28MB**، ۵ thread. تست بار انجام نشده.

## مشکلات باقی‌مانده
docs/STATUS.md و docs/THREAT_MODEL.md
