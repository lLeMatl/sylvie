import assert from "assert";
import { parseVoiceCommand } from "../worker/sylvie/voice.js";

// Cycle 123 (UX review): the speed range the user is told about must be the
// range the bot accepts (0.70..1.50). Before the fix, 1.8 was accepted and
// silently clamped to 1.5.
console.log("--- Running voice speed range tests ---");

for (const bad of ["0.6", "1.8", "2.5", "0"]) {
  const r = parseVoiceCommand("speed " + bad);
  assert.strictEqual(r.action, "error", `speed ${bad} must be rejected, got ${r.action}`);
  assert.ok(r.message.includes("0.7") && r.message.includes("1.5"), "error must state the real range");
}
for (const [good, want] of [["0.7", 0.7], ["1.5", 1.5], ["1.25", 1.25], ["1", 1]]) {
  const r = parseVoiceCommand("speed " + good);
  assert.strictEqual(r.action, "set", `speed ${good} must be accepted`);
  assert.strictEqual(r.pref.speed, want);
}

console.log("✅ voice speed range tests passed");
