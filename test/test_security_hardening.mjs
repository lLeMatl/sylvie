import assert from "assert";

// Cycle 59 security hardening tests: AES-256-GCM at-rest encryption
// through the real Worker store path, log scrubbing, privacy-mode
// refusals, and response hardening headers. Token-shaped fixtures
// are built by concatenation so the CI secret scan stays clean.

console.log("--- Running Security Hardening Tests (Cycle 59) ---");

const {
  encryptText, decryptText, scrubLogValue, timingSafeEqualStr,
  dataEncryptionEnabled, isPrivacyMode,
} = await import("../worker/sylvie/security.js");

// --- unit: encryption envelope -------------------------------------
const envKey = { SYLVIE_DATA_KEY: "unit-test-data-key-0123456789abcdef" };
const envKey2 = { SYLVIE_DATA_KEY: "different-key-0123456789abcdef01" };

const sealed = await encryptText(envKey, "حافظهٔ محرمانهٔ تست ۴۲");
assert.ok(sealed.startsWith("enc:v1:"), "sealed value carries the enc prefix");
assert.ok(!sealed.includes("محرمانه"), "ciphertext must not contain plaintext");
assert.strictEqual(await decryptText(envKey, sealed), "حافظهٔ محرمانهٔ تست ۴۲", "roundtrip restores plaintext");
assert.strictEqual(await decryptText(envKey2, sealed), null, "wrong key fails closed (null, not plaintext)");
assert.strictEqual(await decryptText({}, sealed), null, "sealed value without key fails closed");
assert.strictEqual(await decryptText(envKey, "legacy plaintext value"), "legacy plaintext value", "legacy plaintext passes through (migration)");
assert.strictEqual(await encryptText({}, "plain"), "plain", "no key configured = passthrough (back-compat)");
assert.strictEqual(dataEncryptionEnabled(envKey), true);
assert.strictEqual(dataEncryptionEnabled({}), false);
console.log("✓ AES-256-GCM envelope: roundtrip, wrong-key fail-closed, legacy passthrough!");

// --- unit: timing-safe compare --------------------------------------
assert.strictEqual(await timingSafeEqualStr("agent-token-123", "agent-token-123"), true);
assert.strictEqual(await timingSafeEqualStr("agent-token-123", "agent-token-124"), false);
assert.strictEqual(await timingSafeEqualStr("", "x"), false);
console.log("✓ timingSafeEqualStr matches only identical secrets!");

// --- unit: log scrubbing ---------------------------------------------
const botLike = "bot" + "123456789:" + "z".repeat(35);
const ghLike = "ghp_" + "A".repeat(24);
const skLike = "sk-" + "y".repeat(20);
const scrubbed = scrubLogValue(
  `POST https://api.telegram.org/${botLike}/sendMessage failed Authorization: Bearer ${ghLike} key=${skLike} url=https://x.test/?api_key=SECRETVALUE&q=private%20search%20words&prompt=hidden%20prompt&ok=1`,
);
assert.ok(!scrubbed.includes(botLike), "bot token scrubbed from logs");
assert.ok(!scrubbed.includes(ghLike), "github token scrubbed from logs");
assert.ok(!scrubbed.includes(skLike), "provider key scrubbed from logs");
assert.ok(!scrubbed.includes("SECRETVALUE"), "api_key query param scrubbed");
assert.ok(!scrubbed.includes("private%20search%20words"), "q= user-content param scrubbed");
assert.ok(!scrubbed.includes("hidden%20prompt"), "prompt= user-content param scrubbed");
assert.ok(scrubbed.includes("[REDACTED]"), "redaction marker present");
assert.strictEqual(scrubLogValue("plain log line"), "plain log line", "benign lines untouched");
console.log("✓ log scrubbing removes tokens and user-content URL parameters!");

// --- unit: privacy mode flag -----------------------------------------
assert.strictEqual(isPrivacyMode({ SYLVIE_PRIVACY_MODE: "1" }), true);
assert.strictEqual(isPrivacyMode({ SYLVIE_PRIVACY_MODE: "true" }), true);
assert.strictEqual(isPrivacyMode({ SYLVIE_PRIVACY_MODE: "0" }), false);
assert.strictEqual(isPrivacyMode({}), false);
console.log("✓ privacy-mode flag parsing!");

// --- integration: real Worker fetch path with a fake KV ---------------
const telegramCalls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  telegramCalls.push({ url: u, body: String(init.body || "") });
  if (u.includes("api.telegram.org")) {
    return new Response(JSON.stringify({ ok: true, result: { message_id: 7001 } }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response("not found", { status: 404 });
};

const worker = (await import("../worker/index.js")).default;
const pending = [];
const ctx = { waitUntil(p) { pending.push(Promise.resolve(p).catch(() => {})); } };

const backing = new Map();
const fakeKv = {
  async get(k) { return backing.has(k) ? backing.get(k) : null; },
  async put(k, v) { backing.set(k, String(v)); },
  async delete(k) { backing.delete(k); },
};
const envSecure = {
  TELEGRAM_BOT_TOKEN: "test-token",
  SYLVIE_KV: fakeKv,
  SYLVIE_DATA_KEY: "integration-data-key-0123456789abcd",
  SYLVIE_AGENT_TOKEN: "agent-token-integration-0123456789",
  SYLVIE_ALLOWED_CHAT_IDS: "555",
  SYLVIE_OWNER_CHAT_ID: "555",
  SYLVIE_PRIVACY_MODE: "1",
};
const authHeaders = { Authorization: `Bearer ${envSecure.SYLVIE_AGENT_TOKEN}`, "Content-Type": "application/json" };

// Agent poll -> heartbeat lands in the store sealed.
{
  const res = await worker.fetch(new Request("http://worker.local/agent/poll", {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ version: "9.9.9-sectest", skillsCount: 3 }),
  }), envSecure, ctx);
  assert.strictEqual(res.status, 200, "agent poll accepted");
  await res.json();
  const hbKey = [...backing.keys()].find((k) => k.includes("heartbeat"));
  assert.ok(hbKey, "heartbeat written to store");
  const storedHb = backing.get(hbKey);
  assert.ok(storedHb.startsWith("enc:v1:"), "heartbeat stored as ciphertext");
  assert.ok(!storedHb.includes("9.9.9-sectest"), "heartbeat plaintext (agent version) not at rest");
}

// Store probe through the wrapper proves put/get roundtrip.
{
  const res = await worker.fetch(new Request("http://worker.local/agent/status", {
    method: "GET", headers: authHeaders,
  }), envSecure, ctx);
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.storeWriteOk, true, "encrypted store probe roundtrips");
  assert.strictEqual(body.agentVersion, "9.9.9-sectest", "heartbeat decrypts back through the wrapper");
  for (const [k, v] of backing) {
    assert.ok(!String(v).includes("9.9.9-sectest"), `plaintext leaked at rest under ${k}`);
  }
}

// Agent result payload (terminal output) is sealed at rest.
{
  const res = await worker.fetch(new Request("http://worker.local/agent/result", {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ jobId: "job-sec59", ok: true, output: "SECRET-TERMINAL-OUTPUT-59" }),
  }), envSecure, ctx);
  assert.strictEqual(res.status, 200);
  const stored = backing.get("sylvie:agent:result:job-sec59");
  assert.ok(stored, "agent result persisted");
  assert.ok(stored.startsWith("enc:v1:"), "agent result stored as ciphertext");
  assert.ok(!stored.includes("SECRET-TERMINAL-OUTPUT-59"), "terminal output not readable at rest");
}
console.log("✓ Worker store path seals heartbeat + job output at rest (AES-256-GCM)!");

// --- integration: privacy mode refuses URL-leaking QR -----------------
{
  telegramCalls.length = 0;
  const before = pending.length;
  const res = await worker.fetch(new Request("http://worker.local/", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      update_id: 59001,
      message: { message_id: 59001, chat: { id: 555 }, text: "/qr https://example.com/secret-qr-path-59" },
    }),
  }), envSecure, ctx);
  assert.strictEqual(res.status, 200);
  await Promise.allSettled(pending.splice(before));
  const sentTexts = telegramCalls.filter((c) => c.url.includes("/sendMessage")).map((c) => c.body).join("\n");
  assert.ok(sentTexts.includes("حالت حریم خصوصی"), "privacy mode explains the QR refusal to the user");
  assert.ok(!telegramCalls.some((c) => c.url.includes("qrserver")), "no QR request ever leaves the Worker in privacy mode");
  assert.ok(!telegramCalls.some((c) => c.url.includes("secret-qr-path-59")), "QR content never appears in an outbound URL");
}
console.log("✓ privacy mode blocks third-party URL leaks (QR) with a clear refusal!");

// --- integration: hardening headers on every response ------------------
{
  const res = await worker.fetch(new Request("http://worker.local/health/live"), envSecure, ctx);
  assert.strictEqual(res.status, 200);
  const csp = res.headers.get("content-security-policy") || "";
  assert.ok(csp.includes("default-src 'none'"), "CSP deny-all present");
  assert.ok(csp.includes("frame-ancestors 'none'"), "CSP frame-ancestors none present");
  assert.ok((res.headers.get("permissions-policy") || "").includes("microphone=()"), "Permissions-Policy present");
  assert.ok((res.headers.get("strict-transport-security") || "").includes("max-age="), "HSTS present");
  assert.strictEqual(res.headers.get("x-frame-options"), "DENY");
  assert.strictEqual(res.headers.get("referrer-policy"), "no-referrer");
}
console.log("✓ response hardening headers (CSP, Permissions-Policy, HSTS) on API answers!");

console.log("🎉 ALL SECURITY HARDENING (CYCLE 59) TESTS COMPLETED AND FULLY VERIFIED!");
