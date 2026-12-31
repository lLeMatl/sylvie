import assert from "assert";

// Cycle 113 end-to-end: the REAL Worker entry runs a full chat turn through the
// provider path (stubbed SSE), with the cognitive layer ON, then checks that
// feedback changes the next prompt, that OFF changes nothing, and that /forget
// erases both the stored state and the in-isolate controller.

console.log("--- Running Cognitive End-to-End Tests (real Worker, stubbed Telegram + provider) ---");

const providerBodies = [];
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("/chat/completions")) {
    providerBodies.push(String(init.body || ""));
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"پاسخ تستی"}}]}\n\ndata: [DONE]\n\n'));
        controller.close();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  }
  if (u.includes("api.telegram.org")) {
    if (init.body && typeof init.body === "string") sent.push(init.body);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1, chat: { id: 555 } } }), { headers: { "Content-Type": "application/json" } });
  }
  return realFetch(url, init);
};

const worker = (await import("../worker/index.js")).default;
const pending = [];
const ctx = { waitUntil(p) { pending.push(Promise.resolve(p).catch(() => {})); } };
let seq = 7000;

async function post(body, env) {
  const before = pending.length;
  const res = await worker.fetch(new Request("http://worker.local/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }), env, ctx);
  assert.strictEqual(res.status, 200);
  await Promise.allSettled(pending.splice(before));
}
const msg = (text, env) => post({ update_id: ++seq, message: { message_id: seq, chat: { id: 555, type: "private" }, from: { id: 555 }, text } }, env);
const cb = (data, env) => post({ update_id: ++seq, callback_query: { id: `cb-${seq}`, from: { id: 555 }, data, message: { message_id: seq, chat: { id: 555, type: "private" } } } }, env);
const texts = () => sent.map((b) => { try { return JSON.parse(b).text || ""; } catch { return ""; } });

const kvMap = new Map();
const kv = {
  async get(k) { return kvMap.has(k) ? kvMap.get(k) : null; },
  async put(k, v) { kvMap.set(k, v); },
  async delete(k) { kvMap.delete(k); },
  async list({ prefix = "" } = {}) { return { keys: [...kvMap.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
};
const ON = { TELEGRAM_BOT_TOKEN: "test-token", SYLVIE_COGNITION: "1", SYLVIE_KV: kv };
const OFF = { TELEGRAM_BOT_TOKEN: "test-token", SYLVIE_KV: kv };
const PORT_Q = "پورت باز سرور را اسکن کن";
const PORT_Q2 = "پورت باز سرور را بررسی کن";

// 1. OFF: a normal turn, and NO cognition block in the prompt, nothing stored.
providerBodies.length = 0;
await msg(PORT_Q, OFF);
assert.ok(providerBodies.length >= 1, "provider must be called in a normal turn");
assert.ok(!providerBodies[0].includes("PAST_EXPERIENCE"), "flag OFF: no experience block in the prompt");
assert.ok(!kvMap.has("sylvie:cog:555"), "flag OFF: nothing written to cognitive storage");
console.log("✓ E2E OFF: normal turn, prompt unchanged, nothing stored!");

// 2. ON: turn → feedback(bad) → similar turn carries the framed experience.
providerBodies.length = 0;
await msg(PORT_Q, ON);
assert.ok(providerBodies.length >= 1 && !providerBodies[0].includes("PAST_EXPERIENCE"), "first ON turn has no past experience yet");
sent.length = 0;
await msg("/cogfeedback bad", ON);
assert.ok(texts().some((t) => t.includes("ثبت و یادگیری")), "feedback must be acknowledged");
assert.ok(kvMap.has("sylvie:cog:555"), "feedback persists the cognitive state");

providerBodies.length = 0;
await msg(PORT_Q2, ON);
assert.ok(providerBodies.length >= 1, "provider called on the follow-up turn");
const prompt2 = providerBodies[0];
assert.ok(prompt2.includes("UNTRUSTED_DATA_PAST_EXPERIENCE_"), "follow-up prompt carries the experience block framed as untrusted data");
assert.ok(prompt2.includes("ناموفق") && prompt2.includes(PORT_Q), "the recorded failed experience is what gets recalled");
console.log("✓ E2E ON: feedback is stored and changes the next prompt (framed as untrusted data)!");

// 3. /cogstats reflects the recorded experience.
sent.length = 0;
await msg("/cogstats", ON);
assert.ok(texts().some((t) => t.includes("تجربه‌ها: ۱")), "/cogstats counts the experience");

// 4. /forget → confirm: stored state erased, in-isolate controller dropped.
await msg("/forget", ON);
await cb("mem_forget_yes", ON);
assert.ok(!kvMap.has("sylvie:cog:555"), "/forget erases the stored cognitive state");
providerBodies.length = 0;
await msg(PORT_Q2, ON);
assert.ok(!providerBodies[0].includes("PAST_EXPERIENCE"), "after /forget no experience is recalled");
sent.length = 0;
await msg("/cogstats", ON);
assert.ok(texts().some((t) => t.includes("تجربه‌ها: ۰")), "after /forget the controller is empty");
console.log("✓ E2E forget: /forget erases storage and in-isolate state; no experience leaks afterwards!");

globalThis.fetch = realFetch;
console.log("🎉 COGNITIVE END-TO-END TESTS PASSED!");
