import assert from "assert";

// Cycle 126 integration: paginated /help + tools menu callbacks and
// the /term allowlist status flowing agent-poll -> heartbeat KV ->
// /doctor. Drives the real Worker entry with mocked Telegram fetch.

console.log("--- Running pagination + doctor term-allowlist tests (Cycle 126) ---");

const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  calls.push({ url: u, init });
  if (u.includes("/getChatMember") || u.includes("/getChatAdministrators")) {
    return new Response(JSON.stringify({ ok: true, result: { status: "member", is_member: true } }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  if (u.includes("api.telegram.org")) {
    return new Response(JSON.stringify({ ok: true, result: { message_id: 9001 } }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
};

const kvStore = new Map();
const fakeKv = {
  async get(key) { return kvStore.has(key) ? kvStore.get(key) : null; },
  async put(key, value) { kvStore.set(key, String(value)); },
  async delete(key) { kvStore.delete(key); },
};

const worker = (await import("../worker/index.js")).default;
const pending = [];
const ctx = { waitUntil(p) { pending.push(Promise.resolve(p).catch(() => {})); } };
const env = {
  TELEGRAM_BOT_TOKEN: "test-token",
  SYLVIE_OWNER_CHAT_ID: "555",
  SYLVIE_AGENT_TOKEN: "tok123",
  SYLVIE_KV: fakeKv,
};
let seq = 0;

async function drain() { await Promise.allSettled(pending.splice(0)); }

async function sendMessageAs(userId, text) {
  seq += 1;
  const req = new Request("http://worker.local/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      update_id: seq,
      message: { message_id: seq, chat: { id: userId, type: "private" }, from: { id: userId }, text },
    }),
  });
  const res = await worker.fetch(req, env, ctx);
  assert.strictEqual(res.status, 200, `handler must answer 200 for ${text}`);
  await drain();
}

async function sendCallbackAs(userId, data) {
  seq += 1;
  const req = new Request("http://worker.local/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      update_id: seq,
      callback_query: { id: `cb-${seq}`, from: { id: userId }, data, message: { message_id: seq, chat: { id: userId, type: "private" } } },
    }),
  });
  const res = await worker.fetch(req, env, ctx);
  assert.strictEqual(res.status, 200, `handler must answer 200 for callback ${data}`);
  await drain();
}

// Guests under the owner policy are turned away in private chat, so
// guest views are exercised in a group (chat -100777, speaker 777).
async function sendGroupMessageAs(userId, text) {
  seq += 1;
  const req = new Request("http://worker.local/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      update_id: seq,
      message: { message_id: seq, chat: { id: -100777, type: "supergroup" }, from: { id: userId }, text },
    }),
  });
  const res = await worker.fetch(req, env, ctx);
  assert.strictEqual(res.status, 200, `handler must answer 200 for group ${text}`);
  await drain();
}
async function sendGroupCallbackAs(userId, data) {
  seq += 1;
  const req = new Request("http://worker.local/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      update_id: seq,
      callback_query: { id: `cb-${seq}`, from: { id: userId }, data, message: { message_id: seq, chat: { id: -100777, type: "supergroup" } } },
    }),
  });
  const res = await worker.fetch(req, env, ctx);
  assert.strictEqual(res.status, 200, `handler must answer 200 for group callback ${data}`);
  await drain();
}

function telegramJsonBodies() {
  return calls
    .filter((c) => c.url.includes("api.telegram.org"))
    .map((c) => { try { return JSON.parse(c.init.body || "{}"); } catch { return {}; } });
}
function sentTexts() {
  return telegramJsonBodies().map((b) => String(b.text || "")).filter(Boolean);
}
function lastBodyWith(sub) {
  const bodies = telegramJsonBodies().filter((b) => String(b.text || "").includes(sub));
  return bodies[bodies.length - 1] || null;
}

// 1. Agent poll carries term-allowlist status ONLY ({on,count}):
//    malicious extra fields (command strings) must be dropped by
//    the Worker normalizer before the heartbeat hits KV.
{
  seq += 1;
  const req = new Request("http://worker.local/agent/poll", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer tok123" },
    body: JSON.stringify({
      version: "test-agent",
      termAllowlist: { on: true, count: 3, prefixes: ["rm -rf /"], secret: "leak-me-not" },
    }),
  });
  const res = await worker.fetch(req, env, ctx);
  assert.strictEqual(res.status, 200, "agent poll must be accepted");
  await drain();
  const stored = kvStore.get("sylvie:agent:heartbeat") || "";
  assert.ok(stored.includes('"termAllowlist":{"on":true,"count":3}'), `heartbeat KV must store normalized termAllowlist (got ${stored.slice(0, 200)})`);
  assert.ok(!stored.includes("rm -rf") && !stored.includes("leak-me-not"), "command strings must never reach the heartbeat KV record");
  console.log("✓ agent heartbeat stores termAllowlist status without command strings!");
}

// 2. /doctor surfaces the allowlist status from the heartbeat.
calls.length = 0;
await sendMessageAs(555, "/doctor");
{
  const doc = lastBodyWith("تشخیص سلامت")?.text || "";
  assert.ok(doc.includes("allowlist ترمینال /term"), "/doctor must show the term allowlist line");
  assert.ok(doc.includes("فعال (3 پیشوند)"), `/doctor must show active allowlist with count (got snippet: ${doc.slice(doc.indexOf("allowlist"), doc.indexOf("allowlist") + 120)})`);
  console.log("✓ /doctor shows active term allowlist!");
}

// 3. Flip the agent to allowlist OFF via a fresh poll; /doctor must
//    warn loudly (this state used to be invisible).
{
  seq += 1;
  const req = new Request("http://worker.local/agent/poll", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer tok123" },
    body: JSON.stringify({ version: "test-agent", termAllowlist: { on: false, count: 0 } }),
  });
  const res = await worker.fetch(req, env, ctx);
  assert.strictEqual(res.status, 200, "agent poll (off) must be accepted");
  await drain();
  const stored = kvStore.get("sylvie:agent:heartbeat") || "";
  assert.ok(stored.includes('"termAllowlist":{"on":false,"count":0}'), "heartbeat KV must reflect the off flip immediately (capability-class patch)");
}
calls.length = 0;
await sendMessageAs(555, "/doctor");
{
  const doc = lastBodyWith("تشخیص سلامت")?.text || "";
  assert.ok(doc.includes("خاموش — بدون محدودیت"), "/doctor must flag an unrestricted /term");
  assert.ok(doc.includes("SYLVIE_AGENT_TERM_ALLOWLIST"), "/doctor hint must name the env var to set");
  console.log("✓ /doctor warns when the agent /term allowlist is off!");
}

// 4. /help renders page 1 with pager buttons (not the legacy wall).
calls.length = 0;
await sendMessageAs(555, "/help");
{
  const body = lastBodyWith("راهنمای دستورات");
  assert.ok(body, "/help must send a message");
  assert.ok(String(body.text).includes("صفحهٔ ۱ از"), "/help must render page 1 header");
  assert.ok([...String(body.text)].length <= 4096, "help page must fit Telegram cap");
  const kb = JSON.stringify(body.reply_markup || {});
  assert.ok(kb.includes("help_p_1"), "help keyboard must carry the next-page button");
  assert.ok(kb.includes('"cmd_tools_menu"') && kb.includes('"cmd_main_menu"'), "help keyboard keeps navigation buttons");
  console.log("✓ /help renders paginated page 1 with pager!");
}

// 5. Pager callbacks edit in place; out-of-range clamps to last page.
calls.length = 0;
await sendCallbackAs(555, "help_p_1");
{
  const body = lastBodyWith("صفحهٔ ۲ از");
  assert.ok(body, "help_p_1 must edit to page 2");
  const kb = JSON.stringify(body.reply_markup || {});
  assert.ok(kb.includes("help_p_0") && kb.includes("help_p_2"), "page 2 pager must offer prev and next");
}
await sendCallbackAs(555, "help_p_99");
{
  const body = telegramJsonBodies().map((b) => String(b.text || "")).filter((t) => t.includes("صفحهٔ")).pop() || "";
  assert.ok(body.includes("صفحهٔ ۳ از"), `help_p_99 must clamp to the last page (got ${body.slice(0, 60)})`);
  console.log("✓ help pager callbacks navigate and clamp!");
}

// 6. Tools menu paginates too, keeping its functional buttons.
calls.length = 0;
await sendCallbackAs(555, "cmd_tools_menu");
{
  const body = lastBodyWith("جعبه‌ابزار");
  assert.ok(body, "tools menu must render");
  assert.ok(String(body.text).includes("صفحهٔ ۱ از"), "tools menu page 1 header");
  const kb = JSON.stringify(body.reply_markup || {});
  assert.ok(kb.includes("tools_p_1"), "tools keyboard must carry the next-page button");
  assert.ok(kb.includes('"tool_uuid"') && kb.includes('"cmd_main_menu"'), "tools keyboard keeps functional buttons");
}
await sendCallbackAs(555, "tools_p_2");
{
  const body = telegramJsonBodies().map((b) => String(b.text || "")).filter((t) => t.includes("جعبه‌ابزار")).pop() || "";
  assert.ok(body.includes("صفحهٔ ۳ از"), "tools_p_2 must land on the last tools page");
  assert.ok(body.includes("مهارت ثابت"), "last tools page carries the skill hint tail");
  console.log("✓ tools menu paginates with functional buttons intact!");
}

// 7. Guests get filtered pages through the same callbacks.
calls.length = 0;
await sendGroupMessageAs(777, "/help");
{
  const body = lastBodyWith("راهنمای دستورات");
  assert.ok(body && !String(body.text).includes("/export"), "guest help page 1 must hide owner-only /export");
}
await sendGroupCallbackAs(777, "help_p_2");
{
  const body = telegramJsonBodies().map((b) => String(b.text || "")).filter((t) => t.includes("صفحهٔ")).pop() || "";
  assert.ok(body.includes("صفحهٔ"), "guest pager must render a page");
  for (const cmd of ["/term", "/vpswrite", "/vpsresult", "/redevalpack"]) {
    assert.ok(!body.includes(cmd), `guest help page must not leak ${cmd}`);
  }
  console.log("✓ guest pagination keeps owner-only commands hidden!");
}

console.log("✓ pagination + doctor term-allowlist integration verified (Cycle 126)!");
