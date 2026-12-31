import assert from "assert";
import { isBalancedTelegramHtml, splitTelegramHtml, markdownToTelegramHtml } from "../worker/sylvie/telegram_html.js";

// Cycle 122 (ReDoS): tag regexes used "(\s[^>]*)?>", which rescans to the end
// of the text for every unclosed "<". Measured before the fix: 16 KB of "<a "
// took ~187 ms; the fixed "[^<>]*" form is linear (262 KB < 5 ms).
console.log("--- Running linear-time HTML tag tests ---");

const hostile = "<a ".repeat(90000) + "!"; // ~270 KB, no '>' at all
const t0 = Date.now();
isBalancedTelegramHtml(hostile);
splitTelegramHtml(hostile, 4050);
const elapsed = Date.now() - t0;
assert.ok(elapsed < 1000, `tag scanning must be linear; took ${elapsed} ms`);

// Normal tags still parse as before.
assert.strictEqual(isBalancedTelegramHtml('<b>x</b> <a href="https://example.com/a?b=1">l</a>'), true);
assert.strictEqual(isBalancedTelegramHtml("<b>x"), false);
assert.strictEqual(isBalancedTelegramHtml("<i><b>x</i></b>"), false);

// Markdown conversion output still splits into balanced chunks.
const md = "**bold** and [docs](https://example.com) and `code`\n\n".repeat(200);
const chunks = splitTelegramHtml(markdownToTelegramHtml(md), 1000);
assert.ok(chunks.length > 1, "long markdown must split");
for (const c of chunks) assert.ok(isBalancedTelegramHtml(c), "every chunk must be balanced HTML");

console.log("✅ linear-time HTML tag tests passed");
