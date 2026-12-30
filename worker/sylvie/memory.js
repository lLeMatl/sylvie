// Sylvie long-term memory for Cloudflare Workers.
//
// Port of the search semantics of Sylvie's Python MemoryManager
// (sylvie/memory/manager.py): entries carry term vectors and recall
// ranks by cosine similarity over normalized Persian-aware terms
// (see fastpath.js). Storage is pluggable:
//   - env.SYLVIE_KV (Cloudflare KV) when bound — persistent across
//     isolates and deploys (eventually consistent, like KV itself);
//   - an in-isolate Map otherwise — zero-config, lost on cold starts.
// Each scope (Telegram chat id) keeps the most recent MAX_PER_SCOPE
// entries.
//
// Cycle 108: the stored payload is gzip-packed (userdata.js) — the
// Cloudflare store holds `gz1:<base64>` instead of readable JSON, and
// legacy plaintext payloads still load. userdata.js owns the format
// and the purge/epoch reset; this module only reads and writes.

import { terms, termCounts, cosineCounts, normalize } from "./fastpath.js";
import { packUserData, unpackUserData } from "./userdata.js";

const MAX_PER_SCOPE = 200;
const MAX_TEXT_CHARS = 2000;
const MAX_LOCAL_SCOPES = 1000;
// Cycle 86: per-isolate parse cache for the KV-backed path — the
// knowledge store already caches for 30s (knowledge.js); recall() ran
// a full KV get + JSON.parse of up to 200 entries (~400 KB) on every
// single turn. KV is eventually consistent anyway, so a bounded 30s
// isolate cache changes nothing observable beyond that staleness.
const MEMORY_CACHE_TTL_MS = 30000;
const MAX_MEMORY_CACHE_SCOPES = 200;

// Shared in-isolate fallback storage (Workers isolates are ephemeral;
// the Map lives as long as the isolate does).
const local = new Map();
const memoryCache = new Map();

// Per-chat skill preference (the sticky skill chosen via buttons or
// /skill). Same storage rule as memory entries: KV when bound,
// otherwise the isolate-local map (bounded like the memory scopes).
const localSkills = new Map();
const MAX_LOCAL_SKILLS = 1000;

export function createMemoryStore(env = {}) {
  const kv = env && env.SYLVIE_KV ? env.SYLVIE_KV : null;
  const keyOf = (scope) => `sylvie:mem:${scope}`;

  async function load(scope) {
    const cacheKey = String(scope);
    const hit = memoryCache.get(cacheKey);
    if (hit && Date.now() - hit.ts < MEMORY_CACHE_TTL_MS) return hit.entries;
    if (kv) {
      try {
        const raw = await kv.get(keyOf(scope));
        if (raw) {
          // Cycle 108: compressed (`gz1:`) or legacy plaintext JSON.
          const parsed = await unpackUserData(raw);
          if (Array.isArray(parsed)) {
            // Refresh recency + evict the oldest cached scope beyond
            // the cap so a long-lived isolate cannot accumulate.
            memoryCache.delete(cacheKey);
            memoryCache.set(cacheKey, { entries: parsed, ts: Date.now() });
            while (memoryCache.size > MAX_MEMORY_CACHE_SCOPES) {
              memoryCache.delete(memoryCache.keys().next().value);
            }
            return parsed;
          }
          // Corrupt or wrong-shape payload: quarantine a copy, delete
          // the poisoned key, then fall back (self-repair, Cycle 14).
          await quarantineValue(env, keyOf(scope), raw);
        }
      } catch {
        // fall through to the in-isolate copy
      }
    }
    return local.get(scope) || [];
  }

  async function save(scope, entries) {
    const cacheKey = String(scope);
    const stored = entries.slice(-MAX_PER_SCOPE);
    // Refresh recency, then evict oldest scopes beyond the cap so a
    // long-lived isolate cannot accumulate unbounded per-chat copies.
    local.delete(scope);
    local.set(scope, stored);
    memoryCache.delete(cacheKey);
    memoryCache.set(cacheKey, { entries: stored, ts: Date.now() });
    while (memoryCache.size > MAX_MEMORY_CACHE_SCOPES) {
      memoryCache.delete(memoryCache.keys().next().value);
    }
    while (local.size > MAX_LOCAL_SCOPES) {
      const oldest = local.keys().next().value;
      if (oldest === scope) break;
      local.delete(oldest);
    }
    if (kv) {
      try {
        // Cycle 108: user data is stored compressed (Cloudflare-only).
        const packed = await packUserData(stored);
        await kv.put(keyOf(scope), packed ?? JSON.stringify(stored));
      } catch {
        // KV write failures must never break the conversation flow.
      }
    }
  }

  return {
    async remember(scope, role, text) {
      const clean = String(text ?? "").trim().slice(0, MAX_TEXT_CHARS);
      if (!clean) return null;
      const entry = {
        text: clean,
        role: role || "user",
        ts: Date.now(),
        counts: termCounts(terms(clean)),
      };
      const entries = await load(scope);
      // Refresh-in-place dedupe: re-stating the same fact updates its
      // recency instead of storing endless identical copies.
      const dupIdx = entries.findIndex((e) => e.role === entry.role && e.text === clean);
      if (dupIdx >= 0) entries.splice(dupIdx, 1);
      entries.push(entry);
      await save(scope, entries.slice(-MAX_PER_SCOPE));
      return entry;
    },

    async recall(scope, query, limit = 4) {
      const qCounts = termCounts(terms(query));
      if (!Object.keys(qCounts).length) return [];
      const entries = await load(scope);
      if (!entries.length) return [];
      const qNorm = normalize(query);
      return entries
        .map((e) => {
          let score = cosineCounts(qCounts, e.counts || {});
          // Exact-phrase overlap (after Persian-aware normalization)
          // is a much stronger signal than shared words alone.
          const eNorm = normalize(e.text || "");
          if (score > 0 && eNorm && qNorm && (qNorm.includes(eNorm) || eNorm.includes(qNorm))) {
            score *= 1.5;
          }
          return { ...e, score };
        })
        .filter((e) => e.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    },

    async list(scope, limit = 20) {
      const entries = await load(scope);
      return entries.slice(-limit);
    },

    async getSkill(scope) {
      const key = String(scope);
      if (kv) {
        try {
          const saved = await kv.get(`sylvie:pref:${key}:skill`);
          if (saved) return saved;
        } catch {
          // fall through to the in-isolate copy
        }
      }
      return localSkills.get(key) || null;
    },

    async setSkill(scope, skillId) {
      const key = String(scope);
      const value = String(skillId || "").trim().slice(0, 32);
      if (!value) return;
      localSkills.delete(key);
      localSkills.set(key, value);
      while (localSkills.size > MAX_LOCAL_SKILLS) {
        const oldest = localSkills.keys().next().value;
        if (oldest === key) break;
        localSkills.delete(oldest);
      }
      if (kv) {
        try { await kv.put(`sylvie:pref:${key}:skill`, value); } catch {}
      }
    },

    async clearSkill(scope) {
      const key = String(scope);
      localSkills.delete(key);
      if (kv) {
        try { await kv.delete(`sylvie:pref:${key}:skill`); } catch {}
      }
    },

    async clear(scope) {
      local.delete(scope);
      memoryCache.delete(String(scope));
      if (kv) {
        try {
          await kv.delete(keyOf(scope));
        } catch {
          // ignore — local state is already cleared
        }
      }
    },
  };
}

// Cycle 108: drop every in-isolate copy of user data. Called after a
// purge / epoch reset so a warm isolate cannot keep serving memory the
// store no longer holds (the 30s parse cache would otherwise leak it
// into a handful of turns).
export function resetLocalMemory() {
  local.clear();
  memoryCache.clear();
  localSkills.clear();
  quarantinedKeys.clear();
}

// ---------------------------------------------------------------------------
// Self-repair & diagnostics (Cycle 14)
//
// Stored JSON that fails to parse — or parses to the wrong shape — used
// to poison a scope forever: every load fell back silently and the
// corrupt KV value was retried on each turn. Now the first sighting
// quarantines the raw payload under `sylvie:quarantine:<key>:<ts>`
// (best-effort, payload preserved for forensics, never deleted
// without a copy), deletes the corrupt key so the next save starts
// clean, and bumps a persistent counter that /doctor reports. An
// isolate guard (and KV's 1-write/sec/key free-plan limit) keeps this
// from looping if deletes fail. Diagnostics record coarse codes only
// — never user content, never chat ids (namespace tag only).
const QUARANTINE_COUNTER_KEY = "sylvie:meta:quarantined-count";
const quarantinedKeys = new Set();
const MAX_QUARANTINE_TRACK = 500;
const diagErrors = [];
const MAX_DIAG_ERRORS = 20;
let isolateQuarantineCount = 0;

function diagKeyTag(key) {
  return String(key || "").split(":").slice(0, 2).join(":") || "unknown";
}

export function recordDiagError(code) {
  diagErrors.push({ code: String(code || "unknown").slice(0, 48), ts: Date.now() });
  while (diagErrors.length > MAX_DIAG_ERRORS) diagErrors.shift();
  // Cycle 78: feed the persistent self-heal ledger (decoupled via
  // dynamic import — selfheal statically imports this module).
  try { import("./selfheal.js").then((m) => m.noteFailure78(`diag:${code}`)).catch(() => {}); } catch {}
}

// Drop isolate-local diag entries for the given codes (used by the
// dispatcher's post-readback counter reset, Cycle 35).
export function clearDiagErrors(codes) {
  const drop = new Set((codes || []).map(String));
  for (let i = diagErrors.length - 1; i >= 0; i--) {
    if (drop.has(diagErrors[i].code)) diagErrors.splice(i, 1);
  }
}

export function getDiagSnapshot() {
  return {
    isolateQuarantined: isolateQuarantineCount,
    recentErrors: [...diagErrors].reverse(),
  };
}

export async function quarantineValue(env, key, rawValue) {
  const kv = env && env.SYLVIE_KV ? env.SYLVIE_KV : null;
  if (!kv || quarantinedKeys.has(key)) return false;
  quarantinedKeys.add(key);
  while (quarantinedKeys.size > MAX_QUARANTINE_TRACK) {
    quarantinedKeys.delete(quarantinedKeys.values().next().value);
  }
  isolateQuarantineCount += 1;
  recordDiagError(`kv_corrupt:${diagKeyTag(key)}`);
  try {
    // Cycle 59: quarantine keeps only a fingerprint (length + SHA-256),
    // never the raw payload — a corrupt value may still contain user
    // text, and an indefinite plaintext copy in KV defeats /forget.
    let fingerprint = `bytes:${String(rawValue).length}`;
    try {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(rawValue)));
      fingerprint += `:sha256:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    } catch {}
    await kv.put(`sylvie:quarantine:${key}:${Date.now()}`, fingerprint);
  } catch {}
  try { await kv.delete(key); } catch {}
  try {
    const cur = parseInt(await kv.get(QUARANTINE_COUNTER_KEY), 10);
    await kv.put(QUARANTINE_COUNTER_KEY, String((Number.isFinite(cur) ? cur : 0) + 1));
  } catch {}
  return true;
}

export async function readQuarantineCount(env) {
  const kv = env && env.SYLVIE_KV ? env.SYLVIE_KV : null;
  if (!kv) return isolateQuarantineCount;
  try {
    const v = parseInt(await kv.get(QUARANTINE_COUNTER_KEY), 10);
    return Number.isFinite(v) ? v : isolateQuarantineCount;
  } catch {
    return isolateQuarantineCount;
  }
}
