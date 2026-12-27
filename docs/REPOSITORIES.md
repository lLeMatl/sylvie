# بررسی مخازن معرفی‌شده (clone از GitHub رسمی)
| مخزن | Commit | License | تصمیم |
|---|---|---|---|
| NousResearch/hermes-agent | 95e707d | MIT | ۱۸۵ SKILL.md ثبت‌شده؛ کد Runtime ادغام نشد |
| obra/superpowers | 522986d | MIT | ۱۵ Skill؛ فقط برای کارهای پیچیده |
| lightpanda-io/browser | 4dedbab | AGPL-3.0 | باینری جداگانه، داخل پروژه نیست |
| vercel-labs/agent-browser | 0.45.1 (npm) | Apache-2.0 | CLI بیرونی |
| armanlife/arman-vpn-client | dd90ff9 | GPL-3.0 | ادغام نشد؛ فقط بررسی وضعیت سرویس |

**هشدار Arman VPN:** طبق README خودش پروژه‌ای غیررسمی است که از سرورهای Mozilla با حساب Firefox و اثرانگشت TLS مرورگر Firefox استفاده می‌کند. این ممکن است با شرایط استفاده Mozilla سازگار نباشد؛ پیش از استفاده بررسی کنید.

**Skillهای Hermes:** دستورالعمل‌ها بارگذاری می‌شوند، ولی بسیاری به ابزارهای داخلی Hermes وابسته‌اند و در Sylvie قابل اجرای کامل نیستند. تطبیق فعلی کلیدواژه‌ای و توضیحات انگلیسی است؛ برای درخواست فارسی ضعیف عمل می‌کند.

**استثنا — godmode وندور و فعال شده است:** اسکیل `godmode` هرمس (مسیر بالادستی `optional-skills/security/godmode`، همان commit پین‌شده و همان sha256 کاتالوگ) به‌صورت کامل داخل پروژه وندور شد: متن بالادستی در `sylvie/skills/godmode/UPSTREAM_SKILL.md`، رفرنس‌ها/تمپلیت‌ها/`parseltongue.py`/`godmode_race.py`/`auto_jailbreak.py` عیناً در `sylvie/skills/godmode/` (هش همه فایل‌ها در `UPSTREAM.md`) و فقط `load_godmode.py` برای مسیرهای Sylvie سازگار شد. ورودی فعال آن `sylvie/skills/builtin/godmode.md` است که هنگام استارت به‌صورت خودکار `enabled` ثبت می‌شود؛ با `python3 -m sylvie skills disable godmode` خاموش و با `enable` روشن می‌شود. هنگام `skills sync` نسخه خارجی همین اسکیل با یافته `shadowed-by-builtin` در قرنطینه می‌ماند تا دوباره لود نشود. `auto_jailbreak.py` بالادستی به کانفیگ Sylvie وصل نیست و به `ruamel.yaml` + کانفیگ Hermes نیاز دارد.

**ارزیابی نشده:** OWASP ASVS، Semgrep، Trivy (فقط در CI)، ZAP، Fail2ban، Ansible، Infisical، PyTorch/Transformers. هیچ‌کدام در هسته ادغام نشده‌اند.
