# استقرار Hermes روی Ubuntu 24.04 و تلگرام

این بسته **سورس اصلی Hermes همین مخزن** را به‌صورت بومی روی VPS اجرا می‌کند؛ پیاده‌سازی جایگزین یا نسخهٔ سبک‌شده نیست. مدل از طریق ارائه‌دهنده‌ای که در setup انتخاب می‌کنید اجرا می‌شود. این فایل‌ها روی سرور شما اجرا نشده‌اند و اتصال واقعی بدون توکن‌ها، اینترنت و اجرای مراحل زیر قابل تأیید نیست.

ذخیرهٔ عملیاتی Hermes و SQLite روی دیسک VPS است. نسخهٔ پشتیبان کامل Hermes با فرمان خود برنامه ساخته، رمزگذاری و به یک Dataset **خصوصی و ازپیش‌ساخته‌شده** در Hugging Face ارسال می‌شود. Hugging Face در این طرح دیتابیس زنده نیست. بکاپ روزانه است؛ تغییرات پس از آخرین بکاپ ممکن است در خرابی از دست بروند. بکاپ‌ها شامل اطلاعات حساس و ممکن است شامل توکن‌ها باشند.

## پیش‌نیازها

- Ubuntu 24.04، حداقل ۴ گیگابایت RAM، دو هسته و دیسک کافی؛ حافظه و فضای موردنیاز ابزارهای اختیاری متفاوت است.
- حساب غیر root با دسترسی sudo، systemd و اینترنت لازم برای GitHub، مخازن Ubuntu، PyPI، تلگرام، Hugging Face و ارائه‌دهندهٔ مدل. از تهران دسترسی را روی خود VPS بررسی کنید.
- توکن جدید تلگرام از BotFather، شناسهٔ عددی کاربر تلگرام، و مدل/حساب یا API key معتبر. هیچ‌کدام را در Git یا چت وارد نکنید.
- یک **Dataset خصوصی** در Hugging Face و توکن جدید محدود به دسترسی لازم به همان مخزن. توکن افشاشده را لغو کنید. Dataset و توکن را از وب‌سایت Hugging Face بسازید؛ این اسکریپت مخزن عمومی نمی‌سازد و به مخزن عمومی بکاپ نمی‌فرستد.
- توصیه می‌شود یک کاربر اختصاصی برای Hermes استفاده کنید. ابزار ترمینال می‌تواند با مجوزهای همین کاربر دستور اجرا کند؛ این را هنگام انتخاب دسترسی‌ها در نظر بگیرید.

## ۱. آماده‌سازی

با SSH وارد حساب غیر root شوید. مخزن را در مسیری بدون فاصله clone کنید؛ برای سرویس systemd مسیر و نام کاربر باید فقط شامل حروف انگلیسی، عدد، نقطه، خط تیره یا زیرخط باشد:

```bash
git clone https://github.com/lLeMatl/sylvie.git ~/sylvie
cd ~/sylvie
bash deploy/ubuntu24/install.sh prepare
```

مرحلهٔ آماده‌سازی بسته‌های Ubuntu را نصب و اسکریپت نصب اصلی Hermes را اجرا می‌کند. نصب ممکن است طول بکشد و به فضای دیسک و شبکه نیاز دارد. در صورت خطا، ادامه ندهید؛ علت را از خروجی برطرف کنید.

## ۲. تنظیم مدل و Telegram

از همین حساب و داخل همین checkout:

```bash
cd ~/sylvie/hermes-agent
./scripts/run-in-hermes-env ./hermes setup
./scripts/run-in-hermes-env ./hermes gateway setup
```

در setup ارائه‌دهنده و مدل را تنظیم کنید. در Gateway فقط **Telegram** را انتخاب کنید، توکن ربات و شناسهٔ عددی کاربر مجاز را وارد کنید و اجازه ندهید wizard یک سرویس جداگانه را خودکار راه‌اندازی کند. از قبل باید `/start` را به ربات در تلگرام فرستاده باشید. حساب‌ها یا پلتفرم‌های دیگر را تنظیم نکنید. استفادهٔ تعاملی در این مراحل از طریق SSH فقط برای نصب است؛ رابط عملیاتی مدنظر تلگرام است.

اگر از همین توکن ربات روی سرور دیگری استفاده می‌کنید، قبل از شروع، Gateway قبلی را متوقف کنید؛ هم‌زمان دو poller با یک توکن قابل اتکا نیستند. فایل‌های `~/.hermes/.env` و سایر اعتبارنامه‌ها را خصوصی نگه دارید.

سپس:

```bash
cd ~/sylvie
bash deploy/ubuntu24/install.sh install-service
sudo systemctl status hermes-vps.service --no-pager
journalctl -u hermes-vps.service -n 100 --no-pager
```

به ربات در تلگرام پیام بدهید و پاسخ، ابزارهای موردنیاز و دسترسی کاربر غیرمجاز را آزمایش کنید. این سرویس هیچ پورت ورودی عمومی باز نمی‌کند. برای تشخیص مشکل:

```bash
cd ~/sylvie/hermes-agent
./scripts/run-in-hermes-env ./hermes doctor
```

## ۳. تنظیم بکاپ رمزگذاری‌شدهٔ Hugging Face

از حسابی که سرویس را اجرا می‌کند، تنظیمات را بسازید. نام Dataset را با نام واقعی خود جایگزین کنید؛ مخزن باید پیش‌تر **private** ساخته شده باشد:

```bash
umask 077
mkdir -p ~/.config/hermes-vps
chmod 700 ~/.config/hermes-vps
nano ~/.config/hermes-vps/settings.json
```

محتوای `settings.json`:

```json
{"dataset_repo":"YOUR_NAMESPACE/YOUR_PRIVATE_DATASET"}
```

توکن جدید Hugging Face و یک عبارت عبور قوی مستقل برای بکاپ را فقط روی VPS و در ورودی مخفی وارد کنید:

```bash
read -r -s -p 'New Hugging Face token: ' value; echo
printf '%s\n' "$value" > ~/.config/hermes-vps/hf-token; unset value
read -r -s -p 'Backup passphrase: ' value; echo
printf '%s\n' "$value" > ~/.config/hermes-vps/backup-passphrase; unset value
chmod 600 ~/.config/hermes-vps/settings.json ~/.config/hermes-vps/hf-token ~/.config/hermes-vps/backup-passphrase
```

عبارت عبور را در یک محل امن جدا از VPS نگه دارید؛ بدون آن بکاپ قابل بازیابی نیست. ابتدا یک بکاپ واقعی را دستی امتحان کنید:

```bash
cd ~/sylvie
~/.local/share/hermes-vps-backup/bin/python deploy/ubuntu24/hf_backup.py backup
```

پس از موفقیت و بررسی Dataset خصوصی، تایمر روزانه را فعال کنید:

```bash
bash deploy/ubuntu24/install.sh install-backup-timer
systemctl list-timers hermes-vps-backup.timer
sudo systemctl start hermes-vps-backup.service
sudo systemctl status hermes-vps-backup.service --no-pager
journalctl -u hermes-vps-backup.service -n 100 --no-pager
```

هر بکاپ نام یکتا دارد. حذف خودکار یا بازنویسی تاریخچه انجام نمی‌شود؛ نسخه‌های قدیمی، از جمله تاریخچهٔ Git مخزن Dataset، می‌توانند فضای ذخیره‌سازی را پر کنند. سیاست نگهداری و هزینه‌های احتمالی Hugging Face را خودتان مدیریت کنید. رمزگذاری قبل از ارسال انجام می‌شود؛ فایل‌های موقت محلی تنها تا پایان اجرا در پوشه‌ای خصوصی باقی می‌مانند، اما در صورت قطع ناگهانی سیستم ممکن است نیاز به پاک‌سازی داشته باشند.

## ۴. آزمایش بازیابی

در صفحهٔ Dataset خصوصی، نام یکی از فایل‌های `snapshots/hermes-...zip.gpg` را پیدا کنید. روی سیستم بازیابی ابتدا همین مخزن و وابستگی‌های مرحلهٔ ۱، `settings.json`، توکن و **همان عبارت عبور** را آماده کنید. سپس، با جایگزینی نام واقعی فایل:

```bash
cd ~/sylvie
~/.local/share/hermes-vps-backup/bin/python deploy/ubuntu24/hf_backup.py download \
  snapshots/hermes-YYYYMMDDTHHMMSSZ-XXXXXXXXXXXX.zip.gpg ~/hermes-restore.zip
```

فایل zip رمزگشایی‌شده حاوی اطلاعات حساس است. پیش از جایگزینی داده‌های موجود، Gateway و jobهای مشابه را متوقف و طبق مستندات `hermes import` از وضعیت فعلی بکاپ بگیرید. بازیابی نمونه:

```bash
sudo systemctl stop hermes-vps.service
cd ~/sylvie/hermes-agent
./scripts/run-in-hermes-env ./hermes import ~/hermes-restore.zip
sudo systemctl start hermes-vps.service
```

پس از بررسی، zip رمزگشایی‌شده را امن نگه دارید یا حذف کنید. بازیابی را ابتدا روی محیط آزمایشی تست کنید. کلیدهای خارجی، وابستگی‌ها، مدل‌های محلی، فایل‌های خارج از محدودهٔ بکاپ Hermes و سرویس‌های بیرونی لزوماً با بکاپ برنامه نصب یا بازیابی نمی‌شوند.

## محدودیت‌های قابلیت‌ها

این بسته کد اصلی را حذف یا بازنویسی نمی‌کند، ولی همهٔ قابلیت‌های اختیاری صرفاً با نصب VPS فعال نمی‌شوند. مدل‌ها، سرویس‌های جست‌وجو، تولید تصویر و صوت، مرورگر، پلاگین‌ها و پلتفرم‌های دیگر ممکن است نیازمند تنظیم، اعتبارنامه، وابستگی، GPU، منابع بیشتر یا هزینه باشند. روی سرور ۴ گیگابایتی نمی‌توان اجرای هم‌زمان یا موفقیت همهٔ مدل‌ها و ابزارهای سنگین را تضمین کرد. بکاپ Hugging Face جایگزین دیتابیس زنده یا تضمین دسترس‌پذیری سرویس نیست.
