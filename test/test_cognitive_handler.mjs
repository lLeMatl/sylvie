import assert from "assert";

// Cycle 113: drives the REAL Worker entry (worker/index.js) for the new
// cognitive commands. Telegram Bot API is stubbed; no network is touched.

console.log("--- Running Cognitive Handler Tests (real Worker entry, stubbed Telegram) ---");

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("api.telegram.org")) {
    if (init.body && typeof init.body === "string") sent.push(init.body);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1, chat: { id: 777 } } }), { headers: { "Content-Type": "application/json" } });
  }
  return realFetch(url, init);
};

const worker = (await import("../worker/index.js")).default;
const pending = [];
const ctx = { waitUntil(p) { pending.push(Promise.resolve(p).catch(() => {})); } };
let seq = 9000;

async function send(text, env) {
  seq += 1;
  const req = new Request("http://worker.local/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ update_id: seq, message: { message_id: seq, chat: { id: 777, type: "private" }, from: { id: 777 }, text } }),
  });
  const before = pending.length;
  const res = await worker.fetch(req, env, ctx);
  assert.strictEqual(res.status, 200, `handler must answer 200 for ${text}`);
  await Promise.allSettled(pending.splice(before));
}

const texts = () => sent.map((b) => { try { return JSON.parse(b).text || ""; } catch { return ""; } });

// 1. OFF by default: commands explain that the layer is disabled.
sent.length = 0;
const offEnv = { TELEGRAM_BOT_TOKEN: "test-token" };
await send("/cogstats", offEnv);
assert.ok(texts().some((t) => t.includes("روشن نیست")), "/cogstats must report disabled when SYLVIE_COGNITION is off");
sent.length = 0;
await send("/cogfeedback good", offEnv);
assert.ok(texts().some((t) => t.includes("روشن نیست")), "/cogfeedback must report disabled when off");
console.log("✓ Commands: /cogstats and /cogfeedback report 'disabled' by default!");

// 2. ON: feedback without a prior turn is refused; stats render.
const kvMap = new Map();
const kv = {
  async get(k) { return kvMap.has(k) ? kvMap.get(k) : null; },
  async put(k, v) { kvMap.set(k, v); },
  async delete(k) { kvMap.delete(k); },
  async list({ prefix = "" } = {}) { return { keys: [...kvMap.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
};
const onEnv = { TELEGRAM_BOT_TOKEN: "test-token", SYLVIE_COGNITION: "1", SYLVIE_KV: kv };
sent.length = 0;
await send("/cogfeedback good", onEnv);
assert.ok(texts().some((t) => t.includes("هنوز پاسخی برای بازخورد نیست")), "feedback with no prior turn must be refused honestly");
sent.length = 0;
await send("/cogfeedback", onEnv);
assert.ok(texts().some((t) => t.includes("استفاده")), "bare /cogfeedback must show usage");
sent.length = 0;
await send("/cogstats", onEnv);
assert.ok(texts().some((t) => t.includes("وضعیت لایهٔ شناختی") && t.includes("تجربه‌ها: 0")), "/cogstats renders the self-evaluation");
console.log("✓ Commands ON: honest refusal without a turn, usage text, and stats rendering!");

globalThis.fetch = realFetch;
console.log("🎉 COGNITIVE HANDLER TESTS PASSED!");
