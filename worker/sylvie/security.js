// Shared privacy/security primitives for the Sylvie Worker (Cycle 59).
//
// Goals, honestly scoped: anyone who operates the infrastructure a
// program runs on can observe that program's traffic metadata and,
// while it runs, its memory. What code CAN control is how much
// sensitive content is persisted in readable form, how much leaks
// into logs, and how much is handed to third-party processors:
//
//   * At-rest encryption: when the SYLVIE_DATA_KEY secret is set,
//     values written through the store wrapper (withStore in
//     index.js) are sealed with AES-256-GCM under a key derived from
//     that secret. KV/DO contents then hold ciphertext, not chat
//     text, terminal output, or memory entries. Legacy plaintext
//     values still read back (transparent migration on next write).
//     Rotating or removing the key makes previously sealed values
//     unreadable by design (fail-closed); stores then start clean
//     instead of falling back to plaintext.
//   * Log scrubbing: every structured log field passes through
//     scrubLogValue — bot tokens, provider keys, bearer tokens,
//     credential-shaped query parameters, and user-content query
//     parameters (q=, prompt=, text=...) never reach Workers Logs.
//   * Privacy mode (SYLVIE_PRIVACY_MODE=1): compatibility flag.
//     Owner directive (live-fire audits): it must not limit
//     important features — TTS/cloud voice, live web search,
//     cloud vision, Groq STT fallback, image generation, QR, DNS
//     DoH, external screenshots and the t.me probe all run under
//     this mode; each of those gates now checks
//     isStrictPrivacyMode instead. The one deliberate exception is
//     /idcheck (id_exposure.js), which keeps its zero-outbound
//     guarantee under this flag so the identifier being audited
//     is never sent to third parties. Only strict quarantine
//     (SYLVIE_PRIVACY_MODE=strict / SYLVIE_STRICT_PRIVACY=1)
//     blocks features, fail-closed.

const ENC_PREFIX = "enc:v1:";
const ENC_V2_PREFIX = "enc:v2:";
const STORE_KEY_V1_PREFIX = "key:v1:";
const STORE_KEY_V2_PREFIX = "key:v2:";
const STRICT_PRIVACY_VALUES = new Set(["strict", "zero-knowledge", "zero_knowledge"]);

// Cycle 107: the original privacy flag is kept as a compatibility mode.
// "strict" (or SYLVIE_STRICT_PRIVACY=1) is the fail-closed mode used for
// the stronger privacy guarantee: no legacy plaintext records, no
// plaintext bridge messages, and no VPS job queue.
export function isStrictPrivacyMode(env) {
  const mode = String(env?.SYLVIE_PRIVACY_MODE ?? "").trim().toLowerCase();
  const flag = String(env?.SYLVIE_STRICT_PRIVACY ?? "").trim().toLowerCase();
  return STRICT_PRIVACY_VALUES.has(mode)
    || ["1", "true", "yes", "on"].includes(flag);
}

export function privacyConfigurationErrors(env) {
  const errors = [];
  if (!isStrictPrivacyMode(env)) return errors;
  if (!dataEncryptionEnabled(env)) {
    errors.push("SYLVIE_DATA_KEY is required in strict privacy mode");
  }
  if (!String(env?.SYLVIE_E2E_KEY ?? "").trim()) {
    errors.push("SYLVIE_E2E_KEY is required in strict privacy mode");
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Log scrubbing
// ---------------------------------------------------------------------------
const LOG_SCRUB_PATTERNS = [
  /bot\d+:[\w-]{20,}/g,
  /(?:ghp|gho|ghu|ghs|ghr)_\S+/g,
  /github_pat_\S+/g,
  /sk-[A-Za-z0-9_-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /Bearer\s+\S+/gi,
  /\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g,
  // Credential-shaped query parameters anywhere in a logged URL.
  /([?&](?:api[_-]?key|x-goog-api-key|access[_-]?token|auth[_-]?token|secret|password|passwd|token)=)[^&\s"']+/gi,
  // User-content query parameters: search queries and prompts ride in
  // error URLs (e.g. /translate_tts?q=...) and must not reach logs.
  /([?&](?:q|query|text|prompt|input|data|content)=)[^&\s"']+/gi,
  /(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*\S+/gi,
];

export function scrubLogValue(value) {
  const seen = new WeakSet();
  const scrub = (item, depth) => {
    if (typeof item === "string") {
      let out = item;
      for (const pattern of LOG_SCRUB_PATTERNS) {
        out = out.replace(pattern, (match, prefix) => (prefix ? `${prefix}[REDACTED]` : "[REDACTED]"));
      }
      return out;
    }
    // Structured log fields are often nested objects. Scrubbing only the
    // top-level string left tokens and prompts inside arrays/objects
    // untouched. Bound recursion and redact cycles rather than risking a
    // logging-side exfiltration path.
    if (item == null || typeof item !== "object") return item;
    if (depth > 5) return "[REDACTED_DEPTH_LIMIT]";
    if (seen.has(item)) return "[REDACTED_CIRCULAR]";
    seen.add(item);
    if (Array.isArray(item)) return item.map((entry) => scrub(entry, depth + 1));
    const out = {};
    for (const [key, entry] of Object.entries(item)) out[key] = scrub(entry, depth + 1);
    return out;
  };
  return scrub(value, 0);
}

// ---------------------------------------------------------------------------
// Constant-time comparison (hash both sides, XOR-fold the digests so
// neither length nor content leaks through timing).
// ---------------------------------------------------------------------------
async function sha256Bytes(str) {
  // Do not retain the presented/expected secret as a Map key. A digest
  // cache keyed by the plaintext token would itself be a credential store
  // in isolate memory; SHA-256 is cheap enough for the bounded poll rate.
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str)));
}

export async function timingSafeEqualStr(a, b) {
  // Hash both sides without retaining either secret in a cache.
  const [ua, ub] = await Promise.all([sha256Bytes(String(a ?? "")), sha256Bytes(String(b ?? ""))]);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Privacy mode + at-rest encryption
// ---------------------------------------------------------------------------
export function isPrivacyMode(env) {
  const v = String(env?.SYLVIE_PRIVACY_MODE ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on" || STRICT_PRIVACY_VALUES.has(v)
    || ["1", "true", "yes", "on"].includes(String(env?.SYLVIE_STRICT_PRIVACY ?? "").trim().toLowerCase());
}

export function dataEncryptionEnabled(env) {
  return Boolean(String(env?.SYLVIE_DATA_KEY ?? "").trim());
}

// Derived keys are cached per isolate by a digest of the secret, never
// by the secret itself. v1 remains readable for existing deployments;
// strict mode writes v2 with domain separation and optional AAD.
const keyCache = new Map();
const v2KeyCache = new Map();
const storeHmacCache = new Map();
const encoder = new TextEncoder();

async function secretDigest(secret) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(secret)));
}

function digestId(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function dataKey(env) {
  const secret = String(env?.SYLVIE_DATA_KEY ?? "").trim();
  if (!secret) return null;
  const digest = await secretDigest(secret);
  const cacheId = digestId(digest);
  let key = keyCache.get(cacheId);
  if (key) return key;
  key = await crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
  if (keyCache.size >= 16) keyCache.clear();
  keyCache.set(cacheId, key);
  return key;
}

async function dataKeyV2(env) {
  const secret = String(env?.SYLVIE_DATA_KEY ?? "").trim();
  if (!secret) return null;
  const digest = await secretDigest(secret);
  const cacheId = digestId(digest);
  let key = v2KeyCache.get(cacheId);
  if (key) return key;
  const mac = await crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const derived = new Uint8Array(await crypto.subtle.sign(
    "HMAC", mac, encoder.encode("sylvie/data/v2/aes-gcm"),
  ));
  key = await crypto.subtle.importKey("raw", derived, "AES-GCM", false, ["encrypt", "decrypt"]);
  if (v2KeyCache.size >= 16) v2KeyCache.clear();
  v2KeyCache.set(cacheId, key);
  return key;
}

function bytesToB64(bytes) {
  // Chunked conversion: String.fromCharCode on 16K slices is ~10x
  // faster than per-byte concatenation for large sealed payloads.
  let bin = "";
  const CHUNK = 16384;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64Url(bytes) {
  return bytesToB64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

// KV and Durable Object keys are metadata too. In strict mode every
// logical key is replaced by a keyed, deterministic HMAC; in the
// compatibility mode only keys containing Telegram scopes are hidden.
// The HMAC is one-way, so list() is intentionally disabled in strict
// mode instead of leaking or pretending to reconstruct logical keys.
const IDENTITY_KEY_PREFIXES = [
  "sylvie:mem:", "sylvie:knowledge:", "sylvie:dir:", "sylvie:sticky-",
  "sylvie:mode:", "sylvie:voice-pref:", "sylvie:pending-tts:", "sylvie:presence:",
];

export function storeKeyContainsIdentity(key) {
  const value = String(key ?? "");
  return IDENTITY_KEY_PREFIXES.some((prefix) => value.startsWith(prefix));
}

async function storeHmacKey(env) {
  const secret = String(env?.SYLVIE_DATA_KEY ?? "").trim();
  if (!secret) return null;
  const digest = await secretDigest(secret);
  const cacheId = digestId(digest);
  let key = storeHmacCache.get(cacheId);
  if (key) return key;
  key = await crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  if (storeHmacCache.size >= 16) storeHmacCache.clear();
  storeHmacCache.set(cacheId, key);
  return key;
}

async function sealStoreKeyForMode(env, key, strict) {
  const logical = String(key ?? "");
  const secret = String(env?.SYLVIE_DATA_KEY ?? "").trim();
  if (!secret || (!strict && !storeKeyContainsIdentity(logical))) return logical;
  const hmac = await storeHmacKey(env);
  if (!hmac) return logical;
  const signature = new Uint8Array(await crypto.subtle.sign(
    "HMAC", hmac, encoder.encode(`sylvie/store-key/v1\0${logical}`),
  ));
  return `${strict ? STORE_KEY_V2_PREFIX : STORE_KEY_V1_PREFIX}${b64Url(signature)}`;
}

export async function sealStoreKey(env, key) {
  return sealStoreKeyForMode(env, key, isStrictPrivacyMode(env));
}

// Compatibility keys remain v1. Strict mode uses this only to delete
// old records by name; it never reads their values.
export async function sealCompatibilityStoreKey(env, key) {
  return sealStoreKeyForMode(env, key, false);
}

export function storageAad(key) {
  return `sylvie/store-value/v2\0${String(key ?? "")}`;
}

// Seal a string value. Compatibility mode keeps the original v1
// envelope and its plaintext migration behavior. Strict mode always
// uses v2 and refuses to emit plaintext when the key is missing.
export async function encryptText(env, plaintext, aad = "") {
  const text = String(plaintext ?? "");
  if (isStrictPrivacyMode(env)) {
    const key = await dataKeyV2(env);
    if (!key) throw new Error("strict privacy mode requires SYLVIE_DATA_KEY");
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(String(aad ?? "")) },
      key,
      encoder.encode(text),
    );
    return `${ENC_V2_PREFIX}${bytesToB64(iv)}:${bytesToB64(new Uint8Array(ct))}`;
  }
  const key = await dataKey(env);
  if (!key) return text;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(text));
  return `${ENC_PREFIX}${bytesToB64(iv)}:${bytesToB64(new Uint8Array(ct))}`;
}

// Open a sealed value. Strict mode accepts only v2 ciphertext: legacy
// plaintext and v1 records are not silently trusted during migration.
// Wrong keys, wrong AAD, tampering and malformed envelopes all return
// null, never partial plaintext.
export async function decryptText(env, stored, aad = "") {
  const text = String(stored ?? "");
  const strict = isStrictPrivacyMode(env);
  if (text.startsWith(ENC_V2_PREFIX)) {
    const key = await dataKeyV2(env);
    if (!key) return null;
    try {
      const parts = text.slice(ENC_V2_PREFIX.length).split(":");
      if (parts.length !== 2) return null;
      const iv = b64ToBytes(parts[0]);
      if (iv.length !== 12) return null;
      const pt = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: encoder.encode(String(aad ?? "")) },
        key,
        b64ToBytes(parts[1]),
      );
      return new TextDecoder().decode(pt);
    } catch {
      return null;
    }
  }
  if (strict) return null;
  if (!text.startsWith(ENC_PREFIX)) return text;
  const key = await dataKey(env);
  if (!key) return null;
  try {
    const parts = text.slice(ENC_PREFIX.length).split(":");
    if (parts.length !== 2) return null;
    const iv = b64ToBytes(parts[0]);
    if (iv.length !== 12) return null;
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv }, key, b64ToBytes(parts[1]),
    );
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cycle 60: sealed bridge payloads (Worker <-> VPS agent)
//
// Application-layer sealing of the agent bridge channel, on top of
// TLS: poll info (incl. cron prompt notes), jobs, and results —
// output, errors, file content — travel as ChaCha20 ciphertext with
// an HMAC-SHA256 tag, keyed by SYLVIE_E2E_KEY (distinct from the
// at-rest SYLVIE_DATA_KEY). Intermediaries that terminate TLS,
// shipping/log pipelines, and anyone reading stored copies see
// ciphertext plus metadata only; the two endpoints unseal.
//
// The composition is standard primitives only (RFC 8439 ChaCha20
// stream + HMAC-SHA256 encrypt-then-MAC, random 96-bit nonce per
// message, domain-separated subkeys). It is implemented identically
// in pure JS here and pure Python in agent/sylvie_agent.py (the
// agent is stdlib-only by design), and both sides are locked to the
// same RFC/OpenSSL-derived test vectors in the test suites. This is
// defense in depth for everything between the endpoints — it does
// not hide live execution from the platform operator that runs the
// Worker isolate; see SECURITY_HARDENING.md (Cycle 60).
// ---------------------------------------------------------------------------

const SEALED_PREFIX = "sealed:v1:";

function rotl32(v, c) {
  return ((v << c) | (v >>> (32 - c))) | 0;
}

function quarterRound(x, a, b, c, d) {
  x[a] = (x[a] + x[b]) | 0; x[d] ^= x[a]; x[d] = rotl32(x[d], 16);
  x[c] = (x[c] + x[d]) | 0; x[b] ^= x[c]; x[b] = rotl32(x[b], 12);
  x[a] = (x[a] + x[b]) | 0; x[d] ^= x[a]; x[d] = rotl32(x[d], 8);
  x[c] = (x[c] + x[d]) | 0; x[b] ^= x[c]; x[b] = rotl32(x[b], 7);
}

function readU32LE(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) | 0;
}

// One ChaCha20 block (RFC 8439 section 2.3) as a Uint8Array(64).
export function chacha20Block(keyBytes, nonceBytes, counter) {
  const state = new Array(16);
  state[0] = 0x61707865; state[1] = 0x3320646e; state[2] = 0x79622d32; state[3] = 0x6b206574;
  for (let i = 0; i < 8; i++) state[4 + i] = readU32LE(keyBytes, i * 4);
  state[12] = counter | 0;
  for (let i = 0; i < 3; i++) state[13 + i] = readU32LE(nonceBytes, i * 4);
  const w = [...state];
  for (let i = 0; i < 10; i++) {
    quarterRound(w, 0, 4, 8, 12); quarterRound(w, 1, 5, 9, 13);
    quarterRound(w, 2, 6, 10, 14); quarterRound(w, 3, 7, 11, 15);
    quarterRound(w, 0, 5, 10, 15); quarterRound(w, 1, 6, 11, 12);
    quarterRound(w, 2, 7, 8, 13); quarterRound(w, 3, 4, 9, 14);
  }
  const out = new Uint8Array(64);
  for (let i = 0; i < 16; i++) {
    const v = (w[i] + state[i]) | 0;
    out[i * 4] = v & 0xff; out[i * 4 + 1] = (v >>> 8) & 0xff;
    out[i * 4 + 2] = (v >>> 16) & 0xff; out[i * 4 + 3] = (v >>> 24) & 0xff;
  }
  return out;
}

// ChaCha20 stream XOR (encryption and decryption are the same op).
// Counter starts at 0, matching the OpenSSL/RFC test vectors.
export function chacha20Crypt(keyBytes, nonceBytes, dataBytes) {
  const out = new Uint8Array(dataBytes.length);
  let counter = 0;
  for (let off = 0; off < dataBytes.length; off += 64) {
    const ks = chacha20Block(keyBytes, nonceBytes, counter);
    counter = (counter + 1) | 0;
    const end = Math.min(off + 64, dataBytes.length);
    for (let i = off; i < end; i++) out[i] = dataBytes[i] ^ ks[i - off];
  }
  return out;
}

const sealKeyCache = new Map();

async function deriveSealKeys(secret, domain) {
  const enc = new TextEncoder();
  const master = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(secret)));
  // Cache by a digest/domain pair, never by the secret string itself.
  const cacheId = `${digestId(master)}\0${domain}`;
  let hit = sealKeyCache.get(cacheId);
  if (hit) return hit;
  const hmac = async (keyBytes, label) => {
    const k = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(label)));
  };
  const encKey = await hmac(master, `${domain}-enc-v1`);
  const macKeyBytes = await hmac(master, `${domain}-mac-v1`);
  const macKey = await crypto.subtle.importKey("raw", macKeyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  hit = { encKey, macKey };
  if (sealKeyCache.size >= 32) sealKeyCache.clear();
  sealKeyCache.set(cacheId, hit);
  return hit;
}

function concatBytes(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0); out.set(b, a.length);
  return out;
}

function bytesEqualTimed(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Seal a UTF-8 string under an explicit secret value. Returns null
// when no secret is configured (callers then use the legacy path).
export async function sealWithSecret(secret, plaintext, domain = "sylvie-e2e") {
  const s = String(secret ?? "").trim();
  if (!s) return null;
  const { encKey, macKey } = await deriveSealKeys(s, domain);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(String(plaintext ?? ""));
  const ct = chacha20Crypt(encKey, nonce, data);
  const tag = new Uint8Array(await crypto.subtle.sign("HMAC", macKey, concatBytes(nonce, ct)));
  return `${SEALED_PREFIX}${bytesToB64(nonce)}:${bytesToB64(tag)}:${bytesToB64(ct)}`;
}

// Open a sealed string. Any failure (wrong secret, tampering,
// malformed envelope) returns null — never partial plaintext.
export async function unsealWithSecret(secret, sealed, domain = "sylvie-e2e") {
  const s = String(secret ?? "").trim();
  if (!s) return null;
  const text = String(sealed ?? "");
  if (!text.startsWith(SEALED_PREFIX)) return null;
  try {
    const parts = text.slice(SEALED_PREFIX.length).split(":");
    if (parts.length !== 3) return null;
    const [nonce, tag, ct] = [b64ToBytes(parts[0]), b64ToBytes(parts[1]), b64ToBytes(parts[2])];
    if (nonce.length !== 12 || tag.length !== 32) return null;
    const { encKey, macKey } = await deriveSealKeys(s, domain);
    const expect = new Uint8Array(await crypto.subtle.sign("HMAC", macKey, concatBytes(nonce, ct)));
    if (!bytesEqualTimed(expect, tag)) return null;
    return new TextDecoder().decode(chacha20Crypt(encKey, nonce, ct));
  } catch {
    return null;
  }
}

export function e2eEnabled(env) {
  return Boolean(String(env?.SYLVIE_E2E_KEY ?? "").trim());
}

// Length-hiding buckets (Cycle 61): sealed JSON is padded with
// trailing spaces (valid JSON whitespace) up to the next power-of-two
// size, so ciphertext length reveals only the bucket — not the exact
// command/output size — to anyone watching the channel. Mirrored in
// agent/sylvie_agent.py seal_json.
export function sealedPadBucket(n) {
  let s = 256;
  while (s < n) s *= 2;
  return s;
}

// Seal a JSON value for the agent bridge; null when E2E is off.
export async function sealE2E(env, value) {
  if (!e2eEnabled(env)) return null;
  const json = JSON.stringify(value);
  const blen = new TextEncoder().encode(json).length;
  const padded = json + " ".repeat(Math.max(0, sealedPadBucket(blen) - blen));
  return sealWithSecret(env.SYLVIE_E2E_KEY, padded);
}

// Unseal a bridge payload back to its JSON value; null on any failure.
export async function unsealE2E(env, sealed) {
  if (!e2eEnabled(env)) return null;
  const text = await unsealWithSecret(env.SYLVIE_E2E_KEY, sealed);
  if (text == null) return null;
  try { return JSON.parse(text); } catch { return null; }
}
