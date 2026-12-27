# معماری
Modular Monolith در یک پروسه؛ ایجنت‌ها «منطقی» هستند (یک AgentSpec و یک Runtime مشترک).

```
Telegram ─┐                        ┌─ Agents (9) ── Tool Registry ── Sandbox / Browser / Files / Shell broker
REST API ─┼─ TaskManager ─ Orchestrator ─┤                  │
Scheduler ┘      │                 └─ Model Router ── Providers ──(اختیاری: Cloudflare Gateway)── اینترنت
                 └─ SQLite (WAL, FTS5): tasks · memory · skills · audit · metrics · schedules
             PermissionEngine و AuditLog در مسیر همه عملیات
```

## جریان یک وظیفه
1. ثبت در صف پایدار (`queued`).
2. دسته‌بند Naive Bayes ایجنت مناسب را انتخاب می‌کند.
3. حافظه مرتبط (به صورت داده غیرقابل‌اعتماد) و Skillهای تأییدشده به Context اضافه می‌شوند.
4. کار ساده: یک ایجنت. کار پیچیده: برنامه (حداکثر ۴ گام) ← اجرا ← بازبینی QA.
5. ابزارها از Registry با بررسی مجوز اجرا می‌شوند (حداکثر ۶ گام برای هر ایجنت).
6. نتیجه در حافظه تجربی ثبت و اطلاع‌رسانی می‌شود.

## افزودن قابلیت
- ایجنت جدید: یک `AgentSpec` در `sylvie/agents/registry.py`.
- ابزار جدید: یک `Tool` در `sylvie/tools/registry.py` (سطح مجوز الزامی).
- Provider جدید: زیرکلاس `Provider` یا یک سطر در `COMPATIBLE`.
- تغییر Schema: فایل `sylvie/database/migrations/002_*.sql`.

## قاعده وابستگی
`core/app.py` تنها محل سیم‌کشی است. ماژول‌ها وابستگی‌ها را از سازنده می‌گیرند و در تست قابل‌جایگزینی‌اند.
