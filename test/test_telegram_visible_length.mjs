import assert from "assert";
import { telegramVisibleLength, splitTelegramHtml } from "../worker/sylvie/telegram_html.js";

// Cycle 122: Telegram counts characters AFTER entity parsing. Tags are free and
// each entity is one character. Raw-HTML length over-counted and split
// messages Telegram would have accepted.
console.log("--- Running telegram visible-length tests ---");

assert.strictEqual(telegramVisibleLength("<b>a &amp; b</b> <code>x&lt;y</code> &quot;q&quot; &#39;z&#39; &#x41;"), 19);
assert.strictEqual(telegramVisibleLength("&amp;lt;"), 4, "&amp;lt; decodes to the 4 literal chars &lt; (&amp; is decoded last)");
assert.strictEqual(telegramVisibleLength(""), 0);
assert.strictEqual(telegramVisibleLength(undefined), 0);

// Tag-heavy text: raw HTML is much longer than what Telegram displays.
// 300 segments of "<code>" + 10 chars + "</code>": raw ~5100, visible 3000.
const tagHeavy = ("<code>" + "y".repeat(10) + "</code>").repeat(300);
assert.ok(tagHeavy.length > 4096, "raw HTML must exceed the old limit");
assert.strictEqual(telegramVisibleLength(tagHeavy), 3000);
assert.ok(telegramVisibleLength(tagHeavy) <= 4096, "must be sendable as one message");

// Entity-heavy text: each &amp; is 5 raw chars but 1 visible char.
const entityHeavy = "&amp;".repeat(1000);
assert.strictEqual(telegramVisibleLength(entityHeavy), 1000);

// Real overflow still splits, and every chunk is within the visible limit.
const big = "<b>" + "word ".repeat(1200) + "</b>";
assert.ok(telegramVisibleLength(big) > 4096);
const chunks = splitTelegramHtml(big, 4050);
assert.ok(chunks.length >= 2, "over-limit text must split");
for (const c of chunks) assert.ok(telegramVisibleLength(c) <= 4096, "chunk exceeds Telegram limit");

console.log("✅ telegram visible-length tests passed");
