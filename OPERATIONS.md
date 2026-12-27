# عملیات، پشتیبانی و بازیابی
| کار | دستور |
|---|---|
| وضعیت | `systemctl status sylvie` / تلگرام `/health` |
| لاگ | `journalctl -u sylvie` |
| Backup | `python3 -m sylvie backup` |
| Backup روزانه | تلگرام: `/schedule daily:03:00 backup` |
| Restore (پوشه خالی) | `python3 -m sylvie restore FILE.enc /var/lib/sylvie-restored` |
| Rollback خودتکاملی | `python3 -m sylvie rollback r-xxxx` |

## Rollback نسخه
1. `systemctl stop sylvie`
2. کد نسخه قبل (Git tag) را در `/opt/sylvie` بگذارید.
3. در صورت تغییر Schema، Backup قبل از ارتقا را Restore و `SYLVIE_DATA_DIR` را به آن تغییر دهید (Migration برگشت ندارد).
4. `systemctl start sylvie`

## زمان‌بندی
`every:<ثانیه>` (حداقل ۶۰) یا `daily:HH:MM`. Actionها: task, news, prices, backup, report, selfcheck, prune. پس از ۵ شکست پیاپی غیرفعال می‌شود.

## خودترمیمی
هر ۳۰ ثانیه: Worker مرده جایگزین و مشکل منابع/Provider هشدار داده می‌شود. وظایف ناتمام پس از Restart حداکثر ۳ بار از سر گرفته می‌شوند. systemd حداکثر ۵ Restart در ۵ دقیقه.
