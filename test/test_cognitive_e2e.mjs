import assert from "assert";

// Cycle 113 end-to-end: the REAL Worker entry runs a full chat turn through the
// provider path (stubbed SSE), with the cognitive layer ON, then checks that
// feedback changes the next prompt, that OFF changes nothing, and that /forget
// erases both the stored state and the in-isolate controller.

console.log("--- Running Cognitive End-to-End Tests (real Worker, stubbed Telegram + provider) ---");

const providerBodies = [];
let shortReply = false; // when true the provider answers briefly (no feedback buttons expected)
const sent = [];
let ownerPresentStub = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("/chat/completions")) {
    providerBodies.push(String(init.body || ""));
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(enc.encode(JSON.stringify({ choices: [{ delta: { content: (shortReply ? "کوتاه" : "پاسخ تستی کامل از مدل برای آزمون لایهٔ شناختی: این متن عمداً طولانی‌تر از صد و بیست نویسه است تا دکمه‌های بازخورد نمایش داده شوند و بتوانیم مسیر واقعی دکمه را آزمایش کنیم، نه فقط دستور متنی را.") } }] }).replace(/^/, "data: ") + "\n\ndata: [DONE]\n\n"));
        controller.close();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  }
  if (u.includes("api.telegram.org")) {
    if (init.body && typeof init.body === "string") sent.push(init.body);
    // Cycle 120: opt-in owner presence for group role-gate tests (default: absent).
    if (u.includes("/getChatMember") && ownerPresentStub) {
      return new Response(JSON.stringify({ ok: true, result: { status: "member", user: { id: 111 } } }), { headers: { "Content-Type": "application/json" } });
    }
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
// Cycle 119: press from another account (forwarded message scenario). Chat is the presser's own private chat.
const cbAs = (data, env, uid) => post({ update_id: ++seq, callback_query: { id: `cb-${seq}`, from: { id: uid }, data, message: { message_id: seq, chat: { id: uid, type: "private" } } } }, env);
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

// 5. One-tap feedback buttons (Cycle 113d): tagged with the turn id, stale presses refused.
const lastButtonId = (kind) => {
  const re = new RegExp(`cog_fb_${kind}:(\\d+)`, "g");
  let m, id = null;
  for (const b of sent) { re.lastIndex = 0; while ((m = re.exec(b))) id = m[1]; }
  return id;
};
sent.length = 0;
await msg(PORT_Q, ON);
const idA = lastButtonId("good") || lastButtonId("bad");
assert.ok(idA, "a private-chat reply must carry feedback buttons tagged with the turn id");
sent.length = 0;
await cb(`cog_fb_good:${idA}:555`, ON);
assert.ok(texts().some((t) => t.includes("ممنون")), "a fresh button press must be recorded");

await msg(PORT_Q2, ON);
const idB = lastButtonId("good") || lastButtonId("bad");
assert.notStrictEqual(idB, idA, "each turn gets a new id");
sent.length = 0;
await cb(`cog_fb_bad:${idA}:555`, ON);
assert.ok(texts().some((t) => t.includes("پاسخ قدیمی‌تر")), "a stale button must be refused, not scored onto the newer turn");
sent.length = 0;
await cb(`cog_fb_bad:${idB}:555`, ON);
assert.ok(texts().some((t) => t.includes("ممنون") || t.includes("برگشت")), "the current turn's button is applied");
// Cycle 119: a button is bound to its scope. A press from another account, or an
// unbound button from before this change, must be refused and must not score anything.
sent.length = 0;
await msg(PORT_Q2, ON);
const idC = lastButtonId("good") || lastButtonId("bad");
sent.length = 0;
await cbAs(`cog_fb_good:${idC}:555`, ON, 999);
assert.ok(texts().some((t) => t.includes("مربوط به حساب شما نیست")), "a press from another account must be refused");
sent.length = 0;
await cb(`cog_fb_good:${idC}`, ON);
assert.ok(texts().some((t) => t.includes("مربوط به حساب شما نیست")), "an unbound (legacy) button must be refused");
console.log("✓ E2E button ownership: foreign and unbound presses refused (Cycle 119)!");

// 4b. Cycle 120: callback role gate, in a GROUP where the owner is present (the
// only place a non-owner can reach these buttons: private chat is family-only).
// Forget confirmations and global owner callbacks must refuse a non-owner.
{
  const envOwner = { ...ON, SYLVIE_OWNER_CHAT_ID: "111" };
  const GROUP = -100777;
  const postGroup = (data, uid) => post({ update_id: ++seq, callback_query: { id: `cb-${seq}`, from: { id: uid }, data, message: { message_id: seq, chat: { id: GROUP, type: "supergroup", title: "g" } } } }, envOwner);
  ownerPresentStub = true;
  try {
    // Policy (test_access_policy 13f): forget confirmations stay owner-only in groups.
    sent.length = 0;
    await postGroup("know_forget_yes", 999);
    assert.ok(!texts().some((t) => t.includes("دانش یادگرفته‌شده پاک شد")), "a group member must not forget knowledge (owner-only policy)");
    assert.ok(texts().some((t) => t.includes("پدرم")), "know_forget_yes must refuse a non-owner with the owner-only toast");
    sent.length = 0;
    await postGroup("selfrules_clear_yes", 999);
    assert.ok(!texts().some((t) => t.includes("قوانین دائمی مالک پاک شد")), "a group member must not clear owner rules");
    assert.ok(texts().some((t) => t.includes("پدرم")), "selfrules_clear_yes must refuse a non-owner with the owner-only toast");
  } finally {
    ownerPresentStub = false;
  }
  console.log("✓ E2E role gate (group, owner present): owner-only policy held for forget and global callbacks (Cycle 120)!");
}
console.log("✓ E2E buttons: tagged per turn, fresh press recorded, stale press refused!");

// 5b. Short replies get NO feedback buttons (noise control).
shortReply = true;
sent.length = 0;
providerBodies.length = 0;
await msg("سلام", ON);
assert.ok(providerBodies.length >= 1, "the short turn must really reach the provider");
assert.strictEqual(lastButtonId("good") || lastButtonId("bad"), null, "a short reply must not show feedback buttons");
shortReply = false;
console.log("✓ E2E noise control: short replies show no feedback buttons!");

// 6. /cogrollback reports honestly.
sent.length = 0;
await msg("/cogrollback", ON);
assert.ok(texts().some((t) => t.includes("برگشت داده شد") || t.includes("چیزی برای برگشت نیست")), "/cogrollback must report the outcome");
sent.length = 0;
await msg("/cogrollback", OFF);
assert.ok(texts().some((t) => t.includes("روشن نیست")), "/cogrollback is off when the flag is off");
// 7. The feedback keyboard passes the vendored Bot API 10.5 validator.
{
  const { execFileSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  let markup = null;
  for (const b of sent) {
    try { const j = JSON.parse(b); if (j.reply_markup && String(JSON.stringify(j.reply_markup)).includes("cog_fb_")) markup = j.reply_markup; } catch {}
  }
  sent.length = 0;
  await msg(PORT_Q, ON);
  for (const b of sent) {
    try { const j = JSON.parse(b); if (j.reply_markup && String(JSON.stringify(j.reply_markup)).includes("cog_fb_")) markup = j.reply_markup; } catch {}
  }
  assert.ok(markup && markup.inline_keyboard, "feedback keyboard captured");
  const validator = fileURLToPath(new URL("../vendor/telegram-bot-ui/skills/telegram-bot-ui/scripts/validate_keyboard.py", import.meta.url));
  const out = execFileSync("python3", [validator, "--context", "private"], { input: JSON.stringify(markup), encoding: "utf8" });
  assert.ok(!out.split("\n").some((l) => l.startsWith("FAIL") || l.startsWith("ERROR")), `validator must accept the feedback keyboard: ${out}`);
  console.log("✓ E2E keyboard: feedback buttons pass the Bot API validator!");
}
console.log("✓ E2E rollback: /cogrollback reports applied / nothing-to-roll-back / disabled honestly!");

// 8. /learn → recalled as reference → /forgetknowledge removes it (Cycle 115).
sent.length = 0;
await msg("/learn رنگ مورد علاقهٔ کاربر سبز زمردی است و این موضوع در پروندهٔ او ثبت شده است", ON);
assert.ok(texts().some((t) => t.includes("یاد گرفتم")), "/learn must confirm the new knowledge");
assert.ok(texts().some((t) => t.includes("/forgetknowledge")), "/learn confirmation must say how to undo it (UX, Cycle 116)");
providerBodies.length = 0;
await msg("رنگ مورد علاقهٔ کاربر چیست؟", ON);
assert.ok(providerBodies.length >= 1, "provider called for the recall turn");
assert.ok(providerBodies[0].includes("[دانش یادگرفته‌شده]"), "learned knowledge must be recalled as a reference note");
assert.ok(providerBodies[0].includes("سبز زمردی"), "the learned fact itself must be in the recalled note");
console.log("✓ E2E learn: /learn knowledge is recalled as a reference note in the next prompt!");

sent.length = 0;
await msg("/forgetknowledge", ON);
await cb("know_forget_yes", ON);
providerBodies.length = 0;
await msg("رنگ مورد علاقهٔ کاربر چیست؟", ON);
assert.ok(!providerBodies[0].includes("[دانش یادگرفته‌شده]"), "/forgetknowledge must remove the learned-knowledge notes");
assert.ok(!providerBodies[0].includes("سبز زمردی"), "the learned fact must be gone from the prompt");
console.log("✓ E2E forgetknowledge: learned notes removed from storage and from the next prompt!");

globalThis.fetch = realFetch;
console.log("🎉 COGNITIVE END-TO-END TESTS PASSED!");
