import assert from "assert";
import { readFileSync } from "node:fs";

// Cycle 125: plain-Persian commands (no slash) must reach the same
// deterministic handlers as their slash forms, and local-state facts
// (memory contents, VPS status, bot version, member count) must never
// fall through to the LLM to be invented.
import { detectNaturalCommandIntent, detectSearchIntent } from "../worker/skills.js";
import { BOT_SELF_QUERY_SENTINEL } from "../worker/sylvie/identity.js";
import { OWNER_ONLY_REWRITE_RE } from "../worker/sylvie/access.js";

console.log("--- Running plain-Persian command tests (Cycle 125) ---");

const route = (phrase) => detectNaturalCommandIntent(phrase);

// ── 1. Compact-matching regression: cross-word fabrication ──────────
assert.strictEqual(route("قوانین مالک رو نشون بده")?.command, "/selfrules",
  "«قوانین مالک» must not fabricate «کرون» across word boundaries");
assert.strictEqual(route("مالک رو نشون بده"), null,
  "«مالک رو نشون» contains no command (former کرون false positive)");
assert.strictEqual(route("زمان بندی رو نشون بده")?.command, "/vpscron",
  "spaced «زمان بندی» still matches the scheduler via aligned compact");
assert.strictEqual(route("کارهای زمان‌بندی‌شده چیان؟")?.command, "/vpscron");
assert.strictEqual(route("کارهای زمان‌بندی‌شده چیان؟")?.args, "",
  "list ask must list, not forward leftover words as a schedule");

// ── 2. Info commands in plain Persian ───────────────────────────────
const infoRoutes = [
  ["راهنما رو نشون بده", "/help", ""],
  ["چه دستوراتی داری؟", "/help", ""],
  ["کمک کن", "/help", ""],
  ["مهارت‌هات رو بگو", "/skills", ""],
  ["چه کارهایی بلدی؟", "/skills", ""],
  ["حافظه‌م رو نشون بده", "/memory", ""],
  ["دانشت رو نشون بده", "/knowledge", ""],
  ["آمار شناختی رو بگو", "/cogstats", ""],
  ["وضعیت سرور مجازی رو بگو", "/vpsstatus", ""],
  ["سرور در دسترسه؟", "/vpsstatus", ""],
  ["سیلوی چه نسخه‌ایه؟", "/doctor", ""],
  ["نسخه بات چنده؟", "/doctor", ""],
  ["مدل الان چیه", "/status", ""],
  ["وضعیت مدل‌های فعال رو بگو", "/status", ""],
  ["تعداد اعضای گروه چنده؟", "/info", "گروه"],
  ["این پیام مال کیه؟", "/info", ""],
  ["این کاربر کیه؟", "/info", ""],
  ["رسپی‌ها رو بگو", "/recipes", ""],
  ["ابزارهای ایجنت رو نشون بده", "/vpstools", ""],
  ["فیدهای سایت رو لیست کن", "/vpsfeeds", ""],
  ["پلن‌های زمان‌بندی رو نشون بده", "/vpsplan", "list"],
  ["قوانین رفتاری مالک رو نشون بده", "/selfrules", ""],
  ["پیشنهادهای بهبود رو نشون بده", "/proposals", ""],
  ["ترمینال رو باز کن", "/term", ""],
];
for (const [phrase, cmd, args] of infoRoutes) {
  const hit = route(phrase);
  assert(hit && hit.command === cmd, `expected ${cmd} for «${phrase}», got ${JSON.stringify(hit)}`);
  assert.strictEqual(hit.args, args, `args for «${phrase}»`);
}

// ── 3. Argument commands in plain Persian ───────────────────────────
const argRoutes = [
  ["یاد بگیر: پایتخت فرانسه پاریس است", "/learn", "پایتخت فرانسه پاریس است"],
  ["پرامپت منو بهتر کن: بنویس یه مقاله", "/prompt", "بنویس یه مقاله"],
  ["این کوئری SQL رو بهینه کن: SELECT * FROM users", "/sql", "SELECT * FROM users"],
  ["یه جدول از این داده‌ها بساز: نام، سن، شهر", "/table", "نام، سن، شهر"],
  ["لحن این متن رو تحلیل کن: خیلی خوشحالم", "/sentiment", "خیلی خوشحالم"],
  ["تفاوت این دو متن رو بگو: متن الف|متن ب", "/diff", "متن الف VS متن ب"],
  ["یه فایل تو سرور بنویس: notes.txt سلام", "/vpswrite", "notes.txt\nسلام"],
  ["محتوای پی‌دی‌اف رو بکش بیرون: docs/a.pdf", "/vpspdf", "extract docs/a.pdf"],
  ["یه فید جدید اضافه کن: https://example.com/feed.xml", "/vpsfeeds", "add https://example.com/feed.xml"],
  ["نتیجه‌ی کار سرور job-m3abc1-x7q2w9 رو بیار", "/vpsresult", "job-m3abc1-x7q2w9"],
  ["رسپی بررسی ریسک انتشار رو اجرا کن", "/recipe", "release-risk-check"],
  ["یه گزارش تحقیق درباره هوش مصنوعی بنویس", "/recipe", "research-report هوش مصنوعی"],
  ["پیشنهاد شماره ۲ رو حذف کن", "/delpropose", "2"],
  ["قانون جدید بذار: همیشه کوتاه جواب بده", "/selfrule", "همیشه کوتاه جواب بده"],
  ["یه دستور تو ترمینال بزن: echo سلام", "/term", "echo سلام"],
  ["خودترمیمی رو اجرا کن", "/selfheal", "run"],
  ["بات رو تعمیر کن", "/selfheal", "run"],
  ["این متن رو انکود کن: سلام", "/base64", "سلام"],
  ["تو وب جستجو کن بیت کوین امروز", "/search", "بیت کوین امروز"],
  ["قیمت دلار رو سرچ کن", "/search", "قیمت دلار"],
  ["آخرین اخبار رو بگو", "/search", "آخرین اخبار ایران و جهان"],
];
for (const [phrase, cmd, args] of argRoutes) {
  const hit = route(phrase);
  assert(hit && hit.command === cmd, `expected ${cmd} for «${phrase}», got ${JSON.stringify(hit)}`);
  assert.strictEqual(hit.args, args, `args for «${phrase}»: got ${JSON.stringify(hit.args)}`);
}

// ── 4. Erase intents keep their distinct targets ────────────────────
assert.strictEqual(route("حافظه همه رو پاک کن")?.command, "/memoryreset");
assert.strictEqual(route("دانش یادگرفته‌شده رو پاک کن")?.command, "/forgetknowledge");
assert.strictEqual(route("حافظه منو پاک کن")?.command, "/forget");
assert.strictEqual(route("چت رو خالی کن")?.command, "/clear");
assert.strictEqual(route("فایل‌های روی سرور رو لیست کن")?.command, "/vpsls",
  "file listing must not become a generic /vps shell run");

// ── 5. Small expansions + bot-self regression ───────────────────────
assert.strictEqual(route("یه پسورد امن تولید کن")?.command, "/password");
assert.strictEqual(route("تاریخ رو بگو")?.command, "/time");
assert.strictEqual(route("سخن روز رو بگو")?.command, "/quote");
const botSelfHit = route("آیدی عددی تو چنده");
assert(botSelfHit && botSelfHit.command === "/id" && botSelfHit.args === BOT_SELF_QUERY_SENTINEL,
  `«آیدی عددی تو» must be the bot-self branch, got ${JSON.stringify(botSelfHit)}`);
assert.strictEqual(route("آیدی من چنده؟")?.args, "", "speaker ask untouched");

// ── 6. Precision negatives: concept/general text stays conversational ──
const negatives = [
  ["راهنمای سفر به شمال رو نشون بده", "/help"],
  ["یه مهارت جدید یادم بده", "/skills"],
  ["پرامپت چیست؟", "/prompt"],
  ["حافظه کامپیوترم رو نشون بده", "/memory"],
  ["تو چه مدلی هستی؟", "/status"],
  ["یه قانون جدید بذار: همیشه زود بخواب", "/selfrule"],
];
for (const [phrase, cmd] of negatives) {
  const hit = route(phrase);
  assert(!hit || hit.command !== cmd, `«${phrase}» must NOT route to ${cmd}, got ${JSON.stringify(hit)}`);
}
// Bare «یاد بگیر» is the learn-by-reply flow — never rewrite it to /learn.
assert.strictEqual(route("یاد بگیر"), null, "bare یاد بگیر stays with learn-by-reply");

// ── 7. Web-search detector (shared with inline queries) ─────────────
assert.strictEqual(detectSearchIntent("تو وب جستجو کن بیت کوین امروز"), "بیت کوین امروز");
assert.strictEqual(detectSearchIntent("قیمت دلار رو سرچ کن"), "قیمت دلار");
assert.strictEqual(detectSearchIntent("در اینترنت سرچ کن قیمت طلا"), "قیمت طلا");

// ── 8. Source locks for the dispatch-level fixes ────────────────────
const workerSrc = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
const selfHealBlock = workerSrc.match(/if \(text === "\/selfheal"[\s\S]*?sendSelfHealReport78/)?.[0] || "";
assert(selfHealBlock && !selfHealBlock.includes('"/learn"'),
  "bare /learn must not be aliased to self-heal (its usage reply was unreachable)");
assert(workerSrc.includes('if (text === "/learn")'), "/learn usage handler present");
assert(!workerSrc.includes('ubNaturalPv.command === "/id"'),
  "userbot-private natural dispatch must not whitelist only /id-family");
assert(workerSrc.includes("نسخهٔ ربات: ${RELEASE_VERSION}"),
  "bot version grounded in the AI prompt block");
assert(OWNER_ONLY_REWRITE_RE.test("/forget"), "guest /forget rewrite pre-refused");
assert(OWNER_ONLY_REWRITE_RE.test("/forgetknowledge"), "guest /forgetknowledge rewrite pre-refused");
assert(OWNER_ONLY_REWRITE_RE.test("/clear"), "guest /clear rewrite pre-refused");

console.log("✅ plain-Persian command tests passed");
