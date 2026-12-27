# Memory Architecture
لایه‌ها: working, short_term, long_term, semantic, episodic, procedural, project, personality (گفتگوها در جدول messages؛ شخصیت‌ها در config/personas.json).

- FTS5 با نرمال‌سازی فارسی (ی/ک عربی، نیم‌فاصله، ارقام) و شکستن camelCase.
- Embedding اختیاری از API + ادغام رتبه‌ای (RRF). بدون آن بازیابی **لغوی** است، نه معنایی.
- تکرار با hash؛ یادگیری مجدد یک منبع فقط تغییرات را اضافه و قدیمی‌ها را superseded می‌کند.
- امتیاز = رتبه × (اهمیت و اطمینان). محتوای مشکوک: confidence ≤ 0.2.
- ایزوله‌سازی پروژه؛ فقط `global` مشترک است.
- حذف واقعی (secure_delete) با تأیید مالک.
- هنوز ندارد: تشخیص معنایی تناقض، Knowledge Graph کامل.
