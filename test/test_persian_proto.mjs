import assert from "assert";
import { normalizeFaText, prepareFaSpeechText } from "../worker/sylvie/persian.js";

// Cycle 122: Persian word tables are keyed by user words. A plain object made
// "constructor" become "function Object() { [native code] }" in the text that
// goes to TTS. The tables are now null-prototype objects.
console.log("--- Running Persian prototype-key tests ---");

const out1 = normalizeFaText("please use constructor and __proto__ now");
assert.ok(!/native code|\[object Object\]/.test(out1), "inherited members must not leak: " + out1);
assert.strictEqual(out1, "please use constructor and __proto__ now");

const out2 = prepareFaSpeechText("say constructor");
assert.strictEqual(out2, "say constructor");

// Real Persian behavior is unchanged (values captured from the pre-fix code).
assert.strictEqual(prepareFaSpeechText("سلام، ۱۲ درصد"), "سلام، دوازده درصد");
assert.strictEqual(prepareFaSpeechText("۱۲۳۴ نفر"), "هزار و دویست و سی و چهار نفر");

console.log("✅ Persian prototype-key tests passed");
