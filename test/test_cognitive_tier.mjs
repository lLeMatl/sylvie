// Cycle 129: turn tiering. Only important turns get the deep pass; trivial
// turns must stay cheap. Pure-function tests, no network.
import assert from "node:assert/strict";
import { classifyTurn, DEEP_MIN_CHARS } from "../worker/sylvie/cognitive/tier.js";

const cases = [
  ["", {}, "skip"],
  ["سلام", {}, "skip"],
  ["مرسی!", {}, "skip"],
  ["ok", {}, "skip"],
  ["/search arena", {}, "skip"],
  ["ساعت چنده؟", {}, "fast"],
  ["یه جوک بگو", {}, "fast"],
  ["این کد چرا خطا میده؟ لطفا بررسی کن", {}, "deep"],
  ["مقایسه کن بین دو راه حل", {}, "deep"],
  ["please debug this function", {}, "deep"],
  ["x".repeat(DEEP_MIN_CHARS), {}, "deep"],
  ["خوبه", { feedback: true }, "deep"],
  ["سلام", { explicitDeep: true }, "deep"],
  ["   ", {}, "skip"],
];

for (const [text, opts, want] of cases) {
  assert.equal(classifyTurn(text, opts), want, `classifyTurn(${JSON.stringify(text.slice(0, 30))}, ${JSON.stringify(opts)})`);
}
console.log(`✓ turn tiering: ${cases.length} cases (skip/fast/deep) match!`);
process.exit(0);
