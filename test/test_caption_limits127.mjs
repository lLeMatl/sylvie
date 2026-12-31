import assert from "assert";
import { buildBotCommands } from "../worker/skills.js";

// Cycle 127: Telegram media captions cap at 1024 chars after entities
// parsing. A long /draw prompt or QR payload used to make every
// sendPhoto attempt fail (400) and land on the error-link path even
// though the media itself was fine. Captions are now clamped at the
// choke points (sendPhoto / sendTelegramFileBytes / TTS fallback /
// draw caption). Also pins /doctor's native-menu headroom readout.

console.log("--- Running caption-limit + bot-menu headroom tests (Cycle 127) ---");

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
    return new Response(JSON.stringify({ ok: true, result: { message_id: 9001, photo: [{ file_id: "fid-1" }] } }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
};

const worker = (await import("../worker/index.js")).default;
const pending = [];
const ctx = { waitUntil(p) { pending.push(Promise.resolve(p).catch(() => {})); } };
const env = { TELEGRAM_BOT_TOKEN: "test-token", SYLVIE_OWNER_CHAT_ID: "555" };
let seq = 0;

async function send(text) {
  seq += 1;
  const req = new Request("http://worker.local/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      update_id: seq,
      message: { message_id: seq, chat: { id: 555, type: "private" }, from: { id: 555 }, text },
    }),
  });
  const res = await worker.fetch(req, env, ctx);
  assert.strictEqual(res.status, 200, `handler must answer 200 for ${text.slice(0, 30)}`);
  await Promise.allSettled(pending.splice(0));
}

function telegramBodies(method) {
  return calls
    .filter((c) => c.url.includes(`/${method}`))
    .map((c) => { try { return JSON.parse(c.init.body || "{}"); } catch { return {}; } });
}
const visibleLen = (html) => String(html || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").length;

// 1. Long /draw prompt: the sendPhoto caption must fit the 1024 cap.
calls.length = 0;
await send(`/draw ${"x".repeat(3000)}`);
{
  const photos = telegramBodies("sendPhoto");
  assert.ok(photos.length >= 1, "draw must attempt sendPhoto");
  for (const p of photos) {
    assert.ok(visibleLen(p.caption) <= 1024, `draw caption must fit 1024 visible chars (got ${visibleLen(p.caption)})`);
  }
  console.log("✓ long /draw prompt caption clamped to Telegram's 1024 cap!");
}

// 2. Long QR payload: caption clamped, photo still sent.
calls.length = 0;
await send(`/qr ${"q".repeat(3000)}`);
{
  const photos = telegramBodies("sendPhoto");
  assert.ok(photos.length >= 1, "qr must attempt sendPhoto");
  for (const p of photos) {
    assert.ok(visibleLen(p.caption) <= 1024, `qr caption must fit 1024 visible chars (got ${visibleLen(p.caption)})`);
  }
  console.log("✓ long QR payload caption clamped, photo still delivered!");
}

// 3. /doctor shows native bot-menu headroom against the 100 cap.
calls.length = 0;
await send("/doctor");
{
  const doc = telegramBodies("sendMessage").map((b) => String(b.text || "")).find((t) => t.includes("تشخیص سلامت")) || "";
  const expected = buildBotCommands().length;
  assert.ok(doc.includes(`دستورهای منوی بومی تلگرام: ${expected}/100`), `/doctor must show bot-menu headroom (expected ${expected}/100)`);
  console.log("✓ /doctor shows native bot-command headroom!");
}

console.log("✓ caption limits + bot-menu headroom verified (Cycle 127)!");
