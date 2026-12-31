import assert from "assert";
import { buildHelpText, buildToolsMenuText } from "../worker/skills.js";

// Cycle 121: guests must not be shown commands their owner gate refuses.
// The owner view stays complete; each view has its own cache.
console.log("--- Running help/tools owner-view tests ---");

const ownerHelp = buildHelpText();
const guestHelp = buildHelpText({ ownerView: false });
const OWNER_ONLY = ["/term", "/vpsupdate", "/vpswrite", "/vpsfile", "/vpsresult", "/redevalpack", "/export", "/clear", "/selfrules", "/clearselfrules"];

for (const cmd of OWNER_ONLY) {
  assert.ok(ownerHelp.includes(cmd), `owner help must still list ${cmd}`);
  assert.ok(!guestHelp.includes(cmd), `guest help must not list owner-only ${cmd}`);
}
assert.ok(guestHelp.includes("/search"), "guest help keeps public commands");
assert.ok(guestHelp.includes("/help"), "guest help keeps /help");
assert.ok(guestHelp.length < ownerHelp.length, "guest view is the reduced view");
assert.ok(guestHelp.length <= 4096, `guest help must fit one Telegram message (got ${guestHelp.length})`);
assert.ok(guestHelp.includes("/free") && !guestHelp.includes("/vpsupdate"), "guest trailer drops /vpsupdate");
console.log("✓ guest /help hides owner-only commands; owner /help unchanged!");

// Separate caches: asking for the guest view must not change the owner view.
assert.strictEqual(buildHelpText(), ownerHelp, "owner view must be unchanged after a guest call");
assert.strictEqual(buildHelpText({ ownerView: false }), guestHelp, "guest view must be stable");

const ownerTools = buildToolsMenuText();
const guestTools = buildToolsMenuText({ ownerView: false });
assert.ok(ownerTools.includes("/term"), "owner tools menu lists /term");
assert.ok(!guestTools.includes("/term") && !guestTools.includes("/vpswrite"), "guest tools menu hides owner-only tools");
assert.ok(guestTools.includes("جعبه‌ابزار"), "guest tools menu still renders its title");
console.log("✓ guest tools menu hides owner-only tools; owner menu unchanged!");

console.log("✓ help/tools owner view verified (Cycle 121)!");
