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
//   * Privacy mode (SYLVIE_PRIVACY_MODE=1): features whose only
//     implementation sends user content in a URL to a third party
//     (QR rendering, keyless/Google TTS, prompt-in-URL image
//     generation) refuse with an explanation instead of leaking.

const ENC_PREFIX = "enc:v1:";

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
  if (typeof value !== "string") return value;
  let out = value;
  for (const pattern of LOG_SCRUB_PATTERNS) {
    out = out.replace(pattern, (match, prefix) => (prefix ? `${prefix}[REDACTED]` : "[REDACTED]"));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Constant-time comparison (hash both sides, XOR-fold the digests so
// neither length nor content leaks through timing).
// ---------------------------------------------------------------------------
const digestCache = new Map();

async function sha256Bytes(str) {
  const hit = digestCache.get(str);
  if (hit) return hit;
  const out = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str)));
  if (digestCache.size >= 64) digestCache.clear();
  digestCache.set(str, out);
  return out;
}

export async function timingSafeEqualStr(a, b) {
  // Cycle 61: digests of the presented/expected secrets are cached
  // (isolate-local, bounded) — the agent polls every few seconds and
  // re-hashing the same token pairs dominated auth CPU.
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
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

export function dataEncryptionEnabled(env) {
  return Boolean(String(env?.SYLVIE_DATA_KEY ?? "").trim());
}

// Derived keys cached per isolate, keyed by a hash of the secret so
// the secret itself is never retained as a cache key.
const keyCache = new Map();

async function dataKey(env) {
  const secret = String(env?.SYLVIE_DATA_KEY ?? "").trim();
  if (!secret) return null;
  // Cycle 61: cache by the secret string (isolate-local only, never
  // persisted or logged) instead of re-hashing it on every KV op.
  let key = keyCache.get(secret);
  if (key) return key;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  key = await crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
  if (keyCache.size >= 16) keyCache.clear();
  keyCache.set(secret, key);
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

// Seal a string value. Without SYLVIE_DATA_KEY this is a passthrough,
// so existing deployments and tests keep working unchanged.
export async function encryptText(env, plaintext) {
  const text = String(plaintext ?? "");
  const key = await dataKey(env);
  if (!key) return text;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(text));
  return `${ENC_PREFIX}${bytesToB64(iv)}:${bytesToB64(new Uint8Array(ct))}`;
}

// Open a sealed value. Legacy plaintext (no prefix) passes through so
// pre-encryption data migrates transparently. A sealed value that
// cannot be opened (wrong/rotated key, tampering) returns null —
// callers treat that as missing/corrupt, never as plaintext.
export async function decryptText(env, stored) {
  const text = String(stored ?? "");
  if (!text.startsWith(ENC_PREFIX)) return text;
  const key = await dataKey(env);
  if (!key) return null;
  try {
    const [ivB64, ctB64] = text.slice(ENC_PREFIX.length).split(":");
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(ivB64) },
      key,
      b64ToBytes(ctB64),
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
  const cacheId = secret + "\0" + domain;
  let hit = sealKeyCache.get(cacheId);
  if (hit) return hit;
  const master = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(secret)));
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

// ---------------------------------------------------------------------------
// Cycle 112: Output security sanitizer (adapted from agent-security-skill,
// MIT, OWASP LLM05 Output Handling & Prompt-Injection Exfiltration Guard).
// ---------------------------------------------------------------------------
const RUNTIME_SECRET_ENV_KEYS = [
  "TELEGRAM_BOT_TOKEN",
  "SYLVIE_WEBHOOK_SECRET",
  "VPS_AGENT_SECRET",
  "VPS_AGENT_SECRET_PREV",
  "SYLVIE_DATA_KEY",
  "SYLVIE_E2E_KEY",
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "POLLINATIONS_API_KEY",
  "GEMINI_API_KEY",
  "MISTRAL_API_KEY",
  "CEREBRAS_API_KEY",
  "COHERE_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "CLOUDFLARE_API_TOKEN",
  "GITHUB_TOKEN",
];

const EXFIL_MD_IMAGE_RE = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+[?&](?:token|secret|password|passwd|api_?key|auth|cookie|session|jwt|bearer)=[^\s)]+)\)/gi;
const BIDI_OVERRIDE_RE = /[\u202A-\u202E\u2066-\u2069]/g;

export function sanitizeAssistantOutput(text, env = null) {
  if (typeof text !== "string" || !text) return String(text ?? "");
  let out = text.replace(BIDI_OVERRIDE_RE, "");
  out = out.replace(EXFIL_MD_IMAGE_RE, (_m, alt) => `[تصویر خارجی مشکوک مسدود شد${alt ? `: ${alt.slice(0, 40)}` : ""}]`);
  if (env && typeof env === "object") {
    for (const k of RUNTIME_SECRET_ENV_KEYS) {
      const val = typeof env[k] === "string" ? env[k].trim() : "";
      if (val.length >= 10 && out.includes(val)) {
        out = out.split(val).join("[REDACTED_SECRET]");
      }
    }
  }
  return out;
}

