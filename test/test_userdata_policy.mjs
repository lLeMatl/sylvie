import assert from "assert";

// Cycle 108: user-data storage policy.
//
// Owner directive: all user information lives ONLY in the Cloudflare
// store and is stored COMPRESSED; the VPS keeps training material
// only. These tests lock the three pieces of that rule:
//   1. pack/unpack (gz1: gzip envelope) + legacy plaintext compat,
//   2. memory / knowledge / identity directories write compressed,
//   3. purge + epoch reset actually delete every user-data key, and
//      the auto-reset runs once per policy bump,
//   4. the VPS agent never seeds, keeps or accepts user-profile files.

console.log("--- Running User-Data Storage Policy Tests (Cycle 108) ---");

const ud = await import("../worker/sylvie/userdata.js");
const { createMemoryStore } = await import("../worker/sylvie/memory.js");
const { createKnowledgeStore } = await import("../worker/sylvie/knowledge.js");

// ---------------------------------------------------------------------------
// fake store: KV-shaped (get/put/delete/list with cursor pagination)
// ---------------------------------------------------------------------------
function makeKv(initial = {}) {
  const backing = new Map(Object.entries(initial));
  return {
    backing,
    async get(k) { return backing.has(k) ? backing.get(k) : null; },
    async put(k, v) { backing.set(k, v); },
    async delete(k) { backing.delete(k); },
    async list({ prefix = "", cursor, limit = 1000 } = {}) {
      const all = [...backing.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? all.indexOf(cursor) : 0;
      const slice = all.slice(start, start + limit);
      const next = start + limit < all.length ? all[start + limit] : null;
      return { keys: slice.map((name) => ({ name })), list_complete: !next, cursor: next || undefined };
    },
  };
}

// ---------------------------------------------------------------------------
// 1. pack / unpack
// ---------------------------------------------------------------------------
{
  const value = { entries: Array.from({ length: 40 }, (_, i) => ({ text: `یادداشت کاربر شمارهٔ ${i} دربارهٔ پروژهٔ سیلوی` })) };
  const packed = await ud.packUserData(value);
  assert.ok(packed && packed.startsWith("gz1:"), "packed payload carries the gz1 prefix");
  assert.ok(!packed.includes("یادداشت"), "packed payload is not readable text");
  const json = JSON.stringify(value);
  assert.ok(packed.length < json.length, `gzip must shrink repetitive user data (${packed.length} < ${json.length})`);
  assert.deepStrictEqual(await ud.unpackUserData(packed), value, "roundtrip restores the exact value");

  // legacy plaintext payloads still load (transparent migration)
  assert.deepStrictEqual(await ud.unpackUserData(json), value, "legacy plaintext JSON still parses");
  assert.strictEqual(await ud.unpackUserData("{not json"), null, "corrupt payload reads as null");
  assert.strictEqual(await ud.unpackUserData(null), null, "missing payload reads as null");
  assert.strictEqual(await ud.unpackUserData("gz1:AAAA"), null, "corrupt gzip reads as null (no throw)");
  assert.strictEqual(ud.isPackedUserData(packed), true);
  assert.strictEqual(ud.isPackedUserData(json), false);
  console.log("✓ gzip envelope round-trips, shrinks payloads, and reads legacy plaintext!");
}

// ---------------------------------------------------------------------------
// 2. stores write compressed user data into the Cloudflare store
// ---------------------------------------------------------------------------
{
  const kv = makeKv();
  const store = createMemoryStore({ SYLVIE_KV: kv });
  await store.remember(4242, "user", "نام من علی است و در فرانکفورت زندگی می‌کنم");
  const raw = kv.backing.get("sylvie:mem:4242");
  assert.ok(String(raw).startsWith("gz1:"), "memory entries are stored compressed");
  assert.ok(!String(raw).includes("فرانکفورت"), "stored memory holds no readable user text");
  const hits = await store.recall(4242, "فرانکفورت", 4);
  assert.ok(hits.length === 1 && hits[0].text.includes("فرانکفورت"), "compressed memory still recalls correctly");

  // legacy plaintext memory keeps working until its next write
  const { terms, termCounts } = await import("../worker/sylvie/fastpath.js");
  const legacyText = "حافظه قدیمی پایتون";
  kv.backing.set("sylvie:mem:legacy", JSON.stringify([{ text: legacyText, role: "user", ts: Date.now(), counts: termCounts(terms(legacyText)) }]));
  const legacyHits = await store.recall("legacy", "حافظه قدیمی", 4);
  assert.ok(legacyHits.length === 1, "legacy plaintext memory entry is still recalled");
  await store.remember("legacy", "user", "یک نکتهٔ تازه");
  assert.ok(String(kv.backing.get("sylvie:mem:legacy")).startsWith("gz1:"), "next write re-packs the scope compressed");
  console.log("✓ long-term memory is compressed at rest and still recalls (legacy compatible)!");
}
{
  const kv = makeKv();
  const know = createKnowledgeStore({ SYLVIE_KV: kv });
  await know.ingest("know-108", { text: "پروژهٔ سیلوی روی کلادفلر اجرا می‌شود و دیتابیس کاربران همان‌جاست.", source: "text" });
  const raw = kv.backing.get("sylvie:knowledge:know-108");
  assert.ok(String(raw).startsWith("gz1:"), "learned knowledge is stored compressed");
  assert.ok(!String(raw).includes("کلادفلر"), "stored corpus holds no readable user text");
  const hits = await know.recall("know-108", "دیتابیس کاربران کجاست؟");
  assert.ok(hits.length >= 1 && hits[0].text.includes("کلادفلر"), "compressed corpus still recalls");
  console.log("✓ learned knowledge is compressed at rest and still recalls!");
}
{
  const kv = makeKv();
  const { persistChatIdentities } = await import("../worker/sylvie/identity.js");
  const candidates = { directoryCandidates: [{ id: "555", name: "کاربر آزمون ۱۰۸", username: "tester108" }] };
  const saved = await persistChatIdentities({ SYLVIE_KV: kv }, String(-100900), candidates, true);
  assert.strictEqual(saved, true, "directory persists");
  const raw = kv.backing.get("sylvie:dir:v1:-100900");
  assert.ok(String(raw).startsWith("gz1:"), "participant directory is stored compressed");
  assert.ok(!String(raw).includes("کاربر آزمون"), "directory holds no readable names");
  const { unpackUserData } = ud;
  const parsed = await unpackUserData(raw);
  assert.ok(Array.isArray(parsed) && parsed.some((e) => e.id === "555"), "directory round-trips");
  console.log("✓ participant directories are compressed at rest (names are user data)!");
}

// ---------------------------------------------------------------------------
// 3. purge + epoch reset
// ---------------------------------------------------------------------------
{
  // purge across several namespaces, leaving settings/training keys alone
  const kv = makeKv({
    "sylvie:mem:1": "gz1:aa",
    "sylvie:mem:2": "gz1:bb",
    "sylvie:knowledge:1": "gz1:cc",
    "sylvie:pref:1:skill": "security",
    "sylvie:dir:v1:-100": "gz1:dd",
    "sylvie:agent:queue": "keep-me",
    "sylvie:owner:selfrules": "keep-me-too",
  });
  const report = await ud.purgeUserData({ SYLVIE_KV: kv });
  assert.strictEqual(report.supported, true, "store with list() supports purge");
  assert.strictEqual(report.deleted, 5, `all five user-data keys deleted (got ${report.deleted})`);
  for (const gone of ["sylvie:mem:1", "sylvie:mem:2", "sylvie:knowledge:1", "sylvie:pref:1:skill", "sylvie:dir:v1:-100"]) {
    assert.ok(!kv.backing.has(gone), `${gone} must be erased`);
  }
  for (const kept of ["sylvie:agent:queue", "sylvie:owner:selfrules"]) {
    assert.ok(kv.backing.has(kept), `${kept} (non user-data) must survive the reset`);
  }
  console.log("✓ purge erases every user-data namespace and nothing else!");
}
{
  // follow-up writes still land compressed after a purge
  const kv = makeKv();
  const { resetLocalMemory } = await import("../worker/sylvie/memory.js");
  const store = createMemoryStore({ SYLVIE_KV: kv });
  await store.remember("after", "user", "بعد از ریست، حافظه از صفر شروع می‌شود");
  assert.strictEqual((await store.list("after")).length, 1, "entry is visible before the reset");
  await ud.purgeUserData({ SYLVIE_KV: kv });
  resetLocalMemory();  // what the Worker does right after a purge
  assert.strictEqual((await store.list("after")).length, 0, "warm isolate copy is dropped by the cache reset");
  await store.remember("after", "user", "نوشتهٔ تازهٔ بعد از ریست");
  assert.ok(String(kv.backing.get("sylvie:mem:after")).startsWith("gz1:"), "post-reset writes stay compressed");
  console.log("✓ post-reset writes stay compressed!");
}
{
  // one-shot epoch reset: runs once, stamps the marker, wipes user data
  ud.resetEpochCheckForTests();
  const kv = makeKv({ "sylvie:mem:old": "gz1:zz", "sylvie:knowledge:old": "gz1:yy" });
  const env = { SYLVIE_KV: kv };
  const first = await ud.ensureUserDataPolicy(env);
  assert.strictEqual(first.applied, true, "first boot applies the reset");
  assert.strictEqual(first.reason, "epoch-reset");
  assert.strictEqual(first.purged.deleted, 2, "both stale user-data keys erased on boot");
  assert.strictEqual(await kv.get(ud.EPOCH_KEY), String(ud.USER_DATA_EPOCH), "epoch marker stamped");
  kv.backing.set("sylvie:mem:post", "gz1:post");
  const second = await ud.ensureUserDataPolicy(env);
  assert.strictEqual(second, first, "same isolate reuses the memoized result (no re-scan)");
  assert.ok(kv.backing.has("sylvie:mem:post"), "memoized guard must not purge again");
  ud.resetEpochCheckForTests();
  const third = await ud.ensureUserDataPolicy(env);
  assert.strictEqual(third.applied, false, "a fresh isolate sees the marker up-to-date");
  assert.strictEqual(third.reason, "up-to-date");

  // a new user-data key written after the reset is NOT wiped by the guard
  kv.backing.set("sylvie:mem:new", "gz1:new");
  ud.resetEpochCheckForTests();
  const fourth = await ud.ensureUserDataPolicy(env);
  assert.strictEqual(fourth.applied, false, "guard stays quiet once the epoch matches");
  assert.ok(kv.backing.has("sylvie:mem:new"), "memory written after the reset survives");
  console.log("✓ epoch guard wipes exactly once per policy bump and then stays out of the way!");
}
{
  // a brand-new (empty) store is stamped, never treated as "legacy data
  // to wipe" — that distinction keeps a fresh deployment from paying a
  // pointless purge + cache reset on its first request.
  ud.resetEpochCheckForTests();
  const kv = makeKv();
  const res = await ud.ensureUserDataPolicy({ SYLVIE_KV: kv });
  assert.strictEqual(res.applied, false, "empty store has nothing to erase");
  assert.strictEqual(res.reason, "empty-store-stamped");
  assert.strictEqual(res.stamped, true, "the marker is still written");
  assert.strictEqual(await kv.get(ud.EPOCH_KEY), String(ud.USER_DATA_EPOCH));
  assert.strictEqual(await ud.hasStoredUserData({ SYLVIE_KV: makeKv() }), false, "empty store detected");
  assert.strictEqual(await ud.hasStoredUserData({ SYLVIE_KV: makeKv({ "sylvie:mem:x": "gz1:y" }) }), true, "legacy store detected");
  console.log("✓ fresh stores are stamped; only legacy stores are wiped!");
}
{
  // footprint reports counts (and packed/plaintext split), never content
  ud.resetEpochCheckForTests();
  const kv = makeKv({
    [ud.EPOCH_KEY]: String(ud.USER_DATA_EPOCH),
    "sylvie:mem:a": "gz1:xx",
    "sylvie:mem:b": JSON.stringify([{ text: "legacy" }]),
    "sylvie:knowledge:a": "gz1:kk",
  });
  const fp = await ud.userDataFootprint({ SYLVIE_KV: kv });
  assert.strictEqual(fp.total, 3, "three user-data keys counted");
  assert.strictEqual(fp.epoch, ud.USER_DATA_EPOCH, "epoch reported");
  assert.strictEqual(fp.packed, 2, "packed keys counted");
  assert.strictEqual(fp.plaintext, 1, "legacy plaintext keys counted");
  assert.ok(JSON.stringify(fp).indexOf("legacy") === -1, "footprint never carries content");
  console.log("✓ footprint reports counts and epoch only!");
}
{
  // no store bound: purge/reset degrade honestly instead of throwing
  const report = await ud.purgeUserData({});
  assert.strictEqual(report.supported, false, "no store = unsupported purge");
  assert.strictEqual(report.deleted, 0);
  ud.resetEpochCheckForTests();
  const res = await ud.ensureUserDataPolicy({});
  assert.strictEqual(res.applied, false);
  assert.strictEqual(res.reason, "no-store");
  console.log("✓ store-less isolates degrade honestly (no throw, no false claim)!");
}

// ---------------------------------------------------------------------------
// 4. VPS agent: training-only workspace
// ---------------------------------------------------------------------------
{
  const { readFileSync } = await import("node:fs");
  const agentSrc = readFileSync(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(agentSrc.includes("USER_DATA_POLICY_VERSION"), "agent carries the user-data policy version");
  assert.ok(agentSrc.includes("purge_user_data_workspace"), "agent purges leftovers on startup");
  assert.ok(agentSrc.includes("is_user_data_path"), "agent refuses to write user-profile paths");
  assert.ok(!agentSrc.includes('"USER.md": "# User'), "USER.md is no longer seeded on the VPS");
  assert.ok(!agentSrc.includes('"memory/MEMORY.md":'), "memory/ is no longer seeded on the VPS");
  assert.ok(agentSrc.includes('"SOUL.md"'), "agent behavior (training) seed stays");
  assert.ok(agentSrc.includes('"skills"') || agentSrc.includes("/ \"skills\""), "skills still live on the VPS");
  // the memory skill tells the model the new rule
  const nano = await import("../worker/nano-skills.js");
  assert.ok(nano.NANO_SKILLS.memory.includes("ONLY in the Cloudflare store"), "memory skill points at the Cloudflare store");
  assert.ok(agentSrc.includes("ONLY in the Cloudflare store"), "agent seed matches the worker mirror");
  console.log("✓ VPS keeps training material only; user-profile files are purged and refused!");
}

console.log("🎉 USER-DATA STORAGE POLICY TESTS COMPLETED AND FULLY VERIFIED!");
