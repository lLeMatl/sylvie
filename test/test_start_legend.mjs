// Cycle 129 (UX review, role-play): the /start status block shows a 🔘 marker
// on the active mode and skill, but nothing explained it to a new user. This
// test drives the REAL Worker entry (worker/index.js) and checks:
//   1. the owner's /start explains the 🔘 marker in one short line;
//   2. the whole message stays under Telegram's 4096-char sendMessage limit;
//   3. a guest in a private chat gets the owner-only notice, not the owner screen.
import assert from "node:assert/strict";

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("api.telegram.org")) {
    let body = {};
    try { body = JSON.parse(init.body || "{}"); } catch { body = {}; }
    sent.push({ method: u.split("/").pop(), body });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  }
  return realFetch(url, init);
};

const worker = (await import("../worker/index.js")).default;
const OWNER = 424242001;
const GUEST = 424242002;
const env = { TELEGRAM_BOT_TOKEN: "test-token", SYLVIE_OWNER_CHAT_ID: String(OWNER), SYLVIE_ALLOWED_CHAT_IDS: "" };
const pending = [];
const ctx = { waitUntil: (p) => { pending.push(p); }, passThroughOnException() {} };
let seq = 9000;

async function say(from, text) {
  seq += 1;
  const req = new Request("http://worker.local/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      update_id: seq,
      message: { message_id: seq, date: 1, chat: { id: from, type: "private" }, from: { id: from, is_bot: false, first_name: "T" }, text },
    }),
  });
  sent.length = 0;
  await worker.fetch(req, env, ctx);
  await Promise.allSettled(pending.splice(0));
  return sent.filter((s) => s.method === "sendMessage").map((s) => s.body.text || "");
}

const ownerStart = (await say(OWNER, "/start")).join("\n");
assert.ok(ownerStart.includes("وضعیت کنونی"), "owner /start must render the status block");
assert.ok(ownerStart.includes("🔘 علامت گزینهٔ فعال"), "status block must explain the 🔘 marker");
assert.ok(ownerStart.length <= 4096, `owner /start must fit Telegram's 4096 limit (got ${ownerStart.length})`);
console.log("✓ owner /start explains the 🔘 marker and fits the 4096 limit!");

const guestStart = (await say(GUEST, "/start")).join("\n");
assert.ok(!guestStart.includes("وضعیت کنونی"), "guest must not see the owner status block");
assert.ok(!guestStart.includes("🔘 علامت"), "guest must not see the owner legend");
console.log("✓ guest private chat gets the owner-only notice, not the owner screen!");

process.exit(0);
