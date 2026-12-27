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

import { terms, termCounts, cosineCounts, normalize } from "./fastpath.js";

const MAX_PER_SCOPE = 200;
const MAX_TEXT_CHARS = 2000;
const MAX_LOCAL_SCOPES = 1000;

// Shared in-isolate fallback storage (Workers isolates are ephemeral;
// the Map lives as long as the isolate does).
const local = new Map();

// Per-chat skill preference (the sticky skill chosen via buttons or
// /skill). Same storage rule as memory entries: KV when bound,
// otherwise the isolate-local map (bounded like the memory scopes).
const localSkills = new Map();
const MAX_LOCAL_SKILLS = 1000;

export function createMemoryStore(env = {}) {
  const kv = env && env.SYLVIE_KV ? env.SYLVIE_KV : null;
  const keyOf = (scope) => `sylvie:mem:${scope}`;

  async function load(scope) {
    if (kv) {
      try {
        const raw = await kv.get(keyOf(scope));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch {
        // fall through to the in-isolate copy
      }
    }
    return local.get(scope) || [];
  }

  async function save(scope, entries) {
    // Refresh recency, then evict oldest scopes beyond the cap so a
    // long-lived isolate cannot accumulate unbounded per-chat copies.
    local.delete(scope);
    local.set(scope, entries);
    while (local.size > MAX_LOCAL_SCOPES) {
      const oldest = local.keys().next().value;
      if (oldest === scope) break;
      local.delete(oldest);
    }
    if (kv) {
      try {
        await kv.put(keyOf(scope), JSON.stringify(entries));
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
