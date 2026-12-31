import assert from "assert";

// Cycle 120: per-route auth for the VPS bridge endpoints that the security
// audit listed as unchecked. Each route must refuse a missing or wrong bearer
// token with 401, and must fail closed (503) when no agent token is configured.
// One positive control proves the token path is really accepted.

console.log("--- Running agent route auth tests (real Worker) ---");

const worker = (await import("../worker/index.js")).default;

const kvMap = new Map();
const kv = {
  async get(k) { return kvMap.has(k) ? kvMap.get(k) : null; },
  async put(k, v) { kvMap.set(k, v); },
  async delete(k) { kvMap.delete(k); },
  async list({ prefix = "" } = {}) { return { keys: [...kvMap.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
};
const TOKEN = "route-auth-test-token-0123456789";
const ENV = { TELEGRAM_BOT_TOKEN: "test-token", SYLVIE_KV: kv, SYLVIE_AGENT_TOKEN: TOKEN };
const NO_TOKEN_ENV = { TELEGRAM_BOT_TOKEN: "test-token", SYLVIE_KV: kv };

// route, method, body
const ROUTES = [
  { path: "/agent/status", method: "GET" },
  { path: "/agent/blob/some-blob-id", method: "GET" },
  { path: "/agent/diag/reset", method: "POST", body: {} },
  { path: "/telegram/userbot-events", method: "POST", body: { events: [] } },
  { path: "/agent/poll", method: "POST", body: {} },
  { path: "/agent/result", method: "POST", body: { jobId: "x", ok: true } },
];

async function hit(route, env, auth) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = auth;
  const init = { method: route.method, headers };
  if (route.body !== undefined) init.body = JSON.stringify(route.body);
  const res = await worker.fetch(new Request("http://worker.local" + route.path, init), env, { waitUntil() {} });
  return res.status;
}

for (const route of ROUTES) {
  const noAuth = await hit(route, ENV, null);
  assert.strictEqual(noAuth, 401, `${route.path}: no token must be 401, got ${noAuth}`);
  const wrong = await hit(route, ENV, "Bearer not-the-token");
  assert.strictEqual(wrong, 401, `${route.path}: wrong token must be 401, got ${wrong}`);
  const disabled = await hit(route, NO_TOKEN_ENV, "Bearer " + TOKEN);
  assert.strictEqual(disabled, 503, `${route.path}: no configured token must fail closed (503), got ${disabled}`);
  console.log(`✓ ${route.method} ${route.path}: 401 without/with wrong token, 503 when unconfigured`);
}

// Positive control: the right token must get past auth on the status route.
const ok = await hit(ROUTES[0], ENV, "Bearer " + TOKEN);
assert.strictEqual(ok, 200, `positive control: valid token on /agent/status must be 200, got ${ok}`);
console.log("✓ positive control: valid token accepted on /agent/status!");

// Cycle 121: a userbot health flip (dead update loop) must reach the stored
// heartbeat immediately, not after the 120 s throttle. Two polls in quick
// succession: the second must land in KV and show the dead loop.
{
  const ubBody = (stage, loopAlive, err) => ({ version: "1.47.0", userbot: { available: true, configured: true, loggedIn: true, stage, transport: "relay", meId: 4242, updatesSeen: 0, updateLoopAlive: loopAlive, updateLoopError: err, framesIn: 1, framesOut: 1, lastFrameAgeSec: 1 } });
  const poll = (body) => worker.fetch(new Request("http://worker.local/agent/poll", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + TOKEN }, body: JSON.stringify(body) }), ENV, { waitUntil() {} });
  await poll(ubBody("connected", true, null));
  await poll(ubBody("disconnected", false, "RuntimeError: db locked"));
  const stored = JSON.parse(kvMap.get("sylvie:agent:heartbeat") || "null");
  assert.ok(stored && stored.userbot, "heartbeat must be stored");
  assert.strictEqual(stored.userbot.updateLoopAlive, false, "dead update loop must reach KV at once (throttle bypass)");
  assert.strictEqual(stored.userbot.stage, "disconnected", "stage flip must reach KV at once");
  console.log("✓ userbot health flip bypasses the heartbeat throttle (Cycle 121)!");
}

console.log("✓ Agent route auth verified for all listed routes (Cycle 120)!");
