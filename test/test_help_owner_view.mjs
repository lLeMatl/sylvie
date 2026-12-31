import assert from "assert";
import { buildHelpText, buildToolsMenuText, buildHelpPages, buildToolsMenuPages } from "../worker/skills.js";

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

// Cycle 126: paginated views. Runtime menus now render one page at
// a time (the legacy single text sat ~100 chars under Telegram's
// 4096 hard limit, so any catalog growth broke the menu). Every
// page must fit comfortably; owner/guest filtering applies per page.
{
  const cpLen = (s) => [...String(s)].length;
  for (const [name, fn] of [["help", buildHelpPages], ["tools", buildToolsMenuPages]]) {
    const ownerPages = fn({ ownerView: true });
    const guestPages = fn({ ownerView: false });
    assert.ok(ownerPages.length > 1 && guestPages.length > 1, `${name} must paginate (owner ${ownerPages.length}, guest ${guestPages.length})`);
    for (const [view, pages] of [["owner", ownerPages], ["guest", guestPages]]) {
      for (const [i, page] of pages.entries()) {
        assert.ok(cpLen(page) <= 4096, `${name} ${view} page ${i + 1} must fit Telegram cap (got ${cpLen(page)})`);
        assert.ok(page.includes(`صفحهٔ`), `${name} ${view} page ${i + 1} must carry its page header`);
      }
    }
    const ownerJoined = ownerPages.join("\n");
    const guestJoined = guestPages.join("\n");
    for (const cmd of OWNER_ONLY) {
      // /help lists every owner-only command; the tools group is a subset.
      if (name === "help") assert.ok(ownerJoined.includes(cmd), `owner ${name} pages must list ${cmd}`);
      assert.ok(!guestJoined.includes(cmd), `guest ${name} pages must not list owner-only ${cmd}`);
    }
    // opts.page mirrors the page builders and clamps out-of-range input.
    const builder = name === "help" ? buildHelpText : buildToolsMenuText;
    assert.strictEqual(builder({ ownerView: true, page: 1 }), ownerPages[1], `${name} opts.page=1 must return page 2`);
    assert.strictEqual(builder({ ownerView: true, page: 999 }), ownerPages[ownerPages.length - 1], `${name} opts.page must clamp above range`);
    assert.strictEqual(builder({ ownerView: false, page: -5 }), guestPages[0], `${name} opts.page must clamp below range`);
  }
  console.log("✓ paginated help/tools: every page fits, filtering + clamping correct (Cycle 126)!");
}

console.log("✓ help/tools owner view verified (Cycle 121)!");
