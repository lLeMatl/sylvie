# Architecture Decision Records
1. **Python stdlib-only core** — بدون زنجیره تأمین، مصرف کم (RSS اندازه‌گیری‌شده ≈28MB). بهای آن: FastAPI/Swagger UI نداریم؛ OpenAPI JSON تولید می‌شود.
2. **SQLite + FTS5** به جای Redis/Vector DB. برداری: ذخیره JSON و cosine در پایتون (برای چند هزار رکورد). `sqlite-vec` وقتی حجم رشد کند ارزیابی شود.
3. **Thread worker** (۲ عدد) به جای asyncio/Celery؛ کارها I/O-bound هستند.
4. **پروتکل ابزار متنی** (بلوک ```tool) تا مستقل از Provider باشد. Function-calling بومی در آینده.
5. **bubblewrap** برای Sandbox؛ بدون آن اجرای کد رد می‌شود.
6. **Rust** در این نسخه استفاده نشده؛ هنوز گلوگاه اندازه‌گیری‌شده‌ای وجود ندارد.
7. **agent-browser 0.45.1 + Lightpanda** — آزمایش واقعی شد؛ 0.27.0 ناسازگار بود.
