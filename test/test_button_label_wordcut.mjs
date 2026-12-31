import assert from "assert";
import { fitButtonLabel, applyResponsiveKeyboardLayout, measureVisualWidth } from "../worker/sylvie/keyboard.js";

// Cycle 123 (UI review): truncated button labels must not split a word. The
// bug showed in the real keyboard layout (an 11-row menu rendered
// "بررسی اخلاقی پا…" for "پاسخ‌ها"), so the test checks that path.
console.log("--- Running button label word-boundary tests ---");

const persian = "🔹 Ethics Guard — بررسی اخلاقی پاسخ‌ها و محتوای حساس";
const rows = [
  "🔘 محدودیت شدید", "🛡 محدودیت شدید", "✅ فعال‌سازی در پنل", persian,
  "🆔 آیدی تلگرام", "🚫 حذف از لیست", "🔙 بازگشت به فهرست", "⬅️ صفحه قبل", "➡️ صفحه بعد",
  "🔓 حالت پردازش: بدون محدودیت اخلاقی فعال شد", "🔍 جستجو",
].map((t, i) => [{ text: t, callback_data: "x_" + i }]);
const laid = applyResponsiveKeyboardLayout({ inline_keyboard: rows }, { surface: "private" });
const shown = laid.inline_keyboard.flat().map((b) => b.text);
const ethics = shown.find((t) => t.includes("Ethics Guard"));
assert.ok(ethics, "ethics row must still be present");
assert.ok(ethics.endsWith("…"), "must ellipsize: " + ethics);
assert.ok(!/پا…$|پا\s*…/.test(ethics), "must not leave a partial word: " + ethics);
assert.strictEqual(ethics, "🔹 Ethics Guard — بررسی اخلاقی…", "must cut at the word boundary");

// Direct call and a long single word still behave.
assert.strictEqual(fitButtonLabel(persian, 26), "🔹 Ethics Guard — بررسی اخلاقی…");
const longWord = fitButtonLabel("🔹 Supercalifragilisticexpialidocious rest", 20);
assert.ok(longWord.endsWith("…") && longWord.length > 10, "long single word must keep a useful prefix: " + longWord);
assert.ok(measureVisualWidth(fitButtonLabel(persian, 26)) <= 26);
assert.strictEqual(fitButtonLabel("🔄 اسکن مجدد", 14), "🔄 اسکن مجدد");

console.log("✅ button label word-boundary tests passed");
