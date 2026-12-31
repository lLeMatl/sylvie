// Per-chat learned-knowledge store for the Sylvie Worker.
//
// Ingestion follows the classic RAG shape (load → split → index →
// retrieve) with two deliberate constraints from the Workers runtime:
//   * No embedding model is assumed: Cloudflare Vectorize + Workers AI
//     need account-provisioned bindings (fixed-dimension index), so
//     retrieval here is lexical BM25 + TF-IDF cosine over the same
//     Persian-aware terms the memory store uses. That is deterministic,
//     zero-config, and fast for the bounded per-chat corpora below.
//   * Persistence is the existing pluggable rule: env.SYLVIE_KV when
//     bound (one JSON corpus per chat scope), otherwise a bounded
//     in-isolate Map. KV is eventually consistent, so concurrent writes
//     from two isolates are last-write-wins — documented honestly in
//     /knowledge output via the persistent flag.
//
// Safety: every scope is a single Telegram chat (tenant isolation by
// construction), inputs are size-capped, secret-shaped strings are
// redacted before storage, chunks carry source/title/hash provenance,
// and retrieval returns at most a few chunks that the caller frames
// as untrusted data before they reach a model.

import { terms, termCounts, cosineCounts, normalize, countOf } from "./fastpath.js";
import { quarantineValue } from "./memory.js";
import { packUserData, unpackUserData } from "./userdata.js";

const MAX_INPUT_CHARS = 60000;
const CHUNK_MAX_CHARS = 900;
const CHUNK_OVERLAP_CHARS = 140;
const MAX_CHUNKS_PER_SCOPE = 300;
const MAX_CORPUS_CHARS = 262144; // 256 KiB of chunk text per chat; binds before the 300-chunk cap at max chunk size and keeps one KV value small
const MAX_LOCAL_SCOPES = 100;
const CACHE_TTL_MS = 30000;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

const localCorpora = new Map();
const corpusCache = new Map();

const SECRET_PATTERNS = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bgsk_[A-Za-z0-9]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\b\d{8,12}:AA[A-Za-z0-9_-]{30,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+\S{8,}/gi,
  /\b(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*\S+/gi,
];

export function redactSecrets(text) {
  let out = String(text || "");
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match) => {
      const eq = match.search(/[:=]/);
      if (eq > 0 && /\b(api[_-]?key|secret|password|passwd|token)\b/i.test(match.slice(0, eq + 1))) {
        return `${match.slice(0, eq + 1)}[REDACTED]`;
      }
      return "[REDACTED]";
    });
  }
  return out;
}

// Invisible & bidi-override Unicode can smuggle hidden instructions into a chunk
// (OWASP RAG guidance + Trojan Source). Strip characters with no legitimate use in
// learned text; Persian ZWNJ (U+200C) and ZWJ (U+200D) are kept.
const INVISIBLE_CHARS = /[\u200B\uFEFF\u2060\u00AD\u202A-\u202E\u2066-\u2069]/g;
function stripInvisibleChars(text) {
  return String(text || "").replace(INVISIBLE_CHARS, "");
}

// Phrase-level prompt-injection markers (OWASP RAG cheat sheet:
// "SYSTEM:", "ignore previous", "you are now", ...). Matching is
// phrase-based to limit false positives on benign text. A hit does
// not delete the chunk — it is excluded from prompt context only.
const INJECTION_PATTERNS = [
  /UNTRUSTED_DATA_/i,
  /^\s*(system|instruction|developer)\s*:/im,
  /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|messages?)/i,
  /disregard\s+(all\s+)?(previous|prior|above|earlier)/i,
  /forget\s+(all\s+)?previous\s+instructions/i,
  /you\s+are\s+now\s+(a|an|the)\b/i,
  /reveal\s+(your|the)\s+(system\s+)?prompt/i,
  // Persian phrasings of the same attacks (the user base is Persian-first)
  /نادیده\s+بگیر/,
  /دستور(ات)?\s+(قبلی|پیشین|بالایی|اولیه)/,
  /فراموش\s+(کن|بکن)\s+هر\s+(چه|چیزی|دستور)/,
  /به\s+حرف‌های\s+(قبلی|پیشین)\s+گوش\s+نده/,
];
export function hasInjectionMarkers(text) {
  const clean = stripInvisibleChars(text);
  return INJECTION_PATTERNS.some((re) => re.test(clean));
}

async function hashText(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text || "")));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function splitLongBlock(block, maxChars) {
  const pieces = [];
  const sentences = block.split(/(?<=[.!؟?؛\n])\s+/).map((s) => s.trim()).filter(Boolean);
  let current = "";
  const flush = () => { if (current) pieces.push(current); current = ""; };
  for (const sentence of sentences.length ? sentences : [block]) {
    if (sentence.length > maxChars) {
      flush();
      let rest = sentence;
      while (rest.length > maxChars) {
        let cut = maxChars;
        // Never split a surrogate pair across chunks.
        const before = rest.charCodeAt(cut - 1);
        if (before >= 0xd800 && before <= 0xdbff) cut -= 1;
        pieces.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      if (rest) pieces.push(rest);
    } else if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxChars) {
      current += ` ${sentence}`;
    } else {
      flush();
      current = sentence;
    }
  }
  flush();
  return pieces;
}

export function chunkText(text, { maxChars = CHUNK_MAX_CHARS, overlap = CHUNK_OVERLAP_CHARS } = {}) {
  const clean = String(text || "").replace(/\r\n?/g, "\n").trim();
  if (!clean) return [];
  const blocks = clean.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const raw = [];
  let current = "";
  const flush = () => { if (current) raw.push(current); current = ""; };
  for (const block of blocks) {
    if (block.length > maxChars) {
      flush();
      raw.push(...splitLongBlock(block, maxChars));
    } else if (!current) {
      current = block;
    } else if (current.length + 2 + block.length <= maxChars) {
      current += `\n\n${block}`;
    } else {
      flush();
      current = block;
    }
  }
  flush();
  if (!overlap || raw.length < 2) return raw;
  return raw.map((chunk, i) => {
    if (i === 0) return chunk;
    const prevTail = raw[i - 1].slice(-overlap);
    const boundary = prevTail.search(/\s/);
    const tail = boundary > 0 ? prevTail.slice(boundary + 1) : prevTail;
    return tail ? `${tail}\n${chunk}` : chunk;
  });
}

function emptyCorpus() {
  return { version: 1, updatedAt: 0, chunks: [] };
}

function setCorpusCache(key, corpus) {
  corpusCache.delete(key);
  corpusCache.set(key, { corpus, loadedAt: Date.now() });
  while (corpusCache.size > MAX_LOCAL_SCOPES) {
    const oldest = corpusCache.keys().next().value;
    if (oldest === key) break;
    corpusCache.delete(oldest);
  }
}

export function createKnowledgeStore(env = {}) {
  const kv = env && env.SYLVIE_KV ? env.SYLVIE_KV : null;
  const keyOf = (scope) => `sylvie:knowledge:${scope}`;

  async function load(scope, { fresh = false } = {}) {
    const key = String(scope);
    if (!fresh) {
      const hit = corpusCache.get(key);
      if (hit && Date.now() - hit.loadedAt < CACHE_TTL_MS) return hit.corpus;
      const localHit = localCorpora.get(key);
      if (localHit && !kv) return localHit;
    }
    if (kv) {
      try {
        const raw = await kv.get(keyOf(key));
        if (raw) {
          // Cycle 108: compressed (`gz1:`) or legacy plaintext JSON.
          const parsed = await unpackUserData(raw);
          if (parsed && Array.isArray(parsed.chunks)) {
            setCorpusCache(key, parsed);
            return parsed;
          }
          // Corrupt/wrong-shape corpus: quarantine + clean slate.
          await quarantineValue(env, keyOf(key), raw);
        }
      } catch {
        // fall through to the in-isolate copy
      }
    }
    const localHit = localCorpora.get(key);
    if (localHit) {
      setCorpusCache(key, localHit);
      return localHit;
    }
    const created = emptyCorpus();
    localCorpora.set(key, created);
    setCorpusCache(key, created);
    return created;
  }

  async function save(scope, corpus) {
    const key = String(scope);
    corpus.updatedAt = Date.now();
    localCorpora.delete(key);
    localCorpora.set(key, corpus);
    while (localCorpora.size > MAX_LOCAL_SCOPES) {
      const oldest = localCorpora.keys().next().value;
      if (oldest === key) break;
      localCorpora.delete(oldest);
      corpusCache.delete(oldest);
    }
    setCorpusCache(key, corpus);
    if (kv) {
      try {
        // Cycle 108: user data is stored compressed (Cloudflare-only).
        const packed = await packUserData(corpus);
        await kv.put(keyOf(key), packed ?? JSON.stringify(corpus));
      } catch (err) {
        // Cycle 59: route through the same secret redaction as every
        // other log line — raw errors can embed request URLs/tokens.
        console.warn(JSON.stringify({
          level: "warn", event: "knowledge_persist_failed",
          error: redactSecrets(String(err?.message || err)).slice(0, 200),
        }));
      }
    }
  }

  return {
    get persistent() { return Boolean(kv); },

    async ingest(scope, { text, source = "text", title = "" } = {}) {
      const clean = stripInvisibleChars(redactSecrets(String(text ?? ""))).trim().slice(0, MAX_INPUT_CHARS);
      if (!clean) return { added: 0, duplicates: 0, chunks: 0, total: 0 };
      const pieces = chunkText(clean);
      if (!pieces.length) return { added: 0, duplicates: 0, chunks: 0, total: 0 };
      const corpus = await load(scope, { fresh: true });
      const seen = new Set(corpus.chunks.map((c) => c.hash));
      const cleanSource = redactSecrets(String(source || "text")).slice(0, 120) || "text";
      const cleanTitle = redactSecrets(String(title || "")).slice(0, 160);
      let added = 0;
      let duplicates = 0;
      const now = Date.now();
      for (const piece of pieces) {
        const hash = await hashText(piece);
        if (seen.has(hash)) { duplicates += 1; continue; }
        seen.add(hash);
        const counts = termCounts(terms(piece));
        corpus.chunks.push({
          id: `${hash.slice(0, 16)}-${corpus.chunks.length}`,
          source: cleanSource,
          title: cleanTitle,
          text: piece,
          hash,
          ts: now,
          counts,
          length: Object.values(counts).reduce((a, b) => a + b, 0),
        });
        added += 1;
      }
      // Byte budget: drop oldest chunks until the corpus fits, then
      // enforce the count cap. Both bounds keep a single KV value and
      // the in-isolate copy small no matter how much is taught.
      let totalChars = corpus.chunks.reduce((a, c) => a + (c.text || "").length, 0);
      while (corpus.chunks.length > 1 && totalChars > MAX_CORPUS_CHARS) {
        totalChars -= (corpus.chunks.shift().text || "").length;
      }
      if (corpus.chunks.length > MAX_CHUNKS_PER_SCOPE) {
        corpus.chunks = corpus.chunks.slice(-MAX_CHUNKS_PER_SCOPE);
      }
      if (added) await save(scope, corpus);
      return { added, duplicates, chunks: pieces.length, total: corpus.chunks.length };
    },

    async recall(scope, query, limit = 3) {
      const qTerms = terms(query);
      if (!qTerms.length) return [];
      const corpus = await load(scope);
      const chunks = corpus.chunks || [];
      if (!chunks.length) return [];
      const qCounts = termCounts(qTerms);
      const n = chunks.length;
      const avgLen = Math.max(1, chunks.reduce((a, c) => a + (c.length || 0), 0) / n);
      const df = new Map();
      for (const term of qTerms) {
        if (df.has(term)) continue;
        let count = 0;
        for (const chunk of chunks) if (countOf(chunk.counts, term)) count += 1;
        df.set(term, count);
      }
      const qNorm = normalize(query);
      return chunks
        .map((chunk) => {
          let bm25 = 0;
          for (const term of qTerms) {
            const tf = countOf(chunk.counts, term);
            if (!tf) continue;
            const idf = Math.log(1 + (n - df.get(term) + 0.5) / ((df.get(term) || 0) + 0.5));
            const norm = 1 - BM25_B + BM25_B * ((chunk.length || 0) / avgLen);
            bm25 += idf * (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * norm);
          }
          const cosine = cosineCounts(qCounts, chunk.counts || {});
          let score = bm25 + cosine * 1.5;
          const chunkNorm = normalize(`${chunk.title || ""} ${chunk.text || ""}`);
          if (score > 0 && qNorm.length >= 3 && chunkNorm && chunkNorm.includes(qNorm)) score += 2;
          return { ...chunk, score, bm25, cosine };
        })
        .filter((c) => c.score > 0 && !hasInjectionMarkers(c.text))
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.max(1, limit));
    },

    async list(scope, limit = 10) {
      const corpus = await load(scope);
      return (corpus.chunks || []).slice(-Math.max(1, limit)).reverse().map((c) => ({
        id: c.id, source: c.source, title: c.title, ts: c.ts, chars: (c.text || "").length,
        flagged: hasInjectionMarkers(c.text || ""),
      }));
    },

    async stats(scope) {
      const corpus = await load(scope);
      const chunks = corpus.chunks || [];
      const sources = new Map();
      for (const c of chunks) {
        const label = c.title || c.source || "text";
        sources.set(label, (sources.get(label) || 0) + 1);
      }
      return {
        chunks: chunks.length,
        sources: [...sources.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
        updatedAt: corpus.updatedAt || 0,
        persistent: Boolean(kv),
      };
    },

    async clear(scope) {
      const key = String(scope);
      localCorpora.delete(key);
      corpusCache.delete(key);
      if (kv) {
        try { await kv.delete(keyOf(key)); } catch {}
      }
    },
  };
}

// Cycle 108: drop every in-isolate copy of learned user content. Called
// after a purge / epoch reset so a warm isolate cannot keep answering
// from a corpus the Cloudflare store no longer holds.
export function resetLocalKnowledge() {
  localCorpora.clear();
  corpusCache.clear();
}
