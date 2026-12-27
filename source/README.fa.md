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
```

اگر تغییری نداده باشیم `identical` می‌دهد؛ بعد از تغییرات محلی، خروجی `diff` دقیقاً
همان چیزی است که باید در PR بررسی شود. `MANIFEST.sha256` هم فهرست اثر انگشت هر
۲۳۹۲ فایل است و به‌عنوان شاهد دست‌نخورده‌بودن نسخه‌ی اولیه استفاده می‌شود.

## ساخت از همین سورس

```bash
cd source/zeroclaw
docker build -t zeroclaw:local .            # یا: docker build -f Dockerfile.debian -t zeroclaw:local-debian .

# و برای استقرار همین بیلد به‌جای ایمیج رسمی، در deploy/zeroclaw-telegram/docker-compose.yml
# بلوک build را از کامنت خارج کنید و image را کامنت کنید.
```

بیلد کامل Rust سنگین است (چند گیگ رم و دیسک، ده‌ها دقیقه). اگر VPS ضعیف است،
بیلد را روی ماشین خودت یا در GitHub Actions انجام بده و ایمیج را با
`docker save`/`docker load` منتقل کن، یا (پیشنهاد بهتر) یک workflow بیلد اضافه
کنیم که ایمیج را در GHCR پابلیش کند و VPS همان را pull کند.

## تغییر دادن کد

1. تغییر را در `source/zeroclaw/` بده.
2. `./source/verify.sh` را بزن و خروجی diff را در توضیح PR بگذار (این تنها راه
   ارجاع دقیق به «چه چیزی نسبت به بالادست عوض شده» است).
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
