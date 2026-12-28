// SSRF guard for the Worker web-fetch tool.
//
// Port of Sylvie's Python guard (sylvie/learning/netguard.py: check_url)
// adapted to the Workers runtime, which has no socket/DNS API: we block
// non-http(s) schemes, credential-bearing URLs, local hostnames and any
// literal IP that is not global (loopback, private, link-local, CGNAT,
// documentation, benchmarking, multicast, reserved, IPv4-mapped forms
// classified by the embedded IPv4). Hostnames that resolve via DNS are
// fetched through Cloudflare's resolver; every redirect hop is
// re-validated with the same rules before following it.

function isGlobalIpv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null; // not an IPv4 literal
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((v) => v > 255)) return false;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return false; // link-local (incl. cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 0 && c === 0) return false; // 192.0.0.0/24 special
  if (a === 192 && b === 0 && c === 2) return false; // TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay (deprecated)
  if (a === 192 && b === 168) return false;
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

function isGlobalIpv6(host) {
  // IPv4-mapped ::ffff:a.b.c.d — classify by the embedded IPv4.
  // URL parsers canonicalize the dotted form to hex groups
  // (::ffff:8c52:7906), so accept both representations.
  if (host.startsWith("::ffff:")) {
    const rest = host.slice(7);
    const dotted = isGlobalIpv4(rest);
    if (dotted !== null) return dotted;
    const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
    if (m) {
      const hi = parseInt(m[1], 16);
      const lo = parseInt(m[2], 16);
      return isGlobalIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`) ?? false;
    }
    return false;
  }
  if (host === "::1" || host === "::") return false;
  const groups = host.split(":");
  const first = groups[0] || "";
  if (/^f[cd]/.test(first)) return false; // fc00::/7 unique-local
  if (/^fe[89ab]/.test(first)) return false; // fe80::/10 link-local
  if (/^ff/.test(first)) return false; // multicast
  if (first === "2001" && groups[1] === "db8") return false; // documentation
  if (first === "2001" && groups[1] === "0") return false; // Teredo embeds an IPv4
  if (first === "2002" && groups.length >= 3) {
    // 6to4 embeds the IPv4 in the next two 16-bit groups (hex).
    const hi = parseInt(groups[1], 16);
    const lo = parseInt(groups[2], 16);
    const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
    return isGlobalIpv4(v4) ?? false;
  }
  return true;
}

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
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan")
  ) {
    throw new Error("آدرس‌های محلی و خصوصی مسدود هستند");
  }
  const v4 = isGlobalIpv4(host);
  if (v4 !== null && !v4) {
    throw new Error("آدرس‌های خصوصی، لوپ‌بک و لینک‌لوکال مسدود هستند");
  }
  if (host.includes(":") && !isGlobalIpv6(host)) {
    throw new Error("آدرس‌های خصوصی، لوپ‌بک و لینک‌لوکال مسدود هستند");
  }
  return u.href;
}

// Fetch a public URL's text with the SSRF guard re-applied on every
// redirect hop. Returns at most maxChars characters.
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

export async function fetchPublicText(raw, { maxChars = 3500, timeoutMs = 10000, maxRedirects = 3 } = {}) {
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
      return await readTextCapped(resp, maxChars);
    }
    throw new Error("تعداد ریدایرکت بیش از حد مجاز است");
  } finally {
    clearTimeout(timer);
  }
}
