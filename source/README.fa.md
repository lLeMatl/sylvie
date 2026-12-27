# سورس ZeroClaw داخل این مخزن

کل درخت سورس ZeroClaw نسخه‌ی **`v0.9.1`** (کامیت `3dfe4a29`) در پوشه‌ی
`source/zeroclaw/` کپی شده است: ۲۳۹۲ فایل، ۸۶ مگابایت، بدون هیچ تغییری نسبت به
آرشیو رسمی همان تگ. این کار برای این است که بتوانیم کد را کم‌کم تغییر بدهیم و
دیفِ تغییرات نسبت به بالادست قابل بررسی بماند.

| مورد | مقدار |
| --- | --- |
| مخزن بالادست | https://github.com/zeroclaw-labs/zeroclaw |
| تگ / کامیت | `v0.9.1` / `3dfe4a2932fcca1ba14b29137ecfdab5639ba048` |
| آرشیو منبع | `https://codeload.github.com/zeroclaw-labs/zeroclaw/tar.gz/refs/tags/v0.9.1` |
| اثر انگشت آرشیو (SHA-256) | `7ad18f952ed474b90aa66484978da54676e95cfd39bc6fb79b758f63e4028bdf` |
| مجوز | Apache-2.0 OR MIT (`LICENSE-APACHE`، `LICENSE-MIT`، `NOTICE`) |

جزئیات کامل منبع، آنچه هست و آنچه نیست در [`UPSTREAM.md`](UPSTREAM.md) است.

## اعتبارسنجی

```bash
./source/verify.sh              # آرشیو همان تگ را می‌گیرد و با این درخت diff می‌کند
./source/verify.sh --manifest   # همه‌ی فایل‌ها را با MANIFEST.sha256 چک می‌کند
./source/verify.sh --drift      # فقط تغییرات محلی را فهرست می‌کند: A افزوده، M تغییر، D حذف
```

اگر تغییری نداده باشیم `identical` می‌دهد؛ بعد از تغییرات محلی، خروجی `diff` دقیقاً
همان چیزی است که باید در PR بررسی شود. `MANIFEST.sha256` هم فهرست اثر انگشت هر
۲۳۹۲ فایل است و به‌عنوان شاهد دست‌نخورده‌بودن نسخه‌ی اولیه استفاده می‌شود.

## ساخت و اجرای تغییرات (مسیر رسمی)

بیلد Rust این مخزن سنگین است (چند گیگ رم و دیسک، ده‌ها دقیقه)، پس روی VPS انجامش
نده و از GitHub Actions استفاده کن. دو workflow داری:

**۱. ساخت ایمیج از همین سورس** — `.github/workflows/build-zeroclaw.yml`
(Actions → *Build ZeroClaw image* → Run workflow). ایمیج را در GHCR پابلیش می‌کند:

```
ghcr.io/<owner>/sylvie-zeroclaw:sha-<commit>     یکی برای هر بیلد
ghcr.io/<owner>/sylvie-zeroclaw:source          تگ ثابت، آخرین بیلد
```

- فیلد `features` اختیاری است: خالی = همان مجموعه‌ای که بالادست منتشر می‌کند
  (کندتر، کم‌ریسک‌تر). برای بیلد سریع‌تر مثلاً
  `--no-default-features --features agent-runtime,gateway,channel-telegram`
  بده — کانال‌ها و ابزارهای دیگر از بیلد حذف می‌شوند.
- `push: false` یعنی فقط بیلد و اسموک‌تست (`docker run … --version`) بدون پابلیش.

**۲. استقرار همان ایمیج** — Actions → *Deploy ZeroClaw* → Run workflow با

```
image_repo = ghcr.io/<owner>/sylvie-zeroclaw
image_tag  = sha-<commit>
```

ورک‌فلوی استقرار توکن کوتاه‌عمر همان ران را (در صورت نیاز) برای pull از GHCR به
سرور می‌دهد و بعد از pull پاک می‌کند. اگر این دو ورودی خالی بمانند، استقرار به
همان ایمیج رسمی `ghcr.io/zeroclaw-labs/zeroclaw:v0.9.1` برمی‌گردد.

بیلد محلی هم ممکن است اگر ماشین قوی داری:

```bash
docker build -t zeroclaw:local source/zeroclaw          # target پیش‌فرض release است
docker build --target dev -t zeroclaw:local-dev source/zeroclaw   # نسخه‌ی debian با shell
```

## CI چه چیزی را نگه می‌دارد؟

`.github/workflows/ci.yml` روی هر PR و روی `main`:

- تست‌های واحد Worker رله (`deploy/zeroclaw-telegram/proxy/test/*.mjs`).
- گزارش «انحراف» این درخت نسبت به نسخه‌ی دست‌نخورده (خروجی `verify.sh --drift` در
  خلاصه‌ی ران) — به‌عمد **fail نمی‌کند**، چون تغییر دادن کد هدف ماست؛ فقط مستند
  می‌کند که چه چیزی نسبت به `v0.9.1` عوض شده.
- صحت YAML همه‌ی workflowها و `bash -n` روی همه‌ی بلوک‌های `run:`، و معتبر بودن
  `docker-compose.yml`.

## تغییر دادن کد

1. تغییر را در `source/zeroclaw/` بده.
2. `./source/verify.sh --drift` را بزن و خروجی‌اش را در توضیح PR بگذار (فهرست
   دقیق A/M/D نسبت به `v0.9.1`؛ همین در CI هم به‌صورت خلاصه‌ی ران تولید می‌شود).
3. اگر تغییر مال خودِ بالادست است، بهتر است patch را جدا نگه داریم تا ارتقای نسخه
   ساده بماند.
4. `MANIFEST.sha256` را **بازتولید نکن** تا وقتی که واقعاً نسخه‌ی بالادست را
   عوض کرده‌ایم؛ همان فایل شاهد نسخه‌ی دست‌نخورده است.

## ارتقا به نسخه‌ی جدیدتر

```bash
NEW=v0.9.2
curl -fsSL -o /tmp/zc.tar.gz "https://codeload.github.com/zeroclaw-labs/zeroclaw/tar.gz/refs/tags/$NEW"
sha256sum /tmp/zc.tar.gz                     # این را در UPSTREAM.md بگذار
rm -rf source/zeroclaw && tar xzf /tmp/zc.tar.gz -C /tmp
cp -a /tmp/zeroclaw-${NEW#v} source/zeroclaw
# سپس UPSTREAM.md، verify.sh (TAG/COMMIT/ARCHIVE_SHA256) و MANIFEST.sha256 را به‌روز کن
```

## محدودیت‌ها

- زیرشاخه‌ی `docs/book/po` در بالادست **ساب‌ماژول** است و در آرشیو تگ نمی‌آید؛
  فقط برای بازسازی مستندات لازم است (دستور گرفتنش در `UPSTREAM.md`).
- ۸۶ مگابایت به هر clone اضافه می‌کند. اگر روزی این حجم مهم شد، راه‌حل جایگزین
  ساب‌ماژول یا آرشیو در رجیستری است، نه حذف بی‌دلیل فایل‌ها.
- این کپی مجوز Apache-2.0/MIT را تغییر نمی‌دهد: فایل‌های `LICENSE-*` و `NOTICE`
  باید حفظ شوند و در توزیع بیلدِ تغییریافته، ذکر شود که نسخه‌ی اصلاح‌شده است.
