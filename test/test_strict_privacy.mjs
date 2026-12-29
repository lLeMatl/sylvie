import assert from "assert";

// Cycle 107: fail-closed privacy boundary. These tests deliberately use
// synthetic values only; no credentials or real user data are involved.
const sec = await import("../worker/sylvie/security.js");
const {
  encryptText, decryptText, isPrivacyMode, isStrictPrivacyMode,
  privacyConfigurationErrors, sealStoreKey, storageAad, sealE2E, unsealE2E,
} = sec;

const strictEnv = {
  SYLVIE_PRIVACY_MODE: "strict",
  SYLVIE_DATA_KEY: "strict-test-data-key-0123456789abcdef",
  SYLVIE_E2E_KEY: "strict-test-bridge-key-0123456789abcdef",
  SYLVIE_AGENT_TOKEN: "strict-test-agent-token",
  TELEGRAM_BOT_TOKEN: "test-token",
  SYLVIE_OWNER_CHAT_ID: "555",
  SYLVIE_ALLOWED_CHAT_IDS: "555",
};

assert.strictEqual(isPrivacyMode(strictEnv), true);
assert.strictEqual(isStrictPrivacyMode(strictEnv), true);
assert.deepStrictEqual(privacyConfigurationErrors({ ...strictEnv, SYLVIE_DATA_KEY: "" }), [
  "SYLVIE_DATA_KEY is required in strict privacy mode",
]);
assert.deepStrictEqual(privacyConfigurationErrors({ ...strictEnv, SYLVIE_E2E_KEY: "" }), [
  "SYLVIE_E2E_KEY is required in strict privacy mode",
]);

const secret = "sensitive Persian test text ۱۰۷";
const sealed = await encryptText(strictEnv, secret, storageAad("sylvie:mem:555"));
assert.ok(sealed.startsWith("enc:v2:"));
assert.ok(!sealed.includes("sensitive"));
assert.strictEqual(await decryptText(strictEnv, sealed, storageAad("sylvie:mem:555")), secret);
assert.strictEqual(await decryptText(strictEnv, sealed, storageAad("sylvie:mem:556")), null, "AAD binds value to logical key");
assert.strictEqual(await decryptText(strictEnv, "legacy plaintext", ""), null, "strict mode never trusts legacy plaintext");
assert.strictEqual(await decryptText({ ...strictEnv, SYLVIE_DATA_KEY: "wrong-key" }, sealed, storageAad("sylvie:mem:555")), null);

const keyA = await sealStoreKey(strictEnv, "sylvie:mem:555");
const keyB = await sealStoreKey(strictEnv, "sylvie:mem:556");
assert.ok(keyA.startsWith("key:v2:"));
assert.ok(!keyA.includes("555") && !keyB.includes("556"));
assert.notStrictEqual(keyA, keyB);
assert.strictEqual(await sealStoreKey(strictEnv, "sylvie:mem:555"), keyA, "logical key mapping is deterministic");
assert.strictEqual(await sealStoreKey({ SYLVIE_DATA_KEY: strictEnv.SYLVIE_DATA_KEY }, "sylvie:agent:heartbeat"), "sylvie:agent:heartbeat", "non-sensitive compatibility keys stay stable");
console.log("✓ strict crypto: v2 AES-GCM, AAD, fail-closed legacy reads, sealed metadata keys!");

const workerModule = await import("../worker/index.js");
const worker = workerModule.default;
const { withStore } = workerModule;

// Both Durable Objects must use Cloudflare's runtime base. A plain relay
// class can pass a Node mock but fail a production WebSocket upgrade.
assert.strictEqual(
  Object.getPrototypeOf(workerModule.MtprotoRelayDO.prototype),
  Object.getPrototypeOf(workerModule.SylvieStore.prototype),
  "MTProto relay and persistent store must share the DurableObject runtime base",
);

// The exported relay binding is a separate entry point from the main
// Worker route. It must fail before opening a TCP/WebSocket connection.
{
  const relay = new workerModule.MtprotoRelayDO({}, { ...strictEnv, SYLVIE_AGENT_TOKEN: "strict-test-agent-token" });
  const res = await relay.fetch(new Request("https://worker.local/telegram/mtproto-relay?host=192.0.2.1&port=443", {
    headers: { Authorization: "Bearer strict-test-agent-token", Upgrade: "websocket" },
  }));
  assert.strictEqual(res.status, 403);
}

// Mode-switch regression: compatibility writes may leave a logical key or
// a v1 envelope behind. Strict reads must fail closed and remove those
// legacy copies instead of returning or retaining them.
{
  const legacy = new Map();
  const legacyReads = [];
  const rawKv = {
    async get(k) { legacyReads.push(k); return legacy.has(k) ? legacy.get(k) : null; },
    async put(k, v) { legacy.set(k, String(v)); return true; },
    async delete(k) { legacy.delete(k); },
  };
  const compatEnv = {
    ...strictEnv,
    SYLVIE_PRIVACY_MODE: "1",
    SYLVIE_STRICT_PRIVACY: "0",
    SYLVIE_KV: rawKv,
  };
  const compatStore = withStore(compatEnv).SYLVIE_KV;
  await compatStore.put("sylvie:mem:555", "legacy plaintext 107");
  // Put a raw legacy value as an older deployment would have written it.
  legacy.set("sylvie:mem:555", "legacy plaintext 107");
  legacy.set("sylvie:agent:heartbeat", "legacy heartbeat 107");
  const oldSealedKey = await sealStoreKey(compatEnv, "sylvie:knowledge:555");
  legacy.set(oldSealedKey, await encryptText(compatEnv, "legacy v1 107"));

  const strictStore = withStore({ ...strictEnv, SYLVIE_KV: rawKv }).SYLVIE_KV;
  assert.strictEqual(await strictStore.get("sylvie:mem:555"), null);
  assert.strictEqual(await strictStore.get("sylvie:agent:heartbeat"), null);
  assert.strictEqual(await strictStore.get("sylvie:knowledge:555"), null);
  assert.ok(!legacy.has("sylvie:mem:555"), "legacy logical memory key removed");
  assert.ok(!legacy.has("sylvie:agent:heartbeat"), "legacy logical heartbeat key removed");
  assert.ok(!legacy.has(oldSealedKey), "unreadable v1 sealed key removed");
  assert.ok(!legacyReads.includes("sylvie:mem:555"), "strict cleanup never reads the legacy plaintext value");
  assert.ok(!legacyReads.includes("sylvie:agent:heartbeat"), "strict cleanup never reads a legacy heartbeat");
  assert.ok(!legacyReads.includes(oldSealedKey), "strict cleanup never reads a legacy v1 sealed value");

  await strictStore.put("sylvie:mem:555", "new strict value 107");
  assert.ok(!legacy.has("sylvie:mem:555"), "strict put removes old logical key");
  const strictKey = await sealStoreKey(strictEnv, "sylvie:mem:555");
  assert.ok(legacy.get(strictKey)?.startsWith("enc:v2:"));
  assert.strictEqual(await strictStore.get("sylvie:mem:555"), "new strict value 107");
  await strictStore.delete("sylvie:mem:555");
  assert.ok(!legacy.has(strictKey));

  // Reusing an already-normalized env must not retain compatibility
  // behavior when strict mode is enabled on the next call.
  const compatWrapped = withStore(compatEnv);
  const upgraded = withStore({
    ...compatWrapped,
    SYLVIE_PRIVACY_MODE: "strict",
    SYLVIE_STRICT_PRIVACY: "1",
  });
  assert.strictEqual(upgraded.SYLVIE_KV.__sylvieStrict, true);
  assert.strictEqual(await upgraded.SYLVIE_KV.get("sylvie:mem:555"), null);
  assert.ok(!legacy.has("sylvie:mem:555"));

  const failClosed = withStore({ ...strictEnv, SYLVIE_DATA_KEY: "", SYLVIE_KV: rawKv }).SYLVIE_KV;
  assert.strictEqual(await failClosed.get("sylvie:mem:555"), null);
  await assert.rejects(() => failClosed.put("sylvie:mem:555", "must not be written"), /storage writes are disabled/);
}

// Compatibility-mode key pseudonyms must not make an old logical-key
// record survive a delete and reappear on the next read.
{
  const legacy = new Map([["sylvie:mem:555", "legacy plaintext 107"]]);
  const rawKv = {
    async get(k) { return legacy.has(k) ? legacy.get(k) : null; },
    async put(k, v) { legacy.set(k, String(v)); return true; },
    async delete(k) { legacy.delete(k); },
  };
  const compatStore = withStore({
    ...strictEnv, SYLVIE_PRIVACY_MODE: "1", SYLVIE_STRICT_PRIVACY: "0", SYLVIE_KV: rawKv,
  }).SYLVIE_KV;
  assert.strictEqual(await compatStore.get("sylvie:mem:555"), "legacy plaintext 107");
  await compatStore.delete("sylvie:mem:555");
  assert.ok(!legacy.has("sylvie:mem:555"), "compatibility delete removes the legacy logical key");
  assert.strictEqual(await compatStore.get("sylvie:mem:555"), null, "deleted legacy value cannot be resurrected");
}
console.log("✓ strict mode switch: legacy plaintext/v1 fail closed and logical keys are removed!");

const backing = new Map();
let storeAccesses = 0;
const kv = {
  async get(k) { storeAccesses += 1; return backing.has(k) ? backing.get(k) : null; },
  async put(k, v) { storeAccesses += 1; backing.set(k, String(v)); return true; },
  async delete(k) { storeAccesses += 1; backing.delete(k); },
};
const env = { ...strictEnv, SYLVIE_KV: kv };
const ctx = { waitUntil(p) { Promise.resolve(p).catch(() => {}); } };

// Direct module callers get the same fail-closed behavior as HTTP
// callers; they must not silently fall back to plaintext local maps.
{
  const { createMemoryStore, readQuarantineCount, getDiagSnapshot } = await import("../worker/sylvie/memory.js");
  const { createKnowledgeStore } = await import("../worker/sylvie/knowledge.js");
  const { loadChatDirectory, persistChatIdentities, observeChatIdentitiesMem } = await import("../worker/sylvie/identity.js");
  const { bindSelfHeal78, loadLedger78, noteFailure78, getSelfHealSnapshot78 } = await import("../worker/sylvie/selfheal.js");
  const memory = createMemoryStore(env);
  assert.strictEqual(await readQuarantineCount(env), 0, "strict mode does not expose historical quarantine counters");
  assert.deepStrictEqual(getDiagSnapshot(env), { isolateQuarantined: 0, recentErrors: [] });
  assert.strictEqual(await memory.remember("555", "user", "DO-NOT-STORE-MEMORY-107"), null);
  assert.deepStrictEqual(await memory.recall("555", "DO-NOT-STORE-MEMORY-107"), []);
  const knowledge = createKnowledgeStore(env);
  assert.deepStrictEqual(await knowledge.ingest("555", { text: "DO-NOT-STORE-KNOWLEDGE-107" }), { added: 0, duplicates: 0, chunks: 0, total: 0 });
  assert.deepStrictEqual(await knowledge.recall("555", "DO-NOT-STORE-KNOWLEDGE-107"), []);
  assert.deepStrictEqual(await loadChatDirectory(env, "555"), []);
  assert.strictEqual(await persistChatIdentities(env, "555", { directoryCandidates: [] }), false);
  assert.strictEqual(observeChatIdentitiesMem("555", { directoryCandidates: [] }, env), false);
  bindSelfHeal78(env);
  assert.strictEqual(noteFailure78("DO-NOT-STORE-LEDGER-107"), null);
  const ledger = await loadLedger78(env);
  assert.deepStrictEqual(ledger.sigs, {});
  const selfHeal = getSelfHealSnapshot78(env);
  assert.strictEqual(selfHeal.enabled, false);
  assert.strictEqual(selfHeal.sigCount, 0);
  assert.deepStrictEqual(selfHeal.lessons, []);
}

const auth = { Authorization: `Bearer ${env.SYLVIE_AGENT_TOKEN}`, "Content-Type": "application/json" };
const externalCalls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  externalCalls.push({ url: u, init });
  if (u.includes("api.telegram.org")) {
    return new Response(JSON.stringify({ ok: true, result: { message_id: 107001 } }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response("unexpected external request", { status: 599 });
};

// Missing mandatory secrets fail before any route can touch the store.
{
  const res = await worker.fetch(new Request("http://worker.local/health/live"), { ...env, SYLVIE_DATA_KEY: "" }, ctx);
  assert.strictEqual(res.status, 503);
  const incomplete = await res.json();
  assert.strictEqual(incomplete.error, "strict_privacy_configuration_incomplete");
  assert.strictEqual(incomplete.strictPrivacy, true, "preflight can identify strict mode even when configuration is incomplete");
}

let doAccesses = 0;
const doEnv = {
  ...env,
  SYLVIE_DO: {
    idFromName() { doAccesses += 1; return "sylvie-main"; },
    get() {
      doAccesses += 1;
      return { kvGet: async () => null, kvPut: async () => true, kvDelete: async () => true };
    },
  },
};
for (const path of ["/health/live", "/health"]) {
  const health = await worker.fetch(new Request(`http://worker.local${path}`), doEnv, ctx);
  assert.strictEqual(health.status, 200);
}
assert.strictEqual(doAccesses, 0, "strict health must not initialize a Durable Object");

// A plain poll is rejected; a sealed poll may carry only a minimal
// liveness heartbeat, never cron notes or userbot identity events.
{
  const plain = await worker.fetch(new Request("http://worker.local/agent/poll", {
    method: "POST", headers: auth, body: JSON.stringify({ version: "old-agent" }),
  }), env, ctx);
  assert.strictEqual(plain.status, 400);

  const sealedPoll = await sealE2E(env, {
    version: "strict-agent-test",
    uptimeSec: 42,
    strictPrivacy: true,
  });
  const res = await worker.fetch(new Request("http://worker.local/agent/poll", {
    method: "POST", headers: auth, body: JSON.stringify({ sealed: sealedPoll }),
  }), doEnv, ctx);
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.ok(body.sealedJob, "strict poll returns a sealed empty job envelope");
  assert.strictEqual(await unsealE2E(env, body.sealedJob), null);

  // Additional fields are rejected before they can become a side
  // channel, even when the sealed payload itself is authenticated.
  const sealedSensitivePoll = await sealE2E(env, {
    strictPrivacy: true,
    cronNotes: ["DO-NOT-PERSIST-CRON-107"],
    userbotEvents: [{ text: "DO-NOT-PERSIST-USERBOT-107" }],
  });
  const sensitiveRes = await worker.fetch(new Request("http://worker.local/agent/poll", {
    method: "POST", headers: auth, body: JSON.stringify({ sealed: sealedSensitivePoll }),
  }), doEnv, ctx);
  assert.strictEqual(sensitiveRes.status, 400);
  const extraEnvelopeRes = await worker.fetch(new Request("http://worker.local/agent/poll", {
    method: "POST", headers: auth,
    body: JSON.stringify({ sealed: sealedPoll, cronNotes: ["DO-NOT-PERSIST-ENVELOPE-107"] }),
  }), doEnv, ctx);
  assert.strictEqual(extraEnvelopeRes.status, 400);

  const raw = JSON.stringify([...backing]);
  assert.ok(!raw.includes("DO-NOT-PERSIST-CRON-107"));
  assert.ok(!raw.includes("DO-NOT-PERSIST-USERBOT-107"));
  assert.ok(!raw.includes("DO-NOT-PERSIST-ENVELOPE-107"));
  assert.strictEqual(backing.size, 0, "strict liveness must not write a heartbeat or any other record");
  assert.strictEqual(doAccesses, 0, "strict liveness must not initialize or access a Durable Object");
}

// Results and blobs are not accepted as a side channel around the
// disabled VPS execution plane.
{
  const result = await worker.fetch(new Request("http://worker.local/agent/result", {
    method: "POST", headers: auth,
    body: JSON.stringify({ jobId: "job-107", output: "DO-NOT-STORE-107" }),
  }), env, ctx);
  assert.strictEqual(result.status, 403);
  const blob = await worker.fetch(new Request("http://worker.local/agent/blob/blob-107", { headers: auth }), env, ctx);
  assert.strictEqual(blob.status, 403);
  assert.ok(!JSON.stringify([...backing]).includes("DO-NOT-STORE-107"));
}

// A normal Telegram webhook is refused before its plaintext body is
// parsed. There must be no Telegram response and no third-party fetch.
{
  externalCalls.length = 0;
  const res = await worker.fetch(new Request("http://worker.local/", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      update_id: 107001,
      message: { message_id: 107001, chat: { id: 555, type: "private" }, from: { id: 555 }, text: "private question 107" },
    }),
  }), env, ctx);
  assert.strictEqual(res.status, 403);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.strictEqual(externalCalls.length, 0, "strict webhook must not make any egress call");
}

assert.strictEqual(storeAccesses, 0, "no strict HTTP route may touch the raw KV binding");

// Deployment ordering is part of the privacy boundary, not just shell
// syntax: webhook removal/preflight must precede any Worker secret write.
{
  const { readFileSync } = await import("node:fs");
  const deploy = readFileSync(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
  const agentDeploy = readFileSync(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  const firstDelete = deploy.indexOf("delete_telegram_webhook()");
  const firstSecretWrite = deploy.indexOf("wrangler secret put TELEGRAM_BOT_TOKEN");
  assert.ok(firstDelete >= 0 && firstSecretWrite > firstDelete, "strict webhook deletion precedes Worker secret upload");
  assert.ok(deploy.includes("printf '%s' 'strict' | wrangler secret put SYLVIE_PRIVACY_MODE"), "strict mode is enforced after legacy secrets are uploaded");
  assert.ok(deploy.includes("strict privacy Worker is not healthy/strict"), "final health check requires strictPrivacy=true, not just HTTP 200");
  const strictPreflight = agentDeploy.indexOf("live Worker is not strict");
  const strictSecretWrite = agentDeploy.indexOf("wrangler secret put SYLVIE_DATA_KEY");
  assert.ok(strictPreflight >= 0 && strictSecretWrite > strictPreflight, "strict agent preflight precedes Worker secret rotation");
  assert.ok(agentDeploy.includes("if: always() && inputs.strict_privacy == true"), "final webhook check runs after earlier strict failures");
  assert.ok(deploy.includes("exit_strict_privacy:"), "standard recovery has an explicit operator input");
  assert.ok(deploy.includes("EXIT_STRICT_DEPLOY: ${{ inputs.exit_strict_privacy }}"), "recovery input reaches the deploy shell");
  assert.ok(deploy.includes("printf '%s' '0' | wrangler secret put SYLVIE_STRICT_PRIVACY"), "standard deploys clear the quarantine flag");
  assert.ok(deploy.includes("Telegram webhook registration verified"), "webhook registration is verified, not assumed from curl success");
  assert.ok(deploy.includes("live Worker is in strict quarantine"), "ordinary deploys refuse to silently leave a live strict worker");
  assert.ok(agentDeploy.includes("live Worker is not verified standard"), "standard agent preflight refuses a strict live Worker");
}
// A DO quota failure may fall back to the already-normalized KV store in
// compatibility mode, but it must never turn into a strict-mode plaintext
// fallback. The values here are synthetic and the DO error is public quota
// metadata, not user content.
{
  const values = new Map();
  let rawWrites = 0;
  let doCalls = 0;
  const quotaError = () => new Error("Exceeded allowed duration in Durable Objects free tier.");
  const rawKv = {
    async get(k) { return values.has(k) ? values.get(k) : null; },
    async put(k, v) { rawWrites += 1; values.set(k, String(v)); },
    async delete(k) { values.delete(k); },
  };
  const failingDo = {
    idFromName() { doCalls += 1; return "sylvie-main"; },
    get() {
      doCalls += 1;
      return {
        kvGet: async () => { doCalls += 1; throw quotaError(); },
        kvPut: async () => { doCalls += 1; throw quotaError(); },
        kvDelete: async () => { doCalls += 1; throw quotaError(); },
      };
    },
  };
  const compat = withStore({ SYLVIE_KV: rawKv, SYLVIE_DO: failingDo }).SYLVIE_KV;
  assert.strictEqual(await compat.put("sylvie:diag:quota-test", "sealed-test-value"), true);
  assert.strictEqual(rawWrites, 1, "failed DO write must use the real KV binding");
  assert.strictEqual(values.get("sylvie:diag:quota-test"), "sealed-test-value");
  assert.strictEqual(await compat.get("sylvie:diag:quota-test"), "sealed-test-value", "DO read failure must also read KV fallback");

  const strictStore = withStore({ ...strictEnv, SYLVIE_KV: rawKv, SYLVIE_DO: failingDo }).SYLVIE_KV;
  const doCallsBeforeStrict = doCalls;
  await strictStore.put("sylvie:diag:strict-quota-test", "must-be-encrypted");
  assert.strictEqual(doCalls, doCallsBeforeStrict, "strict mode must not call the failing DO adapter");
  const strictKey = await sealStoreKey(strictEnv, "sylvie:diag:strict-quota-test");
  assert.ok(values.get(strictKey)?.startsWith("enc:v2:"), "strict fallback must remain encrypted");
  assert.ok(![...values.values()].includes("must-be-encrypted"), "strict mode must never store plaintext");

  const failClosed = withStore({ ...strictEnv, SYLVIE_DATA_KEY: "", SYLVIE_KV: rawKv, SYLVIE_DO: failingDo }).SYLVIE_KV;
  const writesBeforeStrict = rawWrites;
  await assert.rejects(() => failClosed.put("sylvie:diag:quota-test", "must-not-write"), /strict privacy/);
  assert.strictEqual(rawWrites, writesBeforeStrict, "without a key strict mode must not write to raw KV");
}
console.log("✓ strict Worker boundary: sealed liveness, no heartbeat writes, no Telegram/VPS route side effects!");
console.log("🎉 ALL STRICT PRIVACY TESTS COMPLETED AND FULLY VERIFIED!");
