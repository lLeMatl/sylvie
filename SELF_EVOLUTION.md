# Self-Evolution Engine
Measure → Detect → Propose → Sandbox test → Compare baseline → Policy gate → Deploy → Monitor → Rollback

- `detect_weaknesses()`: شکست‌های تکراری، امتیاز پایین، ابزار کند، Provider ناپایدار.
- `propose_with_model()`: نیازمند API Key؛ `submit()` برای پیشنهاد دستی.
- **ممنوع:** تغییر tests/، evaluation/، self_evolution/، .github/.
- **تأیید مالک:** هر تغییر کد؛ فقط متن‌های docs و skills داخلی خودکار مجازند.
- تست پس از استقرار؛ شکست ← Rollback خودکار.

محدودیت‌ها: چرخه کامل هنوز خودکار زمان‌بندی نشده (فقط `selfcheck` هشدار می‌دهد)؛ رابط تلگرام/API برای deploy ندارد (از پایتون):
```python
from sylvie.config.settings import Settings
from sylvie.core.app import Sylvie
app = Sylvie(Settings.load()); e = app.evolution
pid = e.submit("title", {"sylvie/intelligence/news.py": new_source})
print(e.evaluate(pid)); e.deploy(pid, "me", "owner")  # ApprovalRequired → /approve → دوباره
```
نکته: در نصب systemd کد `/opt/sylvie` فقط‌خواندنی است؛ خودتکاملی را در محیط Development اجرا و از طریق Git منتشر کنید.
