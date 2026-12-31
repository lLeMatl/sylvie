// Cycle 108 — user-data storage policy for the Sylvie Worker.
//
// Owner directive (live request, 2026-12-29):
//   «تمام حافظهٔ سیلوی از کاربر‌ها را حذف/ریست کن؛ از این به بعد
//    اطلاعات کاربر فقط در دیتابیس کلادفلر و به‌صورت فشرده ذخیره شود
//    و روی VPS فقط آموزش‌ها (اسکیل/رسپی/پرسونا) بماند.»
//
// Three separate concerns live here so the rule is enforced in one
// place instead of being re-implemented per store:
//
//   1. COMPRESSION — every user-content payload (long-term memory,
//      learned knowledge, chat profiles) is stored in the Cloudflare
//      store as `gz1:<base64(gzip(json))>`. gzip via the runtime's
//      CompressionStream (no dependency, identical in Workers and in
//      the Node test harness). Reads accept the legacy plaintext JSON
//      form too, so a value written before this cycle can never break
//      a chat turn; the next write re-packs it.
//
//   2. ERASURE — purgeUserData() enumerates the store and deletes
//      every key in a user-data namespace. It works with the raw KV
//      binding and with the Durable-Object store adapter (both expose
//      list()); deletion always goes through kv.delete so the fused
//      DO+KV store drops the key from BOTH backends (a legacy KV
//      copy must never resurrect a purged memory).
//
//   3. ONE-SHOT RESET — ensureUserDataPolicy() compares the persisted
//      epoch marker with USER_DATA_EPOCH. Bumping the epoch (exactly
//      what a "wipe everything" request means) purges all user data
//      on the first request after deploy and then stamps the new
//      epoch. No manual step, no half-migrated leftovers.
//
// Small settings flags (chosen skill id, mode, voice speed) are NOT
// personal information — they stay plain strings so reads stay a
// single cheap get(); everything that can contain user text is
// compressed.

const PACK_PREFIX = "gz1:";
const B64_CHUNK = 0x8000;

// Current policy epoch. Bump it to wipe every stored user datum once
// (see ensureUserDataPolicy). History: 1 = encrypted-at-rest era,
// 2 = compressed + Cloudflare-only era (Cycle 108 full reset).
export const USER_DATA_EPOCH = 2;

export const EPOCH_KEY = "sylvie:meta:userdata-epoch";

// Namespaces that hold user information (never training material).
// Order matters only for reporting; every prefix is scanned.
export const USER_DATA_PREFIXES = [
  "sylvie:mem:",            // long-term memory entries per chat
  "sylvie:knowledge:",      // learned corpora (.pdf/doc/fetch ingests)
  "sylvie:pref:",           // per-chat sticky skill / preferences
  "sylvie:profile:",        // chat profile facts (compressed JSON)
  "sylvie:mode:",           // per-chat answer mode
  "sylvie:voice-pref:",     // per-chat voice speaker/speed
  "sylvie:presence:",       // last-seen presence per chat
  "sylvie:pending-tts:",    // queued voice payload for a chat
  "sylvie:dir:",            // participant directory (names + ids)
  "sylvie:sticky-registry:", "sylvie:sticky-guard:", "sylvie:sticky-bundled:",
  "sylvie:agent:result:",   // job results (may carry user command output)
  "sylvie:cog:",            // cognitive state: experience records + learned readout (Cycle 113)
];

// ---------------------------------------------------------------------------
// base64 helpers (Workers and Node both have btoa/atob; chunk the
// fromCharCode spread so a 256 KiB corpus cannot blow the call stack).
// ---------------------------------------------------------------------------
export function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += B64_CHUNK) {
    binary += String.fromCharCode.apply(null, view.subarray(i, i + B64_CHUNK));
  }
  return btoa(binary);
}

export function base64ToBytes(b64) {
  const binary = atob(String(b64 || ""));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function gzipAvailable() {
  return typeof CompressionStream === "function" && typeof DecompressionStream === "function";
}

// ---------------------------------------------------------------------------
// pack / unpack
// ---------------------------------------------------------------------------
// packUserData(value) -> "gz1:<b64>" | null (null = caller stores JSON).
export async function packUserData(value) {
  if (!gzipAvailable()) return null;
  const json = typeof value === "string" ? value : JSON.stringify(value);
  try {
    const raw = new TextEncoder().encode(json);
    const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"));
    const gz = new Uint8Array(await new Response(stream).arrayBuffer());
    return PACK_PREFIX + bytesToBase64(gz);
  } catch {
    return null;
  }
}

// unpackUserData(raw) -> parsed value | null (unreadable / corrupt).
// Legacy plaintext JSON is accepted transparently.
export async function unpackUserData(raw) {
  if (raw == null) return null;
  const text = String(raw);
  if (!text.startsWith(PACK_PREFIX)) {
    try { return JSON.parse(text); } catch { return null; }
  }
  if (!gzipAvailable()) return null;
  try {
    const gz = base64ToBytes(text.slice(PACK_PREFIX.length));
    const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"));
    const json = await new Response(stream).text();
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function isPackedUserData(raw) {
  return String(raw ?? "").startsWith(PACK_PREFIX);
}

// ---------------------------------------------------------------------------
// list / purge
// ---------------------------------------------------------------------------
// Enumerate a prefix across paginated stores (KV.list uses a cursor;
// the DO adapter returns the whole prefix in one page). Bounded so a
// runaway store can never hang a request.
export async function listStoreKeys(kv, prefix, { maxPages = 40 } = {}) {
  const keys = [];
  if (!kv || typeof kv.list !== "function") return keys;
  let cursor;
  for (let page = 0; page < maxPages; page++) {
    let res = null;
    try {
      res = await kv.list(cursor ? { prefix, cursor, limit: 1000 } : { prefix, limit: 1000 });
    } catch {
      break;
    }
    if (!res || !Array.isArray(res.keys)) break;
    for (const entry of res.keys) {
      const name = typeof entry === "string" ? entry : entry && entry.name;
      if (name) keys.push(name);
    }
    if (res.list_complete !== false) break;
    cursor = res.cursor;
    if (!cursor) break;
  }
  return keys;
}

// Delete every key under the user-data namespaces.
// Returns { supported, deleted, scanned, prefixes, failed }.
export async function purgeUserData(env, { prefixes = USER_DATA_PREFIXES } = {}) {
  const kv = env && env.SYLVIE_KV ? env.SYLVIE_KV : null;
  const out = { supported: Boolean(kv && typeof kv.list === "function"), deleted: 0, scanned: 0, prefixes: [], failed: 0 };
  if (!kv) return out;
  for (const prefix of prefixes) {
    const keys = await listStoreKeys(kv, prefix);
    out.scanned += keys.length;
    for (const key of keys) {
      try {
        await kv.delete(key);
        out.deleted += 1;
      } catch {
        out.failed += 1;
      }
    }
    out.prefixes.push({ prefix, keys: keys.length });
  }
  return out;
}

// Cheap "is there anything to erase?" probe: one list() per namespace,
// stopping at the first hit. Used by the epoch guard so a *fresh* store
// (brand-new deployment, or a test harness with an empty fake KV) is
// never mistaken for a legacy install that needs wiping.
export async function hasStoredUserData(env, { prefixes = USER_DATA_PREFIXES } = {}) {
  const kv = env && env.SYLVIE_KV ? env.SYLVIE_KV : null;
  if (!kv || typeof kv.list !== "function") return false;
  for (const prefix of prefixes) {
    const keys = await listStoreKeys(kv, prefix, { maxPages: 1 });
    if (keys.length) return true;
  }
  return false;
}

// Report what is currently stored (counts only — never content), so
// /doctor and /memoryreset can prove the policy is in force.
export async function userDataFootprint(env) {
  const kv = env && env.SYLVIE_KV ? env.SYLVIE_KV : null;
  const footprint = { supported: Boolean(kv && typeof kv.list === "function"), total: 0, byPrefix: {}, packed: 0, plaintext: 0, epoch: null };
  if (!kv) return footprint;
  try { footprint.epoch = parseInt(await kv.get(EPOCH_KEY), 10) || 0; } catch { footprint.epoch = 0; }
  for (const prefix of USER_DATA_PREFIXES) {
    const keys = await listStoreKeys(kv, prefix);
    if (!keys.length) continue;
    footprint.byPrefix[prefix] = keys.length;
    footprint.total += keys.length;
    // Sample up to 20 keys per prefix for the packed/plaintext split.
    for (const key of keys.slice(0, 20)) {
      try {
        const raw = await kv.get(key);
        if (raw == null) continue;
        if (isPackedUserData(raw)) footprint.packed += 1;
        else footprint.plaintext += 1;
      } catch {}
    }
  }
  return footprint;
}

// ---------------------------------------------------------------------------
// One-shot epoch reset
// ---------------------------------------------------------------------------
// Same-isolate memo: the check runs at most once per isolate boot, so
// a webhook burst cannot re-scan the store on every update.
let epochCheck = null;

export function ensureUserDataPolicy(env, { epoch = USER_DATA_EPOCH } = {}) {
  if (!epochCheck) {
    epochCheck = (async () => {
      const kv = env && env.SYLVIE_KV ? env.SYLVIE_KV : null;
      if (!kv) return { applied: false, reason: "no-store", epoch };
      let current = 0;
      try { current = parseInt(await kv.get(EPOCH_KEY), 10) || 0; } catch { current = 0; }
      if (current >= epoch) return { applied: false, reason: "up-to-date", epoch: current };
      // No marker means either (a) a legacy install that predates this
      // policy — the case the reset exists for — or (b) a brand-new /
      // empty store, where there is simply nothing to erase. Only (a)
      // purges; (b) is stamped as already clean. Deleting in (b) would
      // be a no-op anyway, but this keeps the cache reset (and a burst
      // of list calls) from running against an empty store.
      const legacy = await hasStoredUserData(env);
      const purged = legacy
        ? await purgeUserData(env)
        : { supported: true, deleted: 0, scanned: 0, prefixes: [], failed: 0 };
      let stamped = true;
      try { await kv.put(EPOCH_KEY, String(epoch)); } catch { stamped = false; }
      return {
        applied: legacy,
        reason: legacy ? "epoch-reset" : "empty-store-stamped",
        from: current,
        to: epoch,
        stamped,
        purged,
      };
    })().catch(() => ({ applied: false, reason: "error", epoch }));
  }
  return epochCheck;
}

// Test hook: forget the per-isolate memo (tests boot many "isolates"
// inside one process).
export function resetEpochCheckForTests() {
  epochCheck = null;
}
