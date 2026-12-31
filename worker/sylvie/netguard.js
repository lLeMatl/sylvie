// SSRF guard for the Worker web-fetch & OSINT tools.
//
// Adapts zero-dependency edge IPv4/IPv6 transition validation from
// qaweem321/no-ssrf (MIT, vendor/no-ssrf) alongside Sylvie's streaming
// capped readers and redirect-revalidated fetchers.
//
// Blocks:
// - Non-http(s) schemes and credential-bearing URLs (user:pass@host)
// - Single-label hostnames, localhost, *.localhost, *.local, *.internal,
//   *.lan, *.home.arpa, and cloud metadata hostnames
// - Non-global IPv4 (0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12,
//   192.0.0/24, 192.0.2/24, 192.88.99/24, 192.168/16, 198.18/15,
//   198.51.100/24, 203.0.113/24, 224/4, 240/4)
// - Non-global IPv6 & IPv4-embedding transition forms: ::/128, ::1/128,
//   ::ffff:0:0/96 (IPv4-mapped), ::ffff:0:0:0/96 (IPv4-translated),
//   ::/96 (deprecated IPv4-compatible), 64:ff9b::/96 (NAT64 embedded IPv4),
//   64:ff9b:1::/48 (local NAT64), 100::/64 (discard), 2001::/32 (Teredo),
//   2001:10::/28 & 2001:20::/28 (ORCHID), 2001:db8::/32 & 3fff::/20 (docs),
//   2002::/16 (6to4 embedded IPv4), fc00::/7 (ULA), fe80::/10 (link-local),
//   fec0::/10 (site-local), ff00::/8 (multicast).

function parseIpv4Bytes(host) {
  const parts = String(host || "").split(".");
  if (parts.length !== 4) return null;
  const bytes = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    bytes.push(n);
  }
  return bytes;
}

function parseIpv6Bytes(text) {
  const raw = String(text || "");
  if (!/^[0-9a-fA-F:.]+$/.test(raw) || raw.length > 45) return null;
  let head = raw;
  let tailV4 = null;
  if (raw.includes(".")) {
    const at = raw.lastIndexOf(":");
    if (at < 0) return null;
    tailV4 = parseIpv4Bytes(raw.slice(at + 1));
    if (!tailV4) return null;
    head = `${raw.slice(0, at)}:0:0`;
  }
  const halves = head.split("::");
  if (halves.length > 2) return null;
  const splitHalf = (half) => (half === "" ? [] : half.split(":"));
  const left = splitHalf(halves[0]);
  const right = halves.length === 2 ? splitHalf(halves[1]) : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...left, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...right];
  const bytes = [];
  for (const group of all) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    const n = Number.parseInt(group, 16);
    bytes.push(n >> 8, n & 0xff);
  }
  if (tailV4) bytes.splice(12, 4, ...tailV4);
  return bytes.length === 16 ? bytes : null;
}

function inSubnet(bytes, network, prefix) {
  for (let bit = 0; bit < prefix; bit += 8) {
    const remaining = Math.min(8, prefix - bit);
    const mask = (0xff << (8 - remaining)) & 0xff;
    const i = bit >> 3;
    if ((bytes[i] & mask) !== (network[i] & mask)) return false;
  }
  return true;
}

const IPV4_BLOCKED = [
  [[0, 0, 0, 0], 8],         // "this network"
  [[10, 0, 0, 0], 8],        // RFC 1918
  [[100, 64, 0, 0], 10],     // CGNAT
  [[127, 0, 0, 0], 8],       // loopback
  [[169, 254, 0, 0], 16],    // link-local / cloud metadata
  [[172, 16, 0, 0], 12],     // RFC 1918
  [[192, 0, 0, 0], 24],      // IETF protocol assignments
  [[192, 0, 2, 0], 24],      // TEST-NET-1
  [[192, 88, 99, 0], 24],    // deprecated 6to4 relay anycast
  [[192, 168, 0, 0], 16],    // RFC 1918
  [[198, 18, 0, 0], 15],     // benchmarking
  [[198, 51, 100, 0], 24],   // TEST-NET-2
  [[203, 0, 113, 0], 24],    // TEST-NET-3
  [[224, 0, 0, 0], 4],       // multicast
  [[240, 0, 0, 0], 4],       // reserved / broadcast
];

const IPV6_BLOCKED = [
  [parseIpv6Bytes("::"), 128],           // unspecified
  [parseIpv6Bytes("::1"), 128],          // loopback
  [parseIpv6Bytes("64:ff9b:1::"), 48],   // local-use NAT64
  [parseIpv6Bytes("100::"), 64],         // discard-only
  [parseIpv6Bytes("2001::"), 32],        // Teredo
  [parseIpv6Bytes("2001:10::"), 28],     // deprecated ORCHID
  [parseIpv6Bytes("2001:20::"), 28],     // ORCHIDv2
  [parseIpv6Bytes("2001:db8::"), 32],    // documentation
  [parseIpv6Bytes("3fff::"), 20],        // documentation
  [parseIpv6Bytes("fc00::"), 7],         // ULA private
  [parseIpv6Bytes("fe80::"), 10],        // link-local
  [parseIpv6Bytes("fec0::"), 10],        // deprecated site-local
  [parseIpv6Bytes("ff00::"), 8],         // multicast
];

const EMBEDDED_IPV4_PREFIXES = [
  { net: parseIpv6Bytes("::ffff:0:0"), prefix: 96, at: 12, kind: "mapped" },
  { net: parseIpv6Bytes("::ffff:0:0:0"), prefix: 96, at: 12, kind: "translated" },
  { net: parseIpv6Bytes("::"), prefix: 96, at: 12, kind: "compatible" },
  { net: parseIpv6Bytes("64:ff9b::"), prefix: 96, at: 12, kind: "nat64" },
  { net: parseIpv6Bytes("2002::"), prefix: 16, at: 2, kind: "6to4" },
];

function isGlobalIpv4Bytes(bytes) {
  return !IPV4_BLOCKED.some(([net, prefix]) => inSubnet(bytes, net, prefix));
}

function isGlobalIpv4(host) {
  const bytes = parseIpv4Bytes(host);
  if (!bytes) return null;
  return isGlobalIpv4Bytes(bytes);
}

function isGlobalIpv6(host) {
  const bytes = parseIpv6Bytes(host);
  if (!bytes) return false;
  for (const emb of EMBEDDED_IPV4_PREFIXES) {
    if (!inSubnet(bytes, emb.net, emb.prefix)) continue;
    const inner = bytes.slice(emb.at, emb.at + 4);
    if (emb.kind === "compatible" && inner[0] === 0 && inner[1] === 0 && inner[2] === 0 && inner[3] <= 1) {
      break;
    }
    if (!isGlobalIpv4Bytes(inner)) return false;
    if (emb.kind === "compatible") return false; // deprecated IPv4-compatible IPv6
    return true;
  }
  return !IPV6_BLOCKED.some(([net, prefix]) => inSubnet(bytes, net, prefix));
}

export function isGlobalIpLiteral(address) {
  const bare = String(address || "").trim().replace(/^\[|\]$/g, "");
  if (!bare) return false;
  const v4 = isGlobalIpv4(bare);
  if (v4 !== null) return v4;
  return bare.includes(":") ? isGlobalIpv6(bare) : false;
}

const BLOCKED_HOST_EXACT = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "instance-data",
]);

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".home.arpa",
  ".arpa",
];

export function assertPublicUrl(raw) {
  let u;
  try {
    u = new URL(String(raw ?? ""));
  } catch {
    throw new Error("URL نامعتبر است");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("فقط URLهای http/https مجاز هستند");
  }
  if (u.username || u.password) {
    throw new Error("URL نباید شامل نام کاربری/رمز عبور باشد");
  }
  let host = u.hostname.toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  host = host.replace(/\.+$/, "");
  if (!host) {
    throw new Error("URL نامعتبر است");
  }
  if (BLOCKED_HOST_EXACT.has(host) || BLOCKED_HOST_SUFFIXES.some((suf) => host.endsWith(suf))) {
    throw new Error("آدرس‌های محلی و خصوصی مسدود هستند");
  }
  const v4 = isGlobalIpv4(host);
  if (v4 !== null) {
    if (!v4) throw new Error("آدرس‌های خصوصی، لوپ‌بک و لینک‌لوکال مسدود هستند");
    return u.href;
  }
  if (host.includes(":")) {
    if (!isGlobalIpv6(host)) throw new Error("آدرس‌های خصوصی، لوپ‌بک و لینک‌لوکال مسدود هستند");
    return u.href;
  }
  if (!host.includes(".")) {
    throw new Error("آدرس‌های محلی و خصوصی مسدود هستند");
  }
  return u.href;
}

// Read a response body as text with a hard cap: the stream is
// canceled once enough bytes arrived instead of buffering an
// unbounded download just to slice it afterwards.
export async function readTextCapped(resp, maxChars) {
  if (!resp || !resp.body) return "";
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  const maxBytes = Math.max(maxChars * 4, 1024);
  let bytes = 0;
  let out = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      out += decoder.decode(value, { stream: true });
      if (out.length >= maxChars || bytes >= maxBytes) {
        try { await reader.cancel(); } catch {}
        break;
      }
    }
    out += decoder.decode();
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return out.slice(0, maxChars);
}

// Binary counterpart of readTextCapped: stream a response body into
// memory but cancel and throw as soon as maxBytes is exceeded, so a
// hostile/huge file download cannot exhaust isolate memory.
export async function readBytesCapped(resp, maxBytes) {
  if (!resp || !resp.body) return new Uint8Array(0);
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        throw new Error("فایل بیش از حد مجاز بزرگ است");
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

// Reduce fetched HTML to readable plain text: drop script/style
// bodies and comments, turn block boundaries into newlines, strip
// remaining tags, then decode the common HTML entities (after tag
// stripping, so an encoded "<" can never become markup again).
export function htmlToText(html, maxChars = 3500) {
  let text = String(html || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|header|footer|main)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  text = text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : " ";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : " ";
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
  return text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, Math.max(0, maxChars));
}

function stripCrossOriginSensitiveHeaders(headers, prevUrl, nextUrl) {
  if (!headers || typeof headers !== "object") return {};
  try {
    if (new URL(prevUrl).origin === new URL(nextUrl).origin) return headers;
  } catch {}
  const cleaned = {};
  for (const [k, v] of Object.entries(headers)) {
    const low = k.toLowerCase();
    if (low === "authorization" || low === "cookie" || low === "x-api-key" || low === "hibp-api-key") continue;
    if (k === "__proto__") continue; // Cycle 126
    cleaned[k] = v;
  }
  return cleaned;
}

// Header-only reconnaissance fetch: same SSRF rules and per-hop
// redirect revalidation as fetchPublicText, but the body is canceled
// immediately — only status, final URL and response headers return.
export async function fetchPublicHeaders(raw, { timeoutMs = 10000, maxRedirects = 3 } = {}) {
  let url = assertPublicUrl(raw);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const hops = [];
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const resp = await fetch(url, {
        signal: controller.signal,
        redirect: "manual",
        headers: { "User-Agent": "Sylvie-Worker/1.0" },
      });
      hops.push({ status: resp.status, url });
      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const location = resp.headers.get("location");
        if (!location || hop === maxRedirects) throw new Error(`HTTP ${resp.status}`);
        url = assertPublicUrl(new URL(location, url).href);
        continue;
      }
      const headers = {};
      resp.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
      let cookies = [];
      try { cookies = resp.headers.getSetCookie ? resp.headers.getSetCookie() : []; } catch {}
      try { await readTextCapped(resp, 0); } catch {}
      return { ok: true, status: resp.status, finalUrl: url, headers, cookies, hops };
    }
    throw new Error("تعداد ریدایرکت بیش از حد مجاز است");
  } finally {
    clearTimeout(timer);
  }
}

// Bytes twin of fetchPublicText (Cycle 49): same SSRF guard and
// manual-redirect revalidation, returns capped bytes for media
// upload fallbacks. Over-cap bodies reject (never truncated).
export async function fetchPublicBytes(raw, { maxBytes = 10 * 1024 * 1024, timeoutMs = 20000, maxRedirects = 3 } = {}) {
  let url = assertPublicUrl(raw);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const resp = await fetch(url, {
        signal: controller.signal,
        redirect: "manual",
        headers: { "User-Agent": "Sylvie-Worker/1.0" },
      });
      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const location = resp.headers.get("location");
        if (!location || hop === maxRedirects) throw new Error(`HTTP ${resp.status}`);
        url = assertPublicUrl(new URL(location, url).href);
        continue;
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await readBytesCapped(resp, maxBytes);
    }
    throw new Error("تعداد ریدایرکت بیش از حد مجاز است");
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPublicText(raw, { maxChars = 3500, timeoutMs = 10000, maxRedirects = 3, headers = {} } = {}) {
  let url = assertPublicUrl(raw);
  let activeHeaders = { "User-Agent": "Sylvie-Worker/1.0", ...headers };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const resp = await fetch(url, {
        signal: controller.signal,
        redirect: "manual",
        headers: activeHeaders,
      });
      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const location = resp.headers.get("location");
        if (!location || hop === maxRedirects) throw new Error(`HTTP ${resp.status}`);
        const nextUrl = assertPublicUrl(new URL(location, url).href);
        activeHeaders = stripCrossOriginSensitiveHeaders(activeHeaders, url, nextUrl);
        url = nextUrl;
        continue;
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await readTextCapped(resp, maxChars);
    }
    throw new Error("تعداد ریدایرکت بیش از حد مجاز است");
  } finally {
    clearTimeout(timer);
  }
}
