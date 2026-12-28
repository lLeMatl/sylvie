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
export async function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(a ?? ""))),
    crypto.subtle.digest("SHA-256", enc.encode(String(b ?? ""))),
  ]);
  const ua = new Uint8Array(da);
  const ub = new Uint8Array(db);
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
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(secret));
  const cacheId = [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
  let key = keyCache.get(cacheId);
  if (key) return key;
  key = await crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
  keyCache.set(cacheId, key);
  return key;
}

function bytesToB64(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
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
