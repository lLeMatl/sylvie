// Cycle 110 — Ultra-Pro Multi-Source OSINT, Breach & Exposure Auditor (/idcheck).
//
// Architecture (5 defensive layers, Cloudflare Workers subrequest-budget safe):
//   Layer 0 — Smart target resolution & Bot API enrichment (numeric ID, @username,
//             t.me link, explicit PV email, explicit PV +phone, domain, SHA-1/pass k-anonymity)
//   Layer 1 — Local structural analysis (zero egress): Telegram ID epoch band,
//             system-proxy filter, short-ID guard, local email hygiene traits
//   Layer 2 — Surface-web & archive investigation: t.me + t.me/s/ bio/mention/link
//             extraction, DuckDuckGo Lite + Bing + keyless JSON searchers (HN Algolia,
//             Reddit JSON, GitHub Issues/Code), Wayback Machine CDX snapshots
//   Layer 3 — Multi-hop identity, key, package & breach intelligence (100% keyless):
//             • Infostealer: Hudson Rock Cavalier (email, username/+phone, domain)
//             • Breaches & Pastes: XposedOrNot (+24h /v1/breaches catalog + ExposedPastes),
//               LeakCheck Public (with numeric/hex guards & 1 req/s pacing),
//               ProxyNova COMB (exact match + zero-retention passwordPattern shape),
//               LeakLens MCP (honest degraded guard), Pastebin/psbdmp.ws, HIBP Pwned Passwords (k-anonymity)
//             • Identity / Key / Code / Infra Pivots: Gravatar SHA-256 v3,
//               OpenPGP VKS (keys.openpgp.org RFC 9580 UID decode) & Proton PKS,
//               GitHub commits (422 clean discrimination + author-email reverse pivot),
//               GitLab, Keybase (verified state=1 proofs), Dev.to (OAuth links),
//               Docker Hub, Bluesky, Hacker News, Lichess, npm Registry,
//               Dual CT Logs (crt.sh + Cert Spotter) + Cloudflare DoH (MX/SPF/DMARC)
//   Layer 4 — Optional keyed pro sources (HIBP v3, LeakCheck v2, EmailRep [keyed only],
//             LeakOSINT, custom SSRF-guarded BREACH_API_URL) + VPS Deep-Scan queue bridge.
//
// Security & Epistemic Rules (never relaxed):
//   • SYLVIE_PRIVACY_MODE=1 skips ALL external network fetches & caches and reports 'incomplete'.
//   • Timeouts, 429s, Captcha/CF challenges, and degraded=true NEVER become fake 'clean'.
//   • Raw passwords, tokens, victim computer names, victim IPs are NEVER retained or shown.
//   • Emails & phones are strictly masked; direct email/phone/domain-deep/pass checks stay PV-gated where sensitive.

import { isPrivacyMode } from "./security.js";
import { assertPublicUrl, readTextCapped } from "./netguard.js";
import { applyResponsiveKeyboardLayout } from "./keyboard.js";
import {
  escapeIdentityHtml,
  sanitizeDisplayLabel,
  normalizeUsername,
  resolveTargetIdentity,
  buildNativePickerReplyKeyboard,
} from "./identity.js";
import {
  sha1Hex,
  sha256Hex,
  describePasswordShape,
  classifyEmailTraits,
  dedupeBreachEntries,
  parseOpenPgpArmoredKey,
  extractPivotPlatformHandle,
  corroborateCrossPlatformProfiles,
  assessProfessionalExposureRisk,
  getCachedExposureResult,
  setCachedExposureResult,
  getXonBreachCatalog,
  __resetExposureIntelCachesForTests,
} from "./id_exposure_intel.js";

const UTF8_ENCODER = new TextEncoder();

const DEFAULT_TIMEOUT_MS = 4500;
const MAX_BODY_CHARS = 180_000;
const USER_AGENT = "SylvieSecurityAudit/3.0 (defensive-osint-exposure-checker)";
const SYSTEM_PROXY_IDS = new Set(["777000", "1087968824", "136817688", "42777"]);
const MAX_RETRY_AFTER_MS = 1600;

const isolateEvidenceStore = new Map(); // token -> { expiresAt, ownerKey, reportPayload }
const MAX_EVIDENCE_CACHE = 80;

export function __resetIdExposureStoresForTests() {
  isolateEvidenceStore.clear();
  __resetExposureIntelCachesForTests();
}

// ── Command & Flag Parsing ──────────────────────────────────────────
export function parseIdCheckCommandQuery(rawText) {
  const txt = String(rawText || "").trim();
  const m = txt.match(/^\/(?:idcheck|id_check|exposure|idleak|auditid|oshield)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!m) return { isCommand: false, cmd: null, query: "" };
  const cmd = txt.slice(1).split(/[\s@]/)[0].toLowerCase();
  const query = String(m[1] || "").trim();
  return { isCommand: true, cmd, query };
}

function splitIdCheckFlags(rawQuery) {
  let q = String(rawQuery || "").trim();
  let bypassCache = false;
  let deepScan = false;
  const parts = q.split(/\s+/).filter(Boolean);
  const kept = [];
  for (const p of parts) {
    const low = p.toLowerCase();
    if (low === "refresh" || low === "--fresh" || low === "--refresh" || low === "fresh" || low === "تازه") {
      bypassCache = true;
      continue;
    }
    if (low === "deep" || low === "--deep" || low === "عمیق") {
      deepScan = true;
      continue;
    }
    kept.push(p);
  }
  return { query: kept.join(" ").trim(), bypassCache, deepScan };
}

export function isExplicitEmailQuery(q) {
  const s = String(q || "").trim();
  return /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,24}$/.test(s);
}

export function isExplicitPhoneQuery(q) {
  const s = String(q || "").trim();
  if (!s || /^-\d+$/.test(s) || (/^\d+$/.test(s) && !s.startsWith("00") && s.length <= 11)) {
    return false;
  }
  const digits = s.replace(/\D/g, "");
  return (/^\+/.test(s) || /^00/.test(s) || /[\s\-()]/.test(s)) && digits.length >= 8 && digits.length <= 15;
}

export function isExplicitDomainQuery(q) {
  const s = String(q || "").trim().toLowerCase().replace(/^https?:\/\//, "").split(/[/?#]/)[0].replace(/\.+$/, "");
  if (!s || s.includes("@") || s.startsWith("t.me") || s === "telegram.me") return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return false;
  if (
    s === "localhost" ||
    s === "metadata.google.internal" ||
    /\.(?:localhost|local|internal|lan|home\.arpa|arpa)$/i.test(s)
  ) {
    return false;
  }
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(s);
}

export function parsePasswordCheckQuery(q) {
  const s = String(q || "").trim();
  const shaM = s.match(/^sha1:([0-9a-fA-F]{5,40})$/i);
  if (shaM) {
    return { isPassword: true, mode: "sha1", hex: shaM[1].toUpperCase(), hadRawInput: false };
  }
  const passM = s.match(/^(?:pass|pwd|password):([\s\S]{1,128})$/i);
  if (passM) {
    const val = passM[1].trim();
    if (!val) return null;
    if (/^[0-9a-fA-F]{40}$/.test(val)) {
      return { isPassword: true, mode: "sha1", hex: val.toUpperCase(), hadRawInput: false };
    }
    return { isPassword: true, mode: "raw", rawValue: val, hadRawInput: true };
  }
  return null;
}

// ── Privacy-Safe Formatting Helpers ─────────────────────────────────
export function maskEmailAddress(email, { strictMaskDomain = false } = {}) {
  const s = String(email || "").trim().toLowerCase();
  const at = s.indexOf("@");
  if (at <= 0 || at >= s.length - 1) return "[email]";
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  const maskPart = (p, keepHead = 1, keepTail = 1) => {
    if (p.length <= 2) return `${p[0]}*`;
    if (p.length <= keepHead + keepTail + 1) return `${p[0]}***${p[p.length - 1]}`;
    return `${p.slice(0, keepHead)}***${p.slice(-keepTail)}`;
  };
  const maskedLocal = maskPart(local, local.length >= 5 ? 2 : 1, 1);
  if (!strictMaskDomain) return `${maskedLocal}@${domain}`;
  const dot = domain.lastIndexOf(".");
  if (dot <= 0) return `${maskedLocal}@***`;
  const domName = domain.slice(0, dot);
  const tld = domain.slice(dot);
  return `${maskedLocal}@${maskPart(domName, 1, 1)}${tld}`;
}

export function maskPhoneNumber(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 6) return "+***";
  return `+${digits.slice(0, 3)}***${digits.slice(-3)}`;
}

export function stripUnsafeCredentials(text) {
  return String(text || "")
    .replace(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\s*[:;|]\s*([^\s]+)/g, (_, e) => `${maskEmailAddress(e, { strictMaskDomain: true })}:[redacted]`)
    .replace(/(password|passwd|pwd|pass|token|secret|hash)\s*[:=]\s*[^\s,;]+/gi, "$1:[redacted]")
    .trim();
}

// ── Layer 1: Telegram Numeric ID Structural & Epoch Estimation ──────
export function estimateTelegramIdEpoch(numericId, { kind = "user", isBot = false } = {}) {
  const idStr = String(numericId || "").trim();
  if (!/^-?\d{1,20}$/.test(idStr)) return null;
  if (SYSTEM_PROXY_IDS.has(idStr)) {
    return {
      era: "حساب سیستمی رسمی تلگرام",
      note: "شناسهٔ سیستمی داخلی تلگرام (برای فوروارد ناشناس یا اعلان سرویس) — حساب کاربری شخصی نیست.",
      isSystem: true,
      shortIdRisk: false,
    };
  }
  if (idStr.startsWith("-100") || kind === "channel" || kind === "supergroup") {
    const absNum = Number(idStr.startsWith("-100") ? idStr.slice(4) : idStr.replace("-", ""));
    let era = "سوپرگروه / کانال";
    if (Number.isFinite(absNum) && absNum > 0) {
      if (absNum < 1_200_000_000) era = "کانال/سوپرگروه قدیمی‌تر (حدود ۲۰۱۵–۲۰۱۹)";
      else if (absNum < 1_800_000_000) era = "کانال/سوپرگروه میانی (حدود ۲۰۲۰–۲۰۲۲)";
      else era = "کانال/سوپرگروه جدیدتر (حدود ۲۰۲۳–۲۰۲۶)";
    }
    return { era, note: "برآورد تقریبی از ترتیب عددی کانال/گروه.", isSystem: false, shortIdRisk: false };
  }
  if (idStr.startsWith("-")) {
    return { era: "گروه عادی تلگرام (Legacy Basic Group)", note: "گروه‌های کلاسیک با شناسهٔ منفی غیر-100.", isSystem: false, shortIdRisk: false };
  }
  const n = Number(idStr);
  if (!Number.isFinite(n) || n <= 0) return null;
  let era = "نامشخص";
  if (n < 100_000_000) era = "بسیار قدیمی (حدود ۲۰۱۳–۲۰۱۵)";
  else if (n < 500_000_000) era = "قدیمی / باسابقه (حدود ۲۰۱۵–۲۰۱۷)";
  else if (n < 1_000_000_000) era = "میان‌سابقه (حدود ۲۰۱۸–۲۰۱۹)";
  else if (n < 2_000_000_000) era = "حدود ۲۰۲۰–۲۰۲۱";
  else if (n < 5_500_000_000) era = "حدود ۲۰۲۱–۲۰۲۲";
  else if (n < 7_000_000_000) era = "نسبتاً جدید (حدود ۲۰۲۳–۲۰۲۴)";
  else era = "جدید (حدود ۲۰۲۴–۲۰۲۶)";

  return {
    era: isBot ? `ربات تلگرام · ${era}` : era,
    note: "برآورد تقریبی بر پایهٔ روند صعودی آیدی‌های تلگرام (تاریخ قطعی ثبت‌نام نیست).",
    isSystem: false,
    shortIdRisk: idStr.length < 7,
  };
}

// ── Hardened Safe Fetch Helper (Retry-After + Challenge Detection + Cache) ──
function sleepMs(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}

function isAntiBotChallengeBody(status, text) {
  if (status === 403 || status === 429) return true;
  const sample = String(text || "").slice(0, 6000);
  if (!sample) return false;
  return /(cf-browser-verification|\/cdn-cgi\/challenge|Attention Required!\s*\|?\s*Cloudflare|challenge-platform|Please complete the captcha|anomaly\.js|Verify you are human)/i.test(sample);
}

function stripCrossOriginAuthHeaders(headers, prevUrl, nextUrl) {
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

async function doSingleFetch(url, { method, headers, body, timeoutMs, maxChars, maxRedirects = 3 }) {
  let currentUrl = url;
  let activeHeaders = {
    "User-Agent": USER_AGENT,
    "Accept-Language": "en-US,en;q=0.9",
    ...headers,
  };
  let res;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      res = await fetch(currentUrl, {
        method,
        headers: activeHeaders,
        body,
        redirect: "manual",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.("location");
      if (!loc || hop === maxRedirects) break;
      const nextUrl = new URL(loc, currentUrl).toString();
      await assertPublicUrl(nextUrl);
      activeHeaders = stripCrossOriginAuthHeaders(activeHeaders, currentUrl, nextUrl);
      currentUrl = nextUrl;
      continue;
    }
    break;
  }
  const text = await readTextCapped(res, maxChars).catch(() => "");
  const retryAfterHdr = res.headers?.get?.("retry-after");
  let retryAfterMs = 0;
  if (retryAfterHdr && /^\d+$/.test(retryAfterHdr.trim())) {
    retryAfterMs = Number.parseInt(retryAfterHdr.trim(), 10) * 1000;
  }
  return {
    ok: res.ok,
    status: res.status,
    text,
    url: res.url || currentUrl,
    retryAfterMs,
    challenged: isAntiBotChallengeBody(res.status, text),
  };
}

async function safeApiFetch(url, {
  method = "GET",
  headers = {},
  body = undefined,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxChars = MAX_BODY_CHARS,
  validateUrl = false,
  retryOnThrottle = true,
  env = null,
  cacheNs = null,
  cacheKey = null,
  cacheTtlMs = 15 * 60 * 1000,
  bypassCache = false,
} = {}) {
  try {
    if (validateUrl) await assertPublicUrl(url);
    if (env && cacheNs && cacheKey && !bypassCache) {
      const cached = await getCachedExposureResult(env, cacheNs, cacheKey, cacheTtlMs);
      if (cached) return { ...cached, fromCache: true };
    }
    let out = await doSingleFetch(url, { method, headers, body, timeoutMs, maxChars });
    if (retryOnThrottle && (out.status === 429 || out.status === 503)) {
      const jsonErr = tryJson(out.text);
      const jsonRetrySec = Number(jsonErr?.retry_after || 0);
      const waitMs = Math.min(
        MAX_RETRY_AFTER_MS,
        Math.max(350, out.retryAfterMs || (jsonRetrySec > 0 ? jsonRetrySec * 1000 : 600)),
      );
      if (waitMs <= MAX_RETRY_AFTER_MS) {
        await sleepMs(waitMs);
        out = await doSingleFetch(url, { method, headers, body, timeoutMs, maxChars });
      }
    }
    const parsedJson = tryJson(out.text);
    const result = { ...out, json: parsedJson, fromCache: false };
    if (env && cacheNs && cacheKey && (out.ok || out.status === 404 || (out.status === 422 && /Search text is required/i.test(out.text)))) {
      await setCachedExposureResult(env, cacheNs, cacheKey, {
        ok: result.ok,
        status: result.status,
        text: result.text.slice(0, 64_000),
        url: result.url,
        challenged: result.challenged,
      }, cacheTtlMs);
    }
    return result;
  } catch (err) {
    return {
      ok: false,
      status: 0,
      text: "",
      json: null,
      error: String(err?.message || err || "fetch_failed").slice(0, 120),
      challenged: false,
      fromCache: false,
    };
  }
}

function tryJson(text) {
  if (!text || typeof text !== "string") return null;
  try { return JSON.parse(text); } catch { return null; }
}

function decodeHtmlText(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x2F;/gi, "/")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsExactToken(haystack, token) {
  if (!haystack || !token) return false;
  const rx = new RegExp(`(?<!\\d)${escapeRegExp(token)}(?!\\d)`, "i");
  return rx.test(String(haystack));
}

function extractMetaTagContent(html, attrName, attrValue) {
  const rx = /<meta\b([^>]+)>/gi;
  for (const m of String(html || "").matchAll(rx)) {
    const attrs = m[1];
    const keyM = attrs.match(new RegExp(`\\b${attrName}\\s*=\\s*["']([^"']+)["']`, "i"));
    if (!keyM || keyM[1].toLowerCase() !== attrValue.toLowerCase()) continue;
    const valM = attrs.match(/\bcontent\s*=\s*["']([^"']*)["']/i);
    if (valM) return valM[1];
  }
  return "";
}

function extractEmailsAndLinksFromText(text) {
  const emails = [...new Set(
    (String(text || "").match(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,18}/g) || [])
      .map((e) => e.toLowerCase())
      .filter((e) => !/@(?:example\.(?:com|org|net)|users\.noreply\.github\.com|domain\.com)$/i.test(e)),
  )];
  const links = [];
  for (const m of String(text || "").matchAll(/https?:\/\/[^\s"'<>()[\]]+|(?:github\.com|gitlab\.com|codeberg\.org|x\.com|twitter\.com|instagram\.com|linkedin\.com|keybase\.io|dev\.to|youtube\.com|npmjs\.com|pypi\.org|bsky\.app)\/[A-Za-z0-9_.~@\-/%]+/gi)) {
    const clean = m[0].replace(/[.,;:!?)]+$/, "");
    const normalized = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    if (!links.includes(normalized)) links.push(normalized);
  }
  const pivotHandles = [];
  for (const link of links) {
    const p = extractPivotPlatformHandle(link);
    if (p) pivotHandles.push(p);
  }
  return { emails, links, pivotHandles };
}

// ── Layer 2a: Bot API getChat Enrichment + Public t.me & t.me/s/ ────
async function fetchTelegramBotChatBio(token, numericId, username) {
  if (!token) return null;
  const target = numericId || (username ? `@${username}` : null);
  if (!target) return null;
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 2800);
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/getChat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: target }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const j = await res.json().catch(() => null);
      if (!j?.ok || !j.result) return null;
      const r = j.result;
      const activeUsernames = Array.isArray(r.active_usernames)
        ? r.active_usernames.map((u) => normalizeUsername(u)).filter(Boolean)
        : [];
      return {
        id: r.id ? String(r.id) : null,
        username: normalizeUsername(r.username || ""),
        activeUsernames,
        name: sanitizeDisplayLabel([r.first_name, r.last_name].filter(Boolean).join(" ") || r.title || "", 64),
        bio: String(r.bio || r.description || "").trim(),
      };
    } finally {
      clearTimeout(t);
    }
  } catch {
    return null;
  }
}

async function inspectPublicTmeProfile(username, { botChatBio = "", env = null, bypassCache = false } = {}) {
  const cleanUser = normalizeUsername(username);
  if (!cleanUser) {
    return { key: "tme_public", label: "پروفایل عمومی t.me", status: "unavailable", summary: "یوزرنیم معتبر وجود ندارد.", evidence: [], discoveredEmails: [], discoveredLinks: [], pivotHandles: [] };
  }
  const targetUrl = `https://t.me/${encodeURIComponent(cleanUser)}`;
  const [resMain, resChannel] = await Promise.all([
    safeApiFetch(targetUrl, { headers: { Accept: "text/html" }, timeoutMs: 4200, env, cacheNs: "tme", cacheKey: cleanUser.toLowerCase(), bypassCache }),
    safeApiFetch(`https://t.me/s/${encodeURIComponent(cleanUser)}`, { headers: { Accept: "text/html" }, timeoutMs: 3600, env, cacheNs: "tmes", cacheKey: cleanUser.toLowerCase(), bypassCache }),
  ]);

  if ((!resMain.ok || !resMain.text) && !botChatBio) {
    return { key: "tme_public", label: "پروفایل عمومی t.me", status: "unavailable", summary: "صفحهٔ عمومی t.me در دسترس نبود.", evidence: [], discoveredEmails: [], discoveredLinks: [], pivotHandles: [] };
  }
  const html = resMain.text || "";
  const robotsVal = extractMetaTagContent(html, "name", "robots");
  const isUnclaimed = /tgme_page_icon_user/i.test(html) && !/tgme_page_title/i.test(html) && /noindex/i.test(robotsVal);
  const ogTitle = extractMetaTagContent(html, "property", "og:title");
  const titleMatch = !ogTitle && html.match(/<div[^>]+class=["'][^"']*tgme_page_title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const ogDesc = extractMetaTagContent(html, "property", "og:description");
  const descMatch = !ogDesc && html.match(/<div[^>]+class=["'][^"']*tgme_page_description[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const extraMatch = html.match(/<div[^>]+class=["'][^"']*tgme_page_extra[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);

  const title = decodeHtmlText(ogTitle || (titleMatch ? titleMatch[1] : ""));
  const webBio = decodeHtmlText(ogDesc || (descMatch ? descMatch[1] : ""));
  const extra = extraMatch ? decodeHtmlText(extraMatch[1]) : "";
  const channelPreviewBio = (resChannel.ok && resChannel.text && /tgme_channel_info_description/i.test(resChannel.text))
    ? decodeHtmlText((resChannel.text.match(/<div[^>]+class=["'][^"']*tgme_channel_info_description[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1] || "")
    : "";
  const combinedBio = [botChatBio, webBio, channelPreviewBio].filter(Boolean).join(" \n ");
  const hasRealPage = Boolean((!isUnclaimed && (title || extra || (webBio && !/^You can contact @/i.test(webBio)))) || botChatBio || channelPreviewBio);

  if (!hasRealPage) {
    return {
      key: "tme_public",
      label: "پروفایل عمومی t.me",
      status: "clean",
      category: "surface",
      confidence: "confirmed",
      summary: `صفحهٔ عمومی فعالی برای @${cleanUser} در t.me وجود ندارد یا بیوی عمومی ندارد.`,
      evidence: [],
      discoveredEmails: [],
      discoveredLinks: [],
      pivotHandles: [],
    };
  }

  const { emails, links, pivotHandles } = extractEmailsAndLinksFromText(combinedBio);
  const hasExposureInBio = emails.length > 0 || links.length > 0;
  return {
    key: "tme_public",
    label: "پروفایل عمومی t.me",
    status: "hit",
    category: "surface",
    severity: emails.length ? "medium" : "low",
    confidence: "confirmed",
    points: emails.length ? 16 : 6,
    summary: emails.length
      ? `پروفایل عمومی t.me/${cleanUser} باز است و در بیو ایمیل عمومی پیدا شد (${emails.length} مورد).`
      : `پروفایل عمومی t.me/${cleanUser} در سطح وب باز است${extra ? ` (${extra.slice(0, 60)})` : ""}${links.length ? ` و ${links.length} لینک پیوت به پلتفرم دیگر دارد` : ""}.`,
    evidence: [
      { source: "t.me", url: targetUrl, detail: title ? `عنوان: ${title.slice(0, 60)}` : "صفحه عمومی فعال", hasBioEmail: hasExposureInBio },
      ...links.slice(0, 4).map((l) => ({ source: "bio-link", url: l, detail: `لینک درج‌شده در بیو: ${l.slice(0, 64)}` })),
    ],
    discoveredEmails: emails.slice(0, 2),
    discoveredLinks: links.slice(0, 6),
    pivotHandles: pivotHandles.slice(0, 4),
    tmeTitle: title,
    tmeExtra: extra,
  };
}

// ── Layer 2b: Structured Surface Search (DDG Lite + Bing + JSON Fallback Searchers) ─
function parseDuckDuckGoLiteStructured(html) {
  const out = [];
  const raw = String(html || "");
  const links = [];
  for (const m of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = m[1];
    if (!/\bclass\s*=\s*["'][^"']*result-link[^"']*["']/i.test(attrs)) continue;
    const hrefM = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefM) continue;
    links.push({ href: hrefM[1], title: decodeHtmlText(m[2]) });
    if (links.length >= 8) break;
  }
  const snippets = [...raw.matchAll(/<td[^>]+class=['"][^'"]*result-snippet[^'"]*['"][^>]*>([\s\S]*?)<\/td>/gi)];
  for (let i = 0; i < links.length; i++) {
    let url = links[i].href || "";
    const uddg = url.match(/[?&]uddg=([^&]+)/i);
    if (uddg) {
      try { url = decodeURIComponent(uddg[1]); } catch {}
    }
    const title = links[i].title;
    const snippet = snippets[i] ? decodeHtmlText(snippets[i][1]) : "";
    if (/^https?:\/\//i.test(url) && (title || snippet)) {
      out.push({ url, title, snippet });
    }
  }
  return out;
}

function parseBingStructured(html) {
  const out = [];
  const raw = String(html || "");
  for (const m of raw.matchAll(/<li[^>]+class=['"][^'"]*b_algo[^'"]*['"][^>]*>([\s\S]*?)<\/li>/gi)) {
    const b = m[1];
    const a = b.match(/<h2[^>]*>[\s\S]*?<a[^>]+href=['"](https?:\/\/[^'"]+)['"][^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    const p = b.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    out.push({ url: a[1], title: decodeHtmlText(a[2]), snippet: p ? decodeHtmlText(p[1]) : "" });
    if (out.length >= 8) break;
  }
  return out;
}

async function searchJsonCommunityFallback(queryToken) {
  const q = String(queryToken || "").trim();
  if (!q || q.length < 3) return { ok: false, items: [] };
  const [hnRes, rdRes] = await Promise.all([
    safeApiFetch(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(`"${q}"`)}&hitsPerPage=5`, {
      headers: { Accept: "application/json" },
      timeoutMs: 3600,
    }),
    safeApiFetch(`https://www.reddit.com/search.json?q=${encodeURIComponent(`"${q}"`)}&limit=5&sort=relevance`, {
      headers: { Accept: "application/json" },
      timeoutMs: 3600,
    }),
  ]);
  const items = [];
  let anyOk = false;
  if (hnRes.ok && hnRes.json && Array.isArray(hnRes.json.hits)) {
    anyOk = true;
    for (const h of hnRes.json.hits) {
      const url = h.url || (h.objectID ? `https://news.ycombinator.com/item?id=${h.objectID}` : "");
      if (url) items.push({ url, title: String(h.title || h.story_title || "HN"), snippet: String(h.comment_text || h.story_text || "").slice(0, 260) });
    }
  }
  if (rdRes.ok && rdRes.json && Array.isArray(rdRes.json?.data?.children)) {
    anyOk = true;
    for (const c of rdRes.json.data.children) {
      const d = c?.data;
      if (!d?.permalink) continue;
      items.push({
        url: `https://www.reddit.com${d.permalink}`,
        title: String(d.title || "Reddit"),
        snippet: String(d.selftext || "").slice(0, 260),
      });
    }
  }
  return { ok: anyOk, items };
}

async function searchSurfaceStructured(query, { env = null, bypassCache = false } = {}) {
  const ddg = await safeApiFetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, {
    headers: { Accept: "text/html" },
    timeoutMs: 4200,
    env,
    cacheNs: "ddg",
    cacheKey: query,
    bypassCache,
  });
  if (ddg.ok && ddg.text && !ddg.challenged) {
    const parsed = parseDuckDuckGoLiteStructured(ddg.text);
    if (parsed.length) return { ok: true, engine: "DuckDuckGo", items: parsed };
    const isRealZero = /No results|نتیجه‌ای یافت نشد|result-form/i.test(ddg.text) && !/anomaly|bot|captcha|blocked/i.test(ddg.text);
    if (isRealZero) return { ok: true, engine: "DuckDuckGo", items: [] };
  }
  const bing = await safeApiFetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&count=6`, {
    headers: { Accept: "text/html" },
    timeoutMs: 4200,
    env,
    cacheNs: "bing",
    cacheKey: query,
    bypassCache,
  });
  if (bing.ok && bing.text && !bing.challenged) {
    const parsed = parseBingStructured(bing.text);
    const hasResultsMarker = /b_results|sb_count|No results found/i.test(bing.text);
    if (parsed.length || hasResultsMarker) return { ok: true, engine: "Bing", items: parsed };
  }
  return { ok: false, engine: null, items: [] };
}

const CONTEXT_KW_RE = /(telegram|t\.me|telegram\.me|tgstat|telemetr|tlgrm|lyzem|user_id|chat_id|userid|chatid|tg:\/\/|osint|leak|leaked|breach|dump|paste|pastebin|ghostbin|github|gist|telergam|تلگرام|آیدی|ایدی|افشا|لو\s*رفته)/i;
const LEAK_KW_RE = /(leak|leaked|breach|dump|combo|stealer|pastebin|ghostbin|rentry|dox|exposed|افشا|لو\s*رفته|دیتابیس|نشت)/i;
const INDEX_DOMAIN_RE = /(tgstat\.|telemetr\.|tlgrm\.|lyzem\.|tg-stat|combot\.|nicegram|telegram-store|t\.me\/|telegram\.me\/)/i;

async function inspectNumericIdSurfaceWeb(numericId, { shortIdRisk = false, env = null, bypassCache = false } = {}) {
  const idStr = String(numericId || "").trim();
  const shortCh = idStr.startsWith("-100") && idStr.length >= 10 ? idStr.slice(4) : null;
  const q1 = shortCh ? `("${idStr}" OR "t.me/c/${shortCh}") (telegram OR t.me OR tg)` : `"${idStr}" (telegram OR t.me OR tg)`;
  const q2 = `"${idStr}" (leak OR breach OR dump OR pastebin OR osint)`;
  const [r1, r2] = await Promise.all([
    searchSurfaceStructured(q1, { env, bypassCache }),
    searchSurfaceStructured(q2, { env, bypassCache }),
  ]);

  let fallback = { ok: false, items: [] };
  if (!r1.ok && !r2.ok) {
    fallback = await searchJsonCommunityFallback(idStr);
  }

  if (!r1.ok && !r2.ok && !fallback.ok) {
    return {
      key: "web_id_surface",
      label: "جستجوی سطح وب برای آیدی عددی",
      status: "unavailable",
      category: "surface",
      summary: "موتورهای جستجوی عمومی موقتاً محدود بودند یا پاسخ ندادند.",
      evidence: [],
    };
  }

  const seenUrls = new Set();
  const matched = [];
  for (const item of [...(r1.items || []), ...(r2.items || []), ...(fallback.items || [])]) {
    if (!item?.url || seenUrls.has(item.url)) continue;
    seenUrls.add(item.url);
    const combined = `${item.url} ${item.title} ${item.snippet}`;
    const hasIdTok = containsExactToken(combined, idStr) || (shortCh ? containsExactToken(combined, `c/${shortCh}`) : false);
    if (!hasIdTok) continue;
    const hasCtx = CONTEXT_KW_RE.test(combined);
    const hasStrongLink = /(?:user\?id=|t\.me\/|telegram|tgstat|telemetr|leak|breach|dump)/i.test(combined);
    if (shortIdRisk ? !hasStrongLink : !hasCtx) continue;
    matched.push({
      url: item.url,
      title: String(item.title || "").slice(0, 75),
      isLeakContext: LEAK_KW_RE.test(combined),
      isIndex: INDEX_DOMAIN_RE.test(item.url),
    });
  }

  if (!matched.length) {
    return {
      key: "web_id_surface",
      label: "جستجوی سطح وب برای آیدی عددی",
      status: "clean",
      category: "surface",
      confidence: "observed",
      summary: `آیدی عددی ${numericId} در نتایج ایندکس‌شدهٔ سطح وب و صفحات افشای عمومی دیده نشد.`,
      evidence: [],
    };
  }

  const leakHits = matched.filter((m) => m.isLeakContext);
  const pts = leakHits.length ? Math.min(28 + leakHits.length * 6, 42) : Math.min(14 + matched.length * 4, 24);
  return {
    key: "web_id_surface",
    label: "جستجوی سطح وب برای آیدی عددی",
    status: "hit",
    category: "surface",
    severity: leakHits.length ? "high" : "medium",
    confidence: leakHits.length ? "observed" : "probable",
    points: pts,
    summary: leakHits.length
      ? `آیدی عددی در ${matched.length} صفحهٔ سطح وب (${leakHits.length} مورد مرتبط با افشا/دیتابیس یا پیست) پیدا شد.`
      : `آیدی عددی در ${matched.length} صفحه یا ایندکس عمومی مرتبط با تلگرام ایندکس شده است.`,
    evidence: matched.slice(0, 4).map((m) => ({
      source: m.isLeakContext ? "leak-index" : m.isIndex ? "tg-index" : "surface-web",
      url: m.url,
      detail: m.title || m.url,
    })),
  };
}

async function inspectUsernameSurfaceWeb(username, { env = null, bypassCache = false } = {}) {
  const cleanUser = normalizeUsername(username);
  if (!cleanUser) return null;
  const q = `"${cleanUser}" (t.me OR tgstat OR telemetr OR tlgrm OR telegram)`;
  const r = await searchSurfaceStructured(q, { env, bypassCache });
  let fallback = { ok: false, items: [] };
  if (!r.ok) fallback = await searchJsonCommunityFallback(cleanUser);

  if (!r.ok && !fallback.ok) {
    return {
      key: "web_username_surface",
      label: "ایندکس‌های وب و دایرکتوری‌های تلگرام",
      status: "unavailable",
      category: "surface",
      summary: "جستجوی ایندکس‌های عمومی یوزرنیم در دسترس نبود.",
      evidence: [],
    };
  }
  const needle = cleanUser.toLowerCase();
  const matched = [];
  for (const item of [...(r.items || []), ...(fallback.items || [])]) {
    const combined = `${item.url} ${item.title} ${item.snippet}`.toLowerCase();
    if (!combined.includes(needle)) continue;
    if (!CONTEXT_KW_RE.test(combined)) continue;
    matched.push({
      url: item.url,
      title: String(item.title || "").slice(0, 75),
      isLeakContext: LEAK_KW_RE.test(combined),
      isIndex: INDEX_DOMAIN_RE.test(item.url),
    });
  }
  if (!matched.length) {
    return {
      key: "web_username_surface",
      label: "ایندکس‌های وب و دایرکتوری‌های تلگرام",
      status: "clean",
      category: "surface",
      confidence: "observed",
      summary: `ردپای عمومی شاخصی برای @${cleanUser} در موتورهای جستجو و ایندکس‌های تلگرام یافت نشد.`,
      evidence: [],
    };
  }
  const leakCount = matched.filter((m) => m.isLeakContext).length;
  return {
    key: "web_username_surface",
    label: "ایندکس‌های وب و دایرکتوری‌های تلگرام",
    status: "hit",
    category: "surface",
    severity: leakCount ? "high" : "low",
    confidence: "observed",
    points: leakCount ? 22 : Math.min(8 + matched.length * 2, 16),
    summary: leakCount
      ? `@${cleanUser} در ${matched.length} صفحهٔ عمومی (${leakCount} مورد مرتبط با افشا/پیست) دیده شد.`
      : `@${cleanUser} در ${matched.length} ایندکس یا صفحهٔ عمومی تلگرام ثبت شده است.`,
    evidence: matched.slice(0, 4).map((m) => ({
      source: m.isLeakContext ? "leak-index" : m.isIndex ? "tg-index" : "surface-web",
      url: m.url,
      detail: m.title || m.url,
    })),
  };
}

// ── Layer 2c: Wayback Machine CDX Archive ─────────────────────────────
async function inspectWayback(targetUrlPattern, keySuffix, label, { env = null, bypassCache = false } = {}) {
  const cdxUrl = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(targetUrlPattern)}&output=json&limit=6&collapse=timestamp:6&fl=timestamp,original,statuscode`;
  const res = await safeApiFetch(cdxUrl, { headers: { Accept: "application/json" }, timeoutMs: 4200, env, cacheNs: "wb", cacheKey: targetUrlPattern, bypassCache });
  if (!res.ok) {
    return { key: keySuffix, label, status: "unavailable", category: "surface", summary: "سرویس آرشیو Wayback موقتاً پاسخ نداد.", evidence: [] };
  }
  const rows = res.json;
  if (!Array.isArray(rows)) {
    return { key: keySuffix, label, status: "unavailable", category: "surface", summary: "پاسخ آرشیو Wayback قابل‌خواندن نبود.", evidence: [] };
  }
  const dataRows = rows.slice(1).filter((r) => Array.isArray(r) && /^\d{8,14}$/.test(String(r[0] || "")));
  if (!dataRows.length) {
    return { key: keySuffix, label, status: "clean", category: "surface", confidence: "confirmed", summary: `اسنپ‌شات تاریخی از ${targetUrlPattern} در آرشیو Wayback یافت نشد.`, evidence: [] };
  }
  const timestamps = dataRows.map((r) => String(r[0])).sort();
  const fmtTs = (ts) => `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`;
  const first = fmtTs(timestamps[0]);
  const last = fmtTs(timestamps[timestamps.length - 1]);
  return {
    key: keySuffix,
    label,
    status: "hit",
    category: "surface",
    severity: "low",
    confidence: "confirmed",
    points: 8,
    summary: `صفحهٔ ${targetUrlPattern} در آرشیو تاریخی اینترنت ذخیره شده است (${dataRows.length} دوره؛ از ${first} تا ${last}).`,
    evidence: [{ source: "wayback", url: `https://web.archive.org/web/*/https://${targetUrlPattern}`, detail: `اسنپ‌شات‌ها: ${first} تا ${last}` }],
  };
}

// ── Layer 3a: Hudson Rock Cavalier (Email / Username / +Phone / Domain) ─
async function inspectHudsonRock(kind, identifier, { env = null, bypassCache = false } = {}) {
  const variant = kind === "email" ? "email" : kind === "domain" ? "domain" : "username";
  const labelMap = {
    email: "Hudson Rock (استیلر ایمیل)",
    domain: "Hudson Rock (استیلر دامنه)",
    username: kind === "phone" ? "Hudson Rock (استیلر شماره تلفن)" : "Hudson Rock (لاگ‌های بدافزار Infostealer)",
  };
  const url = `https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-${variant}?${variant}=${encodeURIComponent(identifier)}`;
  const res = await safeApiFetch(url, { headers: { Accept: "application/json" }, env, cacheNs: `hr_${variant}`, cacheKey: String(identifier).toLowerCase(), bypassCache });
  if (!res.ok) {
    return { key: `hudsonrock_${kind}`, label: labelMap[variant], status: "unavailable", category: "stealer", summary: "سرویس هوش تهدید Hudson Rock موقتاً در دسترس نبود.", evidence: [] };
  }
  const json = res.json;
  if (!json || typeof json !== "object") {
    return { key: `hudsonrock_${kind}`, label: labelMap[variant], status: "unavailable", category: "stealer", summary: "پاسخ نامعتبر از سرویس Hudson Rock دریافت شد.", evidence: [] };
  }

  // Domain mode can return data.employees_urls / clients_urls / stats / total_results
  if (variant === "domain") {
    const empUrls = Array.isArray(json?.data?.employees_urls) ? json.data.employees_urls.length : Number(json?.stats?.employees_urls || 0);
    const cliUrls = Array.isArray(json?.data?.clients_urls) ? json.data.clients_urls.length : Number(json?.stats?.clients_urls || 0);
    const totalDom = Number(json.total || json.total_results || 0) + empUrls + cliUrls;
    if (totalDom <= 0 && (!Array.isArray(json.stealers) || !json.stealers.length)) {
      return { key: "hudsonrock_domain", label: labelMap.domain, status: "clean", category: "stealer", confidence: "observed", summary: "رکورد استیلر برای این دامنه در Hudson Rock یافت نشد.", evidence: [] };
    }
    return {
      key: "hudsonrock_domain",
      label: labelMap.domain,
      status: "hit",
      category: "stealer",
      severity: "critical",
      confidence: "observed",
      points: 45,
      isInfostealer: true,
      stealerCount: Math.max(1, empUrls + cliUrls),
      summary: `تطابق Infostealer در دامنه دیده شد (${empUrls || 0} آدرس مرتبط با کارمندان · ${cliUrls || 0} کاربر/مشتری؛ نام ماشین و IP قربانی حذف شد).`,
      evidence: [{ source: "hudsonrock-domain", url: "https://cavalier.hudsonrock.com/", detail: `employees:${empUrls}, clients:${cliUrls}` }],
    };
  }

  const stealers = Array.isArray(json.stealers) ? json.stealers : [];
  const total = Number(json.total_results ?? stealers.length) || 0;
  if (total <= 0 && stealers.length === 0) {
    return { key: `hudsonrock_${kind}`, label: labelMap[variant], status: "clean", category: "stealer", confidence: "observed", summary: "در بیش از ۳۶.۹ میلیون لاگ بدافزارهای سرقت اطلاعات (Infostealer) ثبت نشده است.", evidence: [] };
  }
  const dates = [];
  const families = new Set();
  for (const s of stealers) {
    if (!s || typeof s !== "object") continue;
    const rawD = s.date_infected || s.date_compromised || "";
    if (typeof rawD === "string" && rawD) dates.push(rawD.slice(0, 10));
    if (typeof s.malware_family === "string" && s.malware_family) families.add(s.malware_family.trim());
  }
  dates.sort();
  const count = Math.max(total, stealers.length);
  const corpSvcs = Number(json.total_corporate_services || 0);
  const userSvcs = Number(json.total_user_services || 0);
  const svcText = (corpSvcs || userSvcs) ? ` · سرویس‌های ذخیره‌شده: ${corpSvcs} کاری / ${userSvcs} شخصی` : "";
  const famText = families.size ? ` · خانوادهٔ بدافزار: ${[...families].slice(0, 4).join(", ")}` : "";
  const dateText = dates.length ? ` · تاریخ: ${dates[0]}${dates.length > 1 && dates[dates.length - 1] !== dates[0] ? ` تا ${dates[dates.length - 1]}` : ""}` : "";
  return {
    key: `hudsonrock_${kind}`,
    label: labelMap[variant],
    status: "hit",
    category: "stealer",
    severity: "critical",
    confidence: "observed",
    points: Math.min(40 + count * 4, 52),
    isInfostealer: true,
    stealerCount: count,
    summary: `هشدار جدی: تطابق با ${count} پروندهٔ بدافزار سرقت اطلاعات (Infostealer)${famText}${dateText}${svcText}.`,
    evidence: [{ source: "hudsonrock", url: "https://cavalier.hudsonrock.com/", detail: `${count} infection(s)${famText}${dateText}` }],
  };
}

// ── Layer 3b: ProxyNova COMB (Exact match + mosint zero-retention passwordPattern) ─
async function inspectProxyNovaComb(kind, identifier, { isGroup = false, env = null, bypassCache = false } = {}) {
  const needle = String(identifier || "").trim().toLowerCase();
  if (!needle || (kind === "numeric_id" && needle.length < 6)) return null;
  const combLabel = kind === "email"
    ? "ProxyNova COMB (ایمیل · ۱۱+ میلیارد رکورد)"
    : "ProxyNova COMB (۱۱+ میلیارد رکورد نشتی)";
  const url = `https://api.proxynova.com/comb?query=${encodeURIComponent(needle)}&start=0&limit=60`;
  const res = await safeApiFetch(url, { headers: { Accept: "application/json" }, env, cacheNs: `comb_${kind}`, cacheKey: needle, bypassCache });
  if (!res.ok) {
    return { key: `proxynova_${kind}`, label: combLabel, status: "unavailable", category: "breach", summary: "دیتاست ProxyNova COMB در دسترس نبود.", evidence: [] };
  }
  const lines = res.json && Array.isArray(res.json.lines) ? res.json.lines : null;
  if (!lines) {
    return { key: `proxynova_${kind}`, label: combLabel, status: "unavailable", category: "breach", summary: "پاسخ غیرمنتظره از ProxyNova COMB دریافت شد.", evidence: [] };
  }

  let matchCount = 0;
  let hasWeakShape = false;
  const maskedDomains = new Set();
  const shapeLabels = new Set();

  for (const rawLine of lines) {
    if (typeof rawLine !== "string") continue;
    const colonIdx = rawLine.indexOf(":");
    const ident = (colonIdx >= 0 ? rawLine.slice(0, colonIdx) : rawLine).trim().toLowerCase();
    const rawPw = colonIdx >= 0 ? rawLine.slice(colonIdx + 1) : "";
    if (!ident) continue;
    let isExact = false;
    if (kind === "email") isExact = ident === needle;
    else if (kind === "username") isExact = ident === needle || ident.startsWith(`${needle}@`);
    else if (kind === "numeric_id") isExact = ident === needle;
    if (!isExact) continue;
    matchCount += 1;
    if (ident.includes("@")) maskedDomains.add(maskEmailAddress(ident, { strictMaskDomain: isGroup }));
    if (rawPw) {
      // Zero-retention: analyze shape & immediately discard rawPw
      const shape = describePasswordShape(rawPw);
      shapeLabels.add(shape.label);
      if (shape.weak) hasWeakShape = true;
    }
  }

  if (matchCount === 0) {
    return { key: `proxynova_${kind}`, label: combLabel, status: "clean", category: "breach", confidence: "observed", summary: "تطابق دقیقی در مجموعه داده‌های افشاشدهٔ COMB یافت نشد.", evidence: [] };
  }
  const sampleNote = maskedDomains.size ? ` (نمونه: ${[...maskedDomains].slice(0, 2).join("، ")})` : "";
  const shapeNote = shapeLabels.size ? ` · الگوی رمز لو رفته: ${[...shapeLabels].slice(0, 2).join(" / ")}` : "";
  return {
    key: `proxynova_${kind}`,
    label: combLabel,
    status: "hit",
    category: "breach",
    severity: "critical",
    confidence: "observed",
    points: Math.min(34 + matchCount * 3, 46),
    hasCredentialLeak: true,
    combHits: matchCount,
    combHasWeakShape: hasWeakShape,
    breachEntries: [{ name: "COMB", date: "", source: "ProxyNova COMB", dataClasses: ["email", "password"], passwordRisk: hasWeakShape ? "EasyToCrack" : "Unknown" }],
    summary: `${matchCount} رکورد دقیق در COMB دیده شد${sampleNote}${shapeNote}. (خود رمزها ذخیره/نمایش داده نمی‌شوند)`,
    evidence: [{ source: "proxynova-comb", url: "https://www.proxynova.com/tools/comb", detail: `${matchCount} matched credential(s); raw passwords stripped` }],
  };
}

// ── Layer 3c: LeakCheck Public API (with numeric/hex guard from user-scanner) ─
function leakCheckUnsupportedReason(kind, clean) {
  if (kind !== "username") return null;
  if (/^[0-9]{6,}$/.test(clean)) return "یوزرنیم تمام‌عددی (۶+ رقم) توسط LeakCheck به عنوان شماره تلفن تلقی می‌شود";
  if (/^[0-9a-fA-F]{24,64}$/.test(clean)) return "رشته هگزادسیمال ۲۴–۶۴ رقمی در LeakCheck به عنوان هش ایمیل پردازش می‌شود";
  return null;
}

async function inspectLeakCheckPublic(kind, identifier, { env = null, bypassCache = false, delayBeforeMs = 0 } = {}) {
  const clean = String(identifier || "").trim();
  if (!clean || (kind === "username" && clean.length < 3)) return null;
  const skipWhy = leakCheckUnsupportedReason(kind, clean);
  if (skipWhy) {
    return { key: `leakcheck_${kind}`, label: "LeakCheck Public Breach Index", status: "unavailable", category: "breach", summary: `${skipWhy}.`, evidence: [] };
  }
  if (delayBeforeMs > 0) await sleepMs(delayBeforeMs);
  const url = `https://leakcheck.io/api/public?check=${encodeURIComponent(clean)}`;
  const res = await safeApiFetch(url, { headers: { Accept: "application/json" }, env, cacheNs: `lcp_${kind}`, cacheKey: clean.toLowerCase(), bypassCache });
  if (!res.ok) {
    return { key: `leakcheck_${kind}`, label: "LeakCheck Public Breach Index", status: "unavailable", category: "breach", summary: "سرویس LeakCheck Public موقتاً در دسترس نبود.", evidence: [] };
  }
  const json = res.json;
  if (!json || typeof json !== "object") {
    return { key: `leakcheck_${kind}`, label: "LeakCheck Public Breach Index", status: "unavailable", category: "breach", summary: "پاسخ غیرقابل‌خواندن از LeakCheck دریافت شد.", evidence: [] };
  }
  if (json.success === false) {
    const errText = String(json.error || "");
    if (/not found/i.test(errText)) {
      return { key: `leakcheck_${kind}`, label: "LeakCheck Public Breach Index", status: "clean", category: "breach", confidence: "observed", summary: "سابقه‌ای در پایگاه عمومی LeakCheck یافت نشد.", evidence: [] };
    }
    return { key: `leakcheck_${kind}`, label: "LeakCheck Public Breach Index", status: "unavailable", category: "breach", summary: `خطا یا محدودیت LeakCheck: ${sanitizeDisplayLabel(errText || "rate_limit", 48)}`, evidence: [] };
  }
  const found = Number(json.found || 0);
  const sources = Array.isArray(json.sources) ? json.sources : [];
  if (found <= 0 && !sources.length) {
    return { key: `leakcheck_${kind}`, label: "LeakCheck Public Breach Index", status: "clean", category: "breach", confidence: "observed", summary: "تطابقی در LeakCheck یافت نشد.", evidence: [] };
  }
  const fields = Array.isArray(json.fields) ? json.fields.slice(0, 6).map((f) => sanitizeDisplayLabel(f, 24)).filter(Boolean) : [];
  const breachEntries = sources.slice(0, 12).map((s) => ({
    name: sanitizeDisplayLabel(s?.name || "Unknown", 42),
    date: String(s?.date || "").slice(0, 10),
    source: "LeakCheck",
    dataClasses: fields,
  }));
  const srcList = breachEntries.slice(0, 5).map((s) => s.date ? `${s.name} (${s.date})` : s.name);
  const fieldNote = fields.length ? ` · فیلدهای افشاشده: ${fields.join("، ")}` : "";
  return {
    key: `leakcheck_${kind}`,
    label: "LeakCheck Public Breach Index",
    status: "hit",
    category: "breach",
    severity: fields.some((f) => /pass|hash|phone/i.test(f)) ? "critical" : "high",
    confidence: "observed",
    points: Math.min(26 + Math.max(found, sources.length) * 4, 44),
    hasCredentialLeak: true,
    breachEntries,
    summary: `در ${Math.max(found, sources.length)} نشت فهرست LeakCheck یافت شد${srcList.length ? `: ${srcList.join("، ")}` : ""}${fieldNote}.`,
    evidence: srcList.slice(0, 4).map((s) => ({ source: "leakcheck", url: "https://leakcheck.io/", detail: s })),
  };
}

// ── Layer 3d: LeakLens MCP Registry (Username & Phone, strict degraded check) ─
async function inspectLeakLens(type, identifier, { env = null, bypassCache = false } = {}) {
  const tool = type === "phone" ? "search_phone" : "search_username";
  const clean = String(identifier || "").trim();
  if (!clean || (type === "username" && clean.length < 3)) return null;
  const argVal = type === "phone" ? `+${clean.replace(/^\+/, "")}` : clean;
  const payload = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: tool, arguments: type === "phone" ? { phone: argVal } : { username: argVal } },
  });
  const res = await safeApiFetch("https://leaklens.org/api/mcp", {
    method: "POST",
    headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body: payload,
    timeoutMs: 4200,
    env,
    cacheNs: `ll_${type}`,
    cacheKey: argVal.toLowerCase(),
    bypassCache,
  });
  const key = type === "phone" ? "leaklens_phone" : "leaklens";
  const label = type === "phone" ? "LeakLens Breach Registry (تلفن)" : "LeakLens Breach Registry (MCP)";
  if (!res.ok) {
    return { key, label, status: "unavailable", category: "breach", summary: "پایگاه LeakLens موقتاً پاسخ نداد.", evidence: [] };
  }
  const envelope = res.json;
  const rawInner = envelope?.result?.content?.[0]?.text;
  const inner = tryJson(rawInner);
  if (!inner || typeof inner !== "object") {
    return { key, label, status: "unavailable", category: "breach", summary: "پاسخ نامعتبر از LeakLens دریافت شد.", evidence: [] };
  }
  if (!inner.isExposed && inner.degraded) {
    return { key, label, status: "unavailable", category: "breach", summary: "منبع بالادستی LeakLens دچار افت کیفیت بود؛ نتیجه بدون خطا تایید نشد.", evidence: [] };
  }
  if (!inner.isExposed) {
    return { key, label, status: "clean", category: "breach", confidence: "observed", summary: "تطابقی در ایندکس LeakLens یافت نشد.", evidence: [] };
  }
  const results = Array.isArray(inner.results) ? inner.results : [];
  const breachEntries = results.slice(0, 8).map((r) => ({
    name: sanitizeDisplayLabel(r?.database || r?.breach || r?.name || "LeakLens Match", 36),
    date: String(r?.date || "").slice(0, 10),
    source: "LeakLens",
    dataClasses: [],
  }));
  const dbs = breachEntries.map((b) => b.name).filter(Boolean);
  return {
    key,
    label,
    status: "hit",
    category: "breach",
    severity: "high",
    confidence: "observed",
    points: Math.min(24 + Math.max(Number(inner.exposedCount || 0), dbs.length) * 5, 40),
    hasCredentialLeak: true,
    breachEntries,
    summary: `در ${Math.max(Number(inner.exposedCount || 0), dbs.length || 1)} رکورد LeakLens ثبت شده است${dbs.length ? ` (${dbs.slice(0, 4).join("، ")})` : ""}.`,
    evidence: dbs.slice(0, 3).map((d) => ({ source: "leaklens", url: "https://leaklens.org/", detail: d })),
  };
}

// ── Layer 3e: XposedOrNot Breach + Paste Analytics (+24h Catalog) ──────
async function inspectXposedOrNotEmail(email, { env = null, bypassCache = false } = {}) {
  const clean = String(email || "").trim().toLowerCase();
  if (!isExplicitEmailQuery(clean)) return null;
  const res = await safeApiFetch(`https://api.xposedornot.com/v1/breach-analytics?email=${encodeURIComponent(clean)}`, {
    headers: { Accept: "application/json" },
    env,
    cacheNs: "xon",
    cacheKey: clean,
    bypassCache,
  });
  if (res.status === 404) {
    return { key: "xposedornot", label: "XposedOrNot Breach Analytics", status: "clean", category: "breach", confidence: "observed", summary: "ایمیل در پایگاه نشت‌های XposedOrNot ثبت نشده است.", evidence: [] };
  }
  if (!res.ok) {
    return {
      key: "xposedornot",
      label: "XposedOrNot Breach Analytics",
      status: "unavailable",
      category: "breach",
      summary: res.status === 429 ? "سقف ساعتی XposedOrNot پر شده است (دقایقی بعد با اسکن تازه بررسی کنید)." : "سرویس XposedOrNot موقتاً در دسترس نبود.",
      evidence: [],
    };
  }
  const json = res.json;
  if (!json || typeof json !== "object") {
    return { key: "xposedornot", label: "XposedOrNot Breach Analytics", status: "unavailable", category: "breach", summary: "پاسخ نامعتبر از XposedOrNot.", evidence: [] };
  }
  if (typeof json.Error === "string" && /not found/i.test(json.Error)) {
    return { key: "xposedornot", label: "XposedOrNot Breach Analytics", status: "clean", category: "breach", confidence: "observed", summary: "این ایمیل در پایگاه نشت‌های XposedOrNot یافت نشد.", evidence: [] };
  }
  // Support both nested { breaches_details: [...] } and flat array ExposedBreaches variants
  const rawDetails = Array.isArray(json?.ExposedBreaches?.breaches_details)
    ? json.ExposedBreaches.breaches_details
    : Array.isArray(json?.ExposedBreaches)
      ? json.ExposedBreaches
      : [];
  const siteStr = String(json?.BreachesSummary?.site || "").trim();
  const siteList = siteStr ? siteStr.split(";").map((s) => s.trim()).filter(Boolean) : [];
  const pasteCnt = Number(json?.PastesSummary?.cnt || 0)
    || (Array.isArray(json?.ExposedPastes?.pastes_details) ? json.ExposedPastes.pastes_details.length : 0);

  if (!rawDetails.length && !siteList.length && pasteCnt === 0) {
    return { key: "xposedornot", label: "XposedOrNot Breach Analytics", status: "clean", category: "breach", confidence: "observed", summary: "هیچ سابقهٔ افشایی در XposedOrNot یافت نشد.", evidence: [] };
  }

  const breachEntries = [];
  if (rawDetails.length) {
    for (const b of rawDetails) {
      const name = sanitizeDisplayLabel(b?.breach || "", 42);
      if (!name) continue;
      const fields = String(b?.xposed_data || "").split(";").map((x) => sanitizeDisplayLabel(x.trim(), 28)).filter(Boolean);
      breachEntries.push({
        name,
        date: String(b?.xposed_date || "").slice(0, 10),
        records: Number(b?.xposed_records || 0),
        passwordRisk: String(b?.password_risk || ""),
        domain: String(b?.domain || ""),
        industry: String(b?.industry || ""),
        source: "XposedOrNot",
        dataClasses: fields,
      });
    }
  } else {
    for (const s of siteList.slice(0, 20)) {
      breachEntries.push({ name: sanitizeDisplayLabel(s, 42), date: "", source: "XposedOrNot", dataClasses: [] });
    }
  }

  const names = [...new Set(breachEntries.map((b) => b.name))];
  const dataTypes = new Set(breachEntries.flatMap((b) => b.dataClasses));
  const plainRisk = Number(json?.BreachMetrics?.passwords_strength?.[0]?.PlainText || 0) > 0
    || Number(json?.BreachMetrics?.passwords_strength?.[0]?.EasyToCrack || 0) > 0
    || breachEntries.some((b) => /plain|easy/i.test(b.passwordRisk || ""));

  return {
    key: "xposedornot",
    label: "XposedOrNot Breach Analytics",
    status: "hit",
    category: "breach",
    severity: plainRisk || names.length >= 3 ? "critical" : "high",
    confidence: "observed",
    points: Math.min(28 + names.length * 4 + (plainRisk ? 10 : 0) + (pasteCnt > 0 ? 8 : 0), 50),
    hasCredentialLeak: true,
    pasteCount: pasteCnt,
    breachEntries,
    summary: `ایمیل در ${names.length} نشت داده (${names.slice(0, 4).join("، ")}) یافت شد${pasteCnt ? ` + ${pasteCnt} Paste عمومی` : ""}${dataTypes.size ? ` · داده‌های لو رفته: ${[...dataTypes].slice(0, 4).join("، ")}` : ""}.`,
    evidence: names.slice(0, 4).map((n) => ({ source: "xposedornot", url: "https://xposedornot.com/", detail: n })),
  };
}

// ── Layer 3f: Keyless Pastebin / Paste Dump Search (psbdmp.ws) ────────
async function inspectPastebinPsbdmp(email, { env = null, bypassCache = false } = {}) {
  const clean = String(email || "").trim().toLowerCase();
  if (!isExplicitEmailQuery(clean)) return null;
  const res = await safeApiFetch(`https://psbdmp.ws/api/v3/search/${encodeURIComponent(clean)}`, {
    headers: { Accept: "application/json" },
    timeoutMs: 3600,
    env,
    cacheNs: "psbdmp",
    cacheKey: clean,
    bypassCache,
  });
  if (res.status === 204) {
    return { key: "psbdmp", label: "Paste Sites (psbdmp.ws)", status: "clean", category: "breach", confidence: "observed", summary: "ردپایی از این ایمیل در آرشیو عمومی Pastebin یافت نشد.", evidence: [] };
  }
  if (!res.ok) {
    return { key: "psbdmp", label: "Paste Sites (psbdmp.ws)", status: "unavailable", category: "breach", summary: "سرویس جستجوی Paste (psbdmp) موقتاً در دسترس نبود.", evidence: [] };
  }
  const rows = Array.isArray(res.json) ? res.json : (Array.isArray(res.json?.data) ? res.json.data : null);
  if (!rows) {
    return { key: "psbdmp", label: "Paste Sites (psbdmp.ws)", status: "unavailable", category: "breach", summary: "پاسخ نامعتبر از سرویس psbdmp.", evidence: [] };
  }
  if (!rows.length) {
    return { key: "psbdmp", label: "Paste Sites (psbdmp.ws)", status: "clean", category: "breach", confidence: "observed", summary: "تطابقی در آرشیو Pastebin یافت نشد.", evidence: [] };
  }
  return {
    key: "psbdmp",
    label: "Paste Sites (psbdmp.ws)",
    status: "hit",
    category: "breach",
    severity: "high",
    confidence: "observed",
    points: Math.min(18 + rows.length * 4, 30),
    pasteCount: rows.length,
    summary: `ایمیل در ${rows.length} سند عمومی Paste (Pastebin/Paste.ee) مشاهده شد.`,
    evidence: rows.slice(0, 3).map((r) => ({
      source: "psbdmp",
      url: r?.id ? `https://pastebin.com/${encodeURIComponent(String(r.id))}` : "https://psbdmp.ws/",
      detail: sanitizeDisplayLabel(r?.time || r?.id || "Paste dump", 48),
    })),
  };
}

// ── Layer 3g: Gravatar SHA-256 v3 + OpenPGP VKS + Proton PKS ──────────
async function inspectGravatarSha256(email, { env = null, bypassCache = false } = {}) {
  const clean = String(email || "").trim().toLowerCase();
  if (!isExplicitEmailQuery(clean)) return null;
  const hash = await sha256Hex(clean);
  const res = await safeApiFetch(`https://api.gravatar.com/v3/profiles/${hash}`, {
    headers: { Accept: "application/json" },
    timeoutMs: 3600,
    env,
    cacheNs: "grav",
    cacheKey: hash,
    bypassCache,
  });
  if (res.status === 404) {
    return { key: "gravatar", label: "Gravatar (SHA-256 بدون ارسال ایمیل)", status: "clean", category: "identity", confidence: "confirmed", summary: "پروفایل عمومی Gravatar برای هش این ایمیل ثبت نشده است.", evidence: [], discoveredHandles: [], discoveredNames: [] };
  }
  if (!res.ok || !res.json) {
    return { key: "gravatar", label: "Gravatar (SHA-256 بدون ارسال ایمیل)", status: "unavailable", category: "identity", summary: "سرویس Gravatar در دسترس نبود.", evidence: [], discoveredHandles: [], discoveredNames: [] };
  }
  const j = res.json;
  const displayName = sanitizeDisplayLabel(j.display_name || "", 48);
  const verified = Array.isArray(j.verified_accounts) ? j.verified_accounts.filter((a) => !a.is_hidden && a.url) : [];
  const discoveredHandles = [];
  const evidence = [{ source: "gravatar", url: j.profile_url || `https://gravatar.com/${hash}`, detail: displayName ? `نام نمایشی: ${displayName}` : "پروفایل عمومی Gravatar" }];
  for (const acc of verified.slice(0, 6)) {
    evidence.push({ source: "gravatar-verified", url: acc.url, detail: `${sanitizeDisplayLabel(acc.service_label || "account", 24)} (تاییدشده)` });
    const p = extractPivotPlatformHandle(acc.url);
    if (p) discoveredHandles.push({ ...p, verifiedByOAuthOrProof: true });
  }
  return {
    key: "gravatar",
    label: "Gravatar (SHA-256 بدون ارسال ایمیل)",
    status: "hit",
    category: "identity",
    severity: verified.length ? "medium" : "low",
    confidence: "confirmed",
    points: verified.length ? 10 : 4,
    summary: `پروفایل Gravatar فعال است${displayName ? ` (${displayName})` : ""}${verified.length ? ` با ${verified.length} حساب متصل تاییدشده` : ""}.`,
    evidence,
    discoveredHandles,
    discoveredNames: displayName ? [displayName] : [],
  };
}

async function inspectOpenPgpAndProtonKeys(email, { isGroup = false, env = null, bypassCache = false } = {}) {
  const clean = String(email || "").trim().toLowerCase();
  if (!isExplicitEmailQuery(clean)) return null;
  const domain = clean.split("@")[1] || "";
  const isProtonish = /^(?:pm\.me|proton\.me|protonmail\.(?:com|ch))$/.test(domain);
  const reqs = [
    safeApiFetch(`https://keys.openpgp.org/vks/v1/by-email/${encodeURIComponent(clean)}`, {
      headers: { Accept: "text/plain, application/pgp-keys" },
      timeoutMs: 3600,
      env,
      cacheNs: "pgp_vks",
      cacheKey: clean,
      bypassCache,
    }),
  ];
  if (isProtonish) {
    reqs.push(
      safeApiFetch(`https://api.protonmail.ch/pks/lookup?op=get&search=${encodeURIComponent(clean)}`, {
        headers: { Accept: "text/plain, application/pgp-keys" },
        timeoutMs: 3400,
        env,
        cacheNs: "pgp_proton",
        cacheKey: clean,
        bypassCache,
      }),
    );
  }
  const [vksRes, protonRes] = await Promise.all(reqs);
  const keys = [];
  const names = [];
  const secondaryEmails = [];

  for (const r of [vksRes, protonRes]) {
    if (r?.ok && r.text) {
      const parsed = parseOpenPgpArmoredKey(r.text, clean);
      if (parsed) {
        keys.push(parsed.fingerprint);
        for (const n of parsed.names) if (!names.includes(n)) names.push(n);
        for (const se of parsed.secondaryEmails) if (!secondaryEmails.includes(se)) secondaryEmails.push(se);
      }
    }
  }
  if (!keys.length) {
    const anyReachable = vksRes?.status === 404 || protonRes?.status === 404;
    if (!anyReachable) {
      return { key: "openpgp", label: "کلیدهای عمومی PGP (OpenPGP VKS / Proton)", status: "unavailable", category: "identity", summary: "سرور کلیدهای PGP موقتاً پاسخ نداد.", evidence: [], discoveredEmails: [], discoveredNames: [] };
    }
    return { key: "openpgp", label: "کلیدهای عمومی PGP (OpenPGP VKS / Proton)", status: "clean", category: "identity", confidence: "confirmed", summary: "کلید عمومی تاییدشده‌ای در OpenPGP VKS ثبت نشده است.", evidence: [], discoveredEmails: [], discoveredNames: [] };
  }
  const maskedSecondary = secondaryEmails.slice(0, 3).map((e) => maskEmailAddress(e, { strictMaskDomain: isGroup }));
  return {
    key: "openpgp",
    label: "کلیدهای عمومی PGP (OpenPGP VKS / Proton)",
    status: "hit",
    category: "identity",
    severity: secondaryEmails.length ? "medium" : "low",
    confidence: "confirmed",
    points: secondaryEmails.length ? 10 : 3,
    summary: `کلید PGP عمومی تاییدشده پیدا شد (${keys[0].slice(0, 16)}…)${maskedSecondary.length ? ` · ایمیل ثانویهٔ ثبت‌شده روی کلید: ${maskedSecondary.join("، ")}` : ""}.`,
    evidence: [{ source: "openpgp", url: `https://keys.openpgp.org/search?q=${encodeURIComponent(clean)}`, detail: `Key fingerprint: ${keys[0].slice(0, 20)}` }],
    discoveredEmails: secondaryEmails.slice(0, 2),
    discoveredNames: names.slice(0, 2),
  };
}

// ── Layer 3h: GitHub Public API (Numeric ID, Reverse Author Email & Forward Email) ─
function buildGitHubHeaders(env) {
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const tok = String(env?.SYLVIE_GITHUB_OSINT_TOKEN || "").trim();
  if (tok) headers.Authorization = `Bearer ${tok}`;
  return headers;
}

async function inspectGitHubNumericId(numericId, env, { bypassCache = false } = {}) {
  const idStr = String(numericId || "").trim();
  const isChan = /^-100\d{6,17}$/.test(idStr);
  const searchTok = isChan ? idStr : (/^\d{6,20}$/.test(idStr) ? idStr : "");
  if (!searchTok) return null;
  const headers = buildGitHubHeaders(env);
  const useCodeEndpoint = Boolean(headers.Authorization);
  const endpoint = useCodeEndpoint
    ? `https://api.github.com/search/code?q=${encodeURIComponent(`"${searchTok}"`)}&per_page=5`
    : `https://api.github.com/search/issues?q=${encodeURIComponent(`"${searchTok}" telegram`)}&per_page=5`;
  const res = await safeApiFetch(endpoint, { headers, timeoutMs: 4200, env, cacheNs: "gh_id", cacheKey: searchTok, bypassCache });
  if (!res.ok) {
    return {
      key: "github_id",
      label: "جستجوی عمومی GitHub برای آیدی",
      status: "unavailable",
      category: "surface",
      summary: (res.status === 403 || res.status === 429) ? "سهمیهٔ ساعتی API گیت‌هاب موقتاً پر شده است." : "جستجوی عمومی گیت‌هاب در دسترس نبود.",
      evidence: [],
    };
  }
  const items = Array.isArray(res.json?.items) ? res.json.items : [];
  const exactHits = [];
  for (const it of items) {
    const textBlob = `${it?.title || ""} ${it?.body || ""} ${it?.path || ""} ${it?.repository?.full_name || ""}`;
    if (useCodeEndpoint || containsExactToken(textBlob, idStr)) {
      exactHits.push({ url: it?.html_url || "https://github.com", detail: sanitizeDisplayLabel(it?.repository?.full_name || it?.title || it?.path || "GitHub Match", 64) });
    }
  }
  if (!exactHits.length) {
    return { key: "github_id", label: "جستجوی عمومی GitHub برای آیدی", status: "clean", category: "surface", confidence: "observed", summary: `آیدی ${idStr} در ${useCodeEndpoint ? "کدهای عمومی" : "issue/گزارش‌های عمومی"} گیت‌هاب یافت نشد.`, evidence: [] };
  }
  return {
    key: "github_id",
    label: "جستجوی عمومی GitHub برای آیدی",
    status: "hit",
    category: "surface",
    severity: "medium",
    confidence: "observed",
    points: Math.min(18 + exactHits.length * 4, 30),
    hasCodeExposure: true,
    summary: `آیدی عددی در ${exactHits.length} مورد عمومی گیت‌هاب مشاهده شد.`,
    evidence: exactHits.slice(0, 3).map((h) => ({ source: "github", ...h })),
  };
}

async function inspectGitHubUsernameAndCommits(username, env, { isGroup = false, bypassCache = false, keySuffix = "github_username", linkedFromPrimaryBio = false } = {}) {
  const clean = normalizeUsername(username);
  if (!clean || clean.length > 39 || !/^[a-z0-9-]+$/i.test(clean)) return null;
  const headers = buildGitHubHeaders(env);
  const [userRes, commitRes] = await Promise.all([
    safeApiFetch(`https://api.github.com/users/${encodeURIComponent(clean)}`, { headers, timeoutMs: 4000, env, cacheNs: "gh_u", cacheKey: clean.toLowerCase(), bypassCache }),
    safeApiFetch(`https://api.github.com/search/commits?q=${encodeURIComponent(`author:${clean}`)}&per_page=30&sort=author-date`, { headers, timeoutMs: 4200, env, cacheNs: "gh_c", cacheKey: clean.toLowerCase(), bypassCache }),
  ]);

  const discoveredEmails = [];
  const pivotHandles = [];
  const discoveredNames = [];
  const outboundLinks = [];
  const evidence = [];
  let userExists = false;
  let linksToTelegram = false;
  let commitStatus = "unknown";

  if (userRes.ok && userRes.json?.login) {
    const uj = userRes.json;
    userExists = true;
    const bio = String(uj.bio || "");
    const blog = String(uj.blog || "");
    if (uj.name) discoveredNames.push(sanitizeDisplayLabel(uj.name, 48));
    if (blog) outboundLinks.push(blog);
    if (uj.twitter_username) {
      pivotHandles.push({ platform: "x", handle: String(uj.twitter_username), url: `https://x.com/${uj.twitter_username}`, verifiedByOAuthOrProof: false });
    }
    const bioParsed = extractEmailsAndLinksFromText(`${bio} ${blog}`);
    for (const h of bioParsed.pivotHandles) pivotHandles.push(h);
    linksToTelegram = linkedFromPrimaryBio || new RegExp(`(?:t\\.me\\/|telegram\\.me\\/|@)${escapeRegExp(clean)}\\b`, "i").test(`${bio} ${blog}`);
    evidence.push({
      source: "github-user",
      url: uj.html_url || `https://github.com/${clean}`,
      detail: `گیت‌هاب @${uj.login}${linksToTelegram ? " (لینک مستقیم به تلگرام/بیو)" : " (هم‌نامی پلتفرم)"}`,
    });
    if (uj.email && isExplicitEmailQuery(uj.email) && !/noreply\.github\.com$/i.test(uj.email)) {
      discoveredEmails.push(uj.email.toLowerCase());
    }
  }

  if (commitRes.status === 422 && /Search text is required|qualifiers only/i.test(commitRes.text)) {
    commitStatus = "clean_no_commits";
  } else if (commitRes.ok) {
    const items = Array.isArray(commitRes.json?.items) ? commitRes.json.items : [];
    const realEmails = new Set();
    let noreplyOnly = true;
    for (const c of items) {
      const em = String(c?.commit?.author?.email || "").trim().toLowerCase();
      if (!isExplicitEmailQuery(em)) continue;
      if (/users\.noreply\.github\.com$/i.test(em)) continue;
      noreplyOnly = false;
      realEmails.add(em);
    }
    if (realEmails.size) {
      commitStatus = "exposed_email";
      for (const e of realEmails) if (!discoveredEmails.includes(e)) discoveredEmails.push(e);
    } else {
      commitStatus = items.length && noreplyOnly ? "good_noreply" : "clean_no_commits";
    }
  } else if (commitRes.status === 403 || commitRes.status === 429) {
    commitStatus = "rate_limited";
  } else {
    commitStatus = "unavailable";
  }

  if (commitStatus === "exposed_email") {
    const maskedList = discoveredEmails.slice(0, 3).map((e) => maskEmailAddress(e, { strictMaskDomain: isGroup }));
    return {
      key: keySuffix,
      label: linkedFromPrimaryBio ? `GitHub پیوت بیو (@${clean})` : "GitHub پروفایل و ایمیل کامیت‌ها",
      status: "hit",
      category: "identity",
      severity: "medium",
      confidence: linksToTelegram ? "observed" : "probable",
      points: linksToTelegram ? 24 : 14,
      hasCodeExposure: true,
      summary: `حساب @${clean} در گیت‌هاب دارای کامیت با ایمیل واقعی است (${maskedList.join("، ")})؛ توجه: هدر ایمیل کامیت قابل جعل است و صرفاً سرنخ احتمالی است.`,
      evidence,
      discoveredEmails: linksToTelegram ? discoveredEmails.slice(0, 2) : [],
      pivotHandles,
      discoveredNames,
      outboundLinks,
      linkedFromPrimaryBio,
      displayName: discoveredNames[0] || "",
      handle: clean,
    };
  }
  if (userExists) {
    return {
      key: keySuffix,
      label: linkedFromPrimaryBio ? `GitHub پیوت بیو (@${clean})` : "GitHub پروفایل و ایمیل کامیت‌ها",
      status: "hit",
      category: "identity",
      severity: "low",
      confidence: linksToTelegram ? "probable" : "unverified",
      points: linksToTelegram ? 10 : 4,
      summary: linksToTelegram
        ? `حساب GitHub @${clean} متصل به بیو/تلگرام پیدا شد${commitStatus === "good_noreply" ? " (ایمیل کامیت‌ها با noreply محافظت شده)" : ""}.`
        : `یک حساب هم‌نام @${clean} در GitHub وجود دارد (هم‌نامی تاییدنشده؛ بدون پیوند قطعی به اکانت تلگرام).`,
      evidence,
      discoveredEmails: linksToTelegram ? discoveredEmails.slice(0, 1) : [],
      pivotHandles,
      discoveredNames,
      outboundLinks,
      linkedFromPrimaryBio,
      displayName: discoveredNames[0] || "",
      handle: clean,
    };
  }
  if (userRes.status === 404) {
    return { key: keySuffix, label: "GitHub پروفایل و ایمیل کامیت‌ها", status: "clean", category: "identity", confidence: "confirmed", summary: `حساب @${clean} در GitHub وجود ندارد.`, evidence: [], discoveredEmails: [] };
  }
  return { key: keySuffix, label: "GitHub پروفایل و ایمیل کامیت‌ها", status: "unavailable", category: "identity", summary: "سرویس GitHub موقتاً پاسخ نداد یا سقف درخواست پر بود.", evidence: [], discoveredEmails: [] };
}

async function inspectGitHubEmailAndNpm(email, env, { bypassCache = false } = {}) {
  const clean = String(email || "").trim().toLowerCase();
  if (!isExplicitEmailQuery(clean)) return [];
  const headers = buildGitHubHeaders(env);
  const [ghRes, npmRes] = await Promise.all([
    safeApiFetch(`https://api.github.com/search/commits?q=${encodeURIComponent(`author-email:${clean}`)}&per_page=15`, {
      headers, timeoutMs: 4000, env, cacheNs: "gh_em", cacheKey: clean, bypassCache,
    }),
    safeApiFetch(`https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(clean)}&size=5`, {
      headers: { Accept: "application/json" }, timeoutMs: 3600, env, cacheNs: "npm_em", cacheKey: clean, bypassCache,
    }),
  ]);

  const out = [];
  if (ghRes.ok && ghRes.json) {
    const items = Array.isArray(ghRes.json.items) ? ghRes.json.items : [];
    const logins = [...new Set(items.map((it) => it?.author?.login).filter(Boolean))];
    if (logins.length) {
      out.push({
        key: "github_author_email",
        label: "GitHub (ردپای ایمیل در کامیت‌ها)",
        status: "hit",
        category: "identity",
        severity: "medium",
        confidence: "confirmed",
        points: 14,
        hasCodeExposure: true,
        summary: `این ایمیل در کامیت‌های عمومی گیت‌هاب به اکانت‌های ${logins.slice(0, 3).map((l) => `@${l}`).join("، ")} متصل است.`,
        evidence: logins.slice(0, 3).map((l) => ({ source: "github-commit", url: `https://github.com/${encodeURIComponent(l)}`, detail: `@${l}` })),
        discoveredHandles: logins.slice(0, 2).map((l) => ({ platform: "github", handle: l, url: `https://github.com/${l}`, verifiedByOAuthOrProof: true })),
      });
    } else {
      out.push({ key: "github_author_email", label: "GitHub (ردپای ایمیل در کامیت‌ها)", status: "clean", category: "identity", confidence: "observed", summary: "این ایمیل با اکانت تاییدشده‌ای در کامیت‌های عمومی GitHub دیده نشد.", evidence: [] });
    }
  } else {
    out.push({ key: "github_author_email", label: "GitHub (ردپای ایمیل در کامیت‌ها)", status: "unavailable", category: "identity", summary: "جستجوی ایمیل کامیت GitHub موقتاً در دسترس نبود.", evidence: [] });
  }

  if (npmRes.ok && npmRes.json && Array.isArray(npmRes.json.objects)) {
    const pkgs = [];
    for (const obj of npmRes.json.objects) {
      const p = obj?.package;
      if (!p) continue;
      const emailsInPkg = [
        p?.publisher?.email,
        ...(Array.isArray(p?.maintainers) ? p.maintainers.map((m) => m?.email) : []),
      ].filter(Boolean).map((x) => String(x).toLowerCase());
      if (emailsInPkg.includes(clean)) pkgs.push(String(p.name || ""));
    }
    if (pkgs.length) {
      out.push({
        key: "npm_email",
        label: "npm Registry (انتشار پکیج عمومی)",
        status: "hit",
        category: "identity",
        severity: "low",
        confidence: "confirmed",
        points: 8,
        summary: `ایمیل به عنوان منتشرکننده در ${pkgs.length} پکیج عمومی npm ثبت شده است (${pkgs.slice(0, 3).join("، ")}).`,
        evidence: pkgs.slice(0, 3).map((n) => ({ source: "npm", url: `https://www.npmjs.com/package/${encodeURIComponent(n)}`, detail: n })),
      });
    } else {
      out.push({ key: "npm_email", label: "npm Registry (انتشار پکیج عمومی)", status: "clean", category: "identity", confidence: "observed", summary: "ایمیل در پکیج‌های عمومی npm یافت نشد.", evidence: [] });
    }
  }
  return out;
}

// ── Layer 3i: Extended Cross-Platform Profiles (Keybase, GitLab, Dev.to, DockerHub, HN, Bluesky) ─
async function inspectCrossPlatformProfiles(username, { env = null, bypassCache = false } = {}) {
  const clean = normalizeUsername(username);
  if (!clean) return [];
  const tasks = [];

  if (/^[a-z0-9_]{1,20}$/i.test(clean)) {
    tasks.push((async () => {
      const res = await safeApiFetch(`https://keybase.io/_/api/1.0/user/lookup.json?username=${encodeURIComponent(clean.toLowerCase())}`, {
        headers: { Accept: "application/json" }, env, cacheNs: "kb", cacheKey: clean.toLowerCase(), bypassCache,
      });
      if (!res.ok || res.status === 429) {
        return { key: "keybase", label: "Keybase Verified Identity Graph", status: "unavailable", category: "identity", summary: "سرویس Keybase در دسترس نبود.", evidence: [] };
      }
      const j = res.json;
      const code = Number(j?.status?.code ?? -1);
      if (code === 205) {
        return { key: "keybase", label: "Keybase Verified Identity Graph", status: "clean", category: "identity", confidence: "confirmed", summary: "حساب Keybase با این یوزرنیم ثبت نشده است.", evidence: [] };
      }
      if (code !== 0 || !j?.them) {
        return { key: "keybase", label: "Keybase Verified Identity Graph", status: "unavailable", category: "identity", summary: "پاسخ نامعتبر از Keybase.", evidence: [] };
      }
      const proofsRaw = Array.isArray(j.them?.proofs_summary?.all) ? j.them.proofs_summary.all : [];
      const verified = proofsRaw.filter((p) => Number(p?.state) === 1);
      const proofNames = verified.map((p) => `${sanitizeDisplayLabel(p.proof_type, 16)}:${sanitizeDisplayLabel(p.nametag, 24)}`).slice(0, 5);
      const pivotHandles = [];
      for (const p of verified) {
        if (p.service_url) {
          const ph = extractPivotPlatformHandle(p.service_url);
          if (ph) pivotHandles.push({ ...ph, verifiedByOAuthOrProof: true });
        }
      }
      return {
        key: "keybase",
        label: "Keybase Verified Identity Graph",
        status: "hit",
        category: "identity",
        severity: verified.length ? "medium" : "low",
        confidence: verified.length ? "probable" : "unverified",
        points: verified.length ? 12 : 4,
        summary: verified.length
          ? `پروفایل Keybase هم‌نام دارای ${verified.length} پیوند تاییدشده است (${proofNames.join("، ")}) — احتمال لو رفتن گراف هویتی در صورت یکسان‌بودن یوزرنیم.`
          : `پروفایل Keybase هم‌نام برای @${clean} وجود دارد (بدون اثبات متقابل تاییدشده).`,
        evidence: [{ source: "keybase", url: `https://keybase.io/${encodeURIComponent(clean.toLowerCase())}`, detail: proofNames.join(", ") || "Keybase profile" }],
        pivotHandles,
      };
    })());
  }

  // Dev.to (OAuth github_username/twitter_username) + GitLab + Docker Hub + HN + Bluesky
  if (/^[a-z0-9_-]{1,30}$/i.test(clean)) {
    tasks.push((async () => {
      const low = clean.toLowerCase();
      const [hn, bsky, gl, devto] = await Promise.all([
        safeApiFetch(`https://hacker-news.firebaseio.com/v0/user/${encodeURIComponent(low)}.json`, { headers: { Accept: "application/json" }, timeoutMs: 3200, env, cacheNs: "hn", cacheKey: low, bypassCache }),
        safeApiFetch(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(`${low}.bsky.social`)}`, { headers: { Accept: "application/json" }, timeoutMs: 3200, env, cacheNs: "bsky", cacheKey: low, bypassCache }),
        safeApiFetch(`https://gitlab.com/api/v4/users?username=${encodeURIComponent(low)}`, { headers: { Accept: "application/json" }, timeoutMs: 3200, env, cacheNs: "gl", cacheKey: low, bypassCache }),
        safeApiFetch(`https://dev.to/api/users/by_username?url=${encodeURIComponent(low)}`, { headers: { Accept: "application/json" }, timeoutMs: 3200, env, cacheNs: "devto", cacheKey: low, bypassCache }),
      ]);
      const foundOn = [];
      const evidence = [];
      const pivotHandles = [];
      let anyReachable = false;

      if (hn.ok && hn.status < 500) {
        anyReachable = true;
        if (hn.json?.id) {
          foundOn.push("Hacker News");
          evidence.push({ source: "hackernews", url: `https://news.ycombinator.com/user?id=${encodeURIComponent(hn.json.id)}`, detail: `HN: ${hn.json.id}` });
        }
      }
      if (bsky.status === 200 || bsky.status === 400 || bsky.status === 404) {
        anyReachable = true;
        if (bsky.ok && bsky.json?.handle) {
          foundOn.push("Bluesky");
          evidence.push({ source: "bluesky", url: `https://bsky.app/profile/${encodeURIComponent(bsky.json.handle)}`, detail: `Bluesky: ${bsky.json.handle}` });
        }
      }
      if (gl.ok && Array.isArray(gl.json)) {
        anyReachable = true;
        const gUser = gl.json.find((u) => String(u?.username || "").toLowerCase() === low);
        if (gUser) {
          foundOn.push("GitLab");
          evidence.push({ source: "gitlab", url: gUser.web_url || `https://gitlab.com/${low}`, detail: `GitLab: ${sanitizeDisplayLabel(gUser.name || low, 32)}` });
        }
      }
      if (devto.status === 200 || devto.status === 404) {
        anyReachable = true;
        if (devto.ok && devto.json?.username) {
          foundOn.push("Dev.to");
          evidence.push({ source: "devto", url: `https://dev.to/${encodeURIComponent(devto.json.username)}`, detail: `Dev.to: ${devto.json.username}` });
          if (devto.json.github_username) {
            pivotHandles.push({ platform: "github", handle: String(devto.json.github_username), url: `https://github.com/${devto.json.github_username}`, verifiedByOAuthOrProof: true });
          }
          if (devto.json.twitter_username) {
            pivotHandles.push({ platform: "x", handle: String(devto.json.twitter_username), url: `https://x.com/${devto.json.twitter_username}`, verifiedByOAuthOrProof: true });
          }
        }
      }

      if (!anyReachable) {
        return { key: "social_reuse", label: "هم‌نامی پلتفرم‌های دیگر (GitLab / Dev.to / HN / Bluesky)", status: "unavailable", category: "identity", summary: "سرویس‌های بررسی هم‌نامی در دسترس نبودند.", evidence: [], pivotHandles: [] };
      }
      if (!foundOn.length) {
        return { key: "social_reuse", label: "هم‌نامی پلتفرم‌های دیگر (GitLab / Dev.to / HN / Bluesky)", status: "clean", category: "identity", confidence: "observed", summary: "هم‌نامی در GitLab / Dev.to / Hacker News / Bluesky مشاهده نشد.", evidence: [], pivotHandles: [] };
      }
      return {
        key: "social_reuse",
        label: "هم‌نامی پلتفرم‌های دیگر (GitLab / Dev.to / HN / Bluesky)",
        status: "hit",
        category: "identity",
        severity: "low",
        confidence: pivotHandles.length ? "probable" : "unverified",
        points: pivotHandles.length ? 8 : 4,
        summary: `هم‌نامی احتمالی در ${foundOn.join("، ")} دیده شد${pivotHandles.length ? ` (با حساب متصل OAuth)` : " (هم‌نامی به تنهایی مالکیت مشترک را ثابت نمی‌کند)"}.`,
        evidence,
        pivotHandles,
      };
    })());
  }

  return Promise.all(tasks);
}

// ── Layer 3j: Domain & Email-Domain DNS Security + Dual CT Logs ──────
async function inspectDomainSecurityAndCt(domain, { mode = "domain_full", isGroup = false, env = null, bypassCache = false } = {}) {
  const dom = String(domain || "").trim().toLowerCase();
  if (!isExplicitDomainQuery(dom)) return [];

  const tasks = [];
  // 1) Cloudflare DNS-over-HTTPS (MX + SPF + DMARC) — super fast & keyless
  tasks.push((async () => {
    const [mxRes, txtRes, dmarcRes] = await Promise.all([
      safeApiFetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(dom)}&type=MX`, { headers: { Accept: "application/dns-json" }, timeoutMs: 3000, env, cacheNs: "doh_mx", cacheKey: dom, bypassCache }),
      safeApiFetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(dom)}&type=TXT`, { headers: { Accept: "application/dns-json" }, timeoutMs: 3000, env, cacheNs: "doh_txt", cacheKey: dom, bypassCache }),
      safeApiFetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(`_dmarc.${dom}`)}&type=TXT`, { headers: { Accept: "application/dns-json" }, timeoutMs: 3000, env, cacheNs: "doh_dm", cacheKey: dom, bypassCache }),
    ]);
    if (!mxRes.ok && !txtRes.ok && !dmarcRes.ok) {
      return { key: "domain_dns", label: "امنیت ایمیل دامنه (MX / SPF / DMARC)", status: "unavailable", category: "infra", summary: "استعلام DNS-over-HTTPS برای دامنه در دسترس نبود.", evidence: [] };
    }
    const mxCount = Array.isArray(mxRes.json?.Answer) ? mxRes.json.Answer.length : 0;
    const hasSpf = Array.isArray(txtRes.json?.Answer) && txtRes.json.Answer.some((a) => /v=spf1/i.test(String(a?.data || "")));
    const hasDmarc = Array.isArray(dmarcRes.json?.Answer) && dmarcRes.json.Answer.some((a) => /v=DMARC1/i.test(String(a?.data || "")));
    if (hasSpf && hasDmarc) {
      return { key: "domain_dns", label: "امنیت ایمیل دامنه (MX / SPF / DMARC)", status: "clean", category: "infra", confidence: "confirmed", summary: `دامنه ${dom} دارای رکوردهای محافظتی SPF و DMARC (${mxCount} سرور MX) است.`, evidence: [] };
    }
    const missing = [!hasSpf && "SPF", !hasDmarc && "DMARC"].filter(Boolean);
    return {
      key: "domain_dns",
      label: "امنیت ایمیل دامنه (MX / SPF / DMARC)",
      status: "hit",
      category: "infra",
      severity: "low",
      confidence: "confirmed",
      points: 6,
      domainMissingDmarcOrSpf: true,
      summary: `دامنه ${dom} فاقد رکورد ${missing.join(" و ")} است — خطر جعل ایمیل (Spoofing) و فیشینگ با نام این دامنه.`,
      evidence: [{ source: "doh", url: `https://cloudflare-dns.com/`, detail: `Missing: ${missing.join(", ")}` }],
    };
  })());

  // 2) Dual CT logs (crt.sh + Cert Spotter) for full domain scan
  if (mode === "domain_full") {
    tasks.push((async () => {
      const [crtRes, csRes] = await Promise.all([
        safeApiFetch(`https://crt.sh/?q=${encodeURIComponent(`%.${dom}`)}&output=json&limit=100`, { headers: { Accept: "application/json" }, timeoutMs: 4200, env, cacheNs: "crt", cacheKey: dom, bypassCache }),
        safeApiFetch(`https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(dom)}&include_subdomains=true&expand=dns_names`, { headers: { Accept: "application/json" }, timeoutMs: 4000, env, cacheNs: "cs", cacheKey: dom, bypassCache }),
      ]);
      const subs = new Set();
      const ctEmails = new Set();
      let reachable = false;

      if (crtRes.ok && Array.isArray(crtRes.json)) {
        reachable = true;
        for (const r of crtRes.json) {
          for (const line of String(r?.name_value || "").split(/\s+/)) {
            const c = line.trim().toLowerCase().replace(/^\*\./, "");
            if (c.endsWith(dom)) subs.add(c);
          }
          const blob = JSON.stringify(r);
          for (const m of blob.matchAll(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,18}/g)) {
            if (m[0].toLowerCase().endsWith(`@${dom}`)) ctEmails.add(m[0].toLowerCase());
          }
        }
      }
      if (csRes.ok && Array.isArray(csRes.json)) {
        reachable = true;
        for (const r of csRes.json) {
          for (const d of (r?.dns_names || [])) {
            const c = String(d || "").trim().toLowerCase().replace(/^\*\./, "");
            if (c.endsWith(dom)) subs.add(c);
          }
        }
      }
      if (!reachable) {
        return { key: "ct_logs", label: "گواهی‌های TLS و لاگ‌های CT (crt.sh / CertSpotter)", status: "unavailable", category: "surface", summary: "لاگ‌های Certificate Transparency موقتاً در دسترس نبودند.", evidence: [] };
      }
      if (!subs.size && !ctEmails.size) {
        return { key: "ct_logs", label: "گواهی‌های TLS و لاگ‌های CT (crt.sh / CertSpotter)", status: "clean", category: "surface", confidence: "confirmed", summary: `ساب‌دامین یا ایمیل افشاشده‌ای در گواهی‌های TLS برای ${dom} یافت نشد.`, evidence: [] };
      }
      const maskedEmails = [...ctEmails].slice(0, 3).map((e) => maskEmailAddress(e, { strictMaskDomain: isGroup }));
      return {
        key: "ct_logs",
        label: "گواهی‌های TLS و لاگ‌های CT (crt.sh / CertSpotter)",
        status: "hit",
        category: "surface",
        severity: ctEmails.size ? "medium" : "low",
        confidence: "confirmed",
        points: ctEmails.size ? 14 : 6,
        summary: `${subs.size} نام دامنه/ساب‌دامین در لاگ عمومی CT ثبت شده است${maskedEmails.length ? ` · ایمیل یافت‌شده در گواهی: ${maskedEmails.join("، ")}` : ""}.`,
        evidence: [{ source: "ct-logs", url: `https://crt.sh/?q=${encodeURIComponent(dom)}`, detail: `Subdomains: ${subs.size}` }],
      };
    })());
  }
  return Promise.all(tasks);
}

// ── Layer 3k: k-Anonymity Password Exposure Check (HIBP Range + XON Anon) ─
async function inspectPasswordKAnonymity(parsedPass, { env = null, bypassCache = false } = {}) {
  const fullSha1 = parsedPass.mode === "raw"
    ? await sha1Hex(parsedPass.rawValue)
    : parsedPass.hex.length === 40
      ? parsedPass.hex
      : "";
  const prefix5 = (fullSha1 || parsedPass.hex).slice(0, 5).toUpperCase();
  const suffix35 = fullSha1.length === 40 ? fullSha1.slice(5) : "";

  // Zero out raw password immediately
  parsedPass.rawValue = "";

  const res = await safeApiFetch(`https://api.pwnedpasswords.com/range/${prefix5}`, {
    headers: { "Add-Padding": "true", Accept: "text/plain" },
    timeoutMs: 4200,
    env,
    cacheNs: "hibp_range",
    cacheKey: prefix5,
    bypassCache,
  });

  if (!res.ok || !res.text) {
    return {
      key: "pwned_passwords",
      label: "HIBP Pwned Passwords (k-Anonymity)",
      status: "unavailable",
      category: "breach",
      summary: "سرویس بررسی k-Anonymity رمز عبور در دسترس نبود.",
      evidence: [],
    };
  }
  const lines = res.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (suffix35) {
    for (const line of lines) {
      const [sfx, cntRaw] = line.split(":");
      if (String(sfx || "").trim().toUpperCase() === suffix35) {
        const count = Number.parseInt(String(cntRaw || "0").trim(), 10) || 1;
        return {
          key: "pwned_passwords",
          label: "HIBP Pwned Passwords (k-Anonymity)",
          status: "hit",
          category: "breach",
          severity: "critical",
          confidence: "confirmed",
          points: 45,
          hasCredentialLeak: true,
          hasPwnedPasswordHit: true,
          summary: `🚨 این هش رمز عبور دقیقاً ${count.toLocaleString("en-US")} بار در نشت‌های شناخته‌شده دیده شده است — فوراً این رمز را در همه سرویس‌ها تغییر دهید!`,
          evidence: [{ source: "pwnedpasswords", url: "https://haveibeenpwned.com/Passwords", detail: `k-Anonymity prefix ${prefix5} matched (${count} seen)` }],
        };
      }
    }
    return {
      key: "pwned_passwords",
      label: "HIBP Pwned Passwords (k-Anonymity)",
      status: "clean",
      category: "breach",
      confidence: "confirmed",
      summary: `با روش k-Anonymity (ارسال فقط ۵ کاراکتر اول ${prefix5}) تطابقی برای این هش در HIBP Pwned Passwords یافت نشد.`,
      evidence: [],
    };
  }

  // Only 5-char prefix supplied: report non-zero candidates honestly without guessing
  const nonZero = lines.filter((l) => {
    const c = Number.parseInt(String(l.split(":")[1] || "0"), 10);
    return c > 0;
  }).length;
  return {
    key: "pwned_passwords",
    label: "HIBP Pwned Passwords (k-Anonymity)",
    status: "clean",
    category: "breach",
    confidence: "observed",
    summary: `بازه‌ی پیشوند ${prefix5} دریافت شد (${nonZero} پسوند فعال در کل جهان). برای تطبیق دقیق بدون لو رفتن رمز، ۴۰ کاراکتر هش SHA-1 کامل را با sha1:<40hex> ارسال کنید.`,
    evidence: [],
  };
}

// ── Layer 4: Optional Keyed Pro Sources ─────────────────────────────────
async function inspectOptionalKeyedSources({ numericId, username, email, phone, env, isPrivate, bypassCache = false }) {
  const tasks = [];
  const hibpKey = String(env?.HIBP_API_KEY || "").trim();
  if (hibpKey && email && isPrivate) {
    tasks.push((async () => {
      const url = `https://haveibeenpwned.com/api/v3/breachedaccount/${encodeURIComponent(email)}?truncateResponse=false`;
      const res = await safeApiFetch(url, { headers: { "hibp-api-key": hibpKey, Accept: "application/json" }, env, cacheNs: "hibp3", cacheKey: email, bypassCache });
      if (res.status === 404) {
        return { key: "hibp", label: "Have I Been Pwned v3", status: "clean", category: "breach", confidence: "confirmed", summary: "در پایگاه Have I Been Pwned ثبت نشده است.", evidence: [] };
      }
      if (!res.ok) {
        return { key: "hibp", label: "Have I Been Pwned v3", status: "unavailable", category: "breach", summary: "خطا یا محدودیت نرخ در HIBP v3.", evidence: [] };
      }
      const arr = res.json;
      if (!Array.isArray(arr) || !arr.length) {
        return { key: "hibp", label: "Have I Been Pwned v3", status: "clean", category: "breach", confidence: "confirmed", summary: "نشتی در HIBP یافت نشد.", evidence: [] };
      }
      const breachEntries = arr.map((b) => ({
        name: sanitizeDisplayLabel(b?.Title || b?.Name || "Breach", 40),
        date: String(b?.BreachDate || "").slice(0, 10),
        records: Number(b?.PwnCount || 0),
        source: "HIBP",
        dataClasses: Array.isArray(b?.DataClasses) ? b.DataClasses : [],
      }));
      const names = breachEntries.slice(0, 6).map((b) => b.name);
      return {
        key: "hibp",
        label: "Have I Been Pwned v3",
        status: "hit",
        category: "breach",
        severity: "critical",
        confidence: "confirmed",
        points: Math.min(32 + arr.length * 4, 48),
        hasCredentialLeak: true,
        breachEntries,
        summary: `در ${arr.length} نشت HIBP تایید شد: ${names.slice(0, 4).join("، ")}.`,
        evidence: names.slice(0, 4).map((n) => ({ source: "hibp", url: "https://haveibeenpwned.com/", detail: n })),
      };
    })());
  }

  const leakOsintKey = String(env?.LEAKOSINT_API_KEY || "").trim();
  const targetForOsint = numericId || username || email || phone;
  if (leakOsintKey && targetForOsint) {
    tasks.push((async () => {
      const body = JSON.stringify({ token: leakOsintKey, request: String(targetForOsint), limit: 5, lang: "en" });
      const res = await safeApiFetch("https://leakosintapi.com/", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body });
      if (!res.ok) return { key: "leakosint", label: "LeakOSINT Multi-Index", status: "unavailable", category: "breach", summary: "سرویس LeakOSINT پاسخ نداد.", evidence: [] };
      const j = res.json;
      if (!j || j["Error code"]) return { key: "leakosint", label: "LeakOSINT Multi-Index", status: "unavailable", category: "breach", summary: "کلید یا سهمیهٔ LeakOSINT در دسترس نبود.", evidence: [] };
      const list = j.List && typeof j.List === "object" ? Object.entries(j.List) : [];
      const realDbs = list.filter(([k]) => k && k !== "No results found");
      if (!realDbs.length) return { key: "leakosint", label: "LeakOSINT Multi-Index", status: "clean", category: "breach", confidence: "observed", summary: "رکوردی در LeakOSINT یافت نشد.", evidence: [] };
      const dbNames = realDbs.slice(0, 5).map(([k]) => sanitizeDisplayLabel(k, 36));
      return {
        key: "leakosint",
        label: "LeakOSINT Multi-Index",
        status: "hit",
        category: "breach",
        severity: "high",
        confidence: "observed",
        points: Math.min(28 + realDbs.length * 5, 45),
        hasCredentialLeak: true,
        breachEntries: dbNames.map((n) => ({ name: n, date: "", source: "LeakOSINT", dataClasses: [] })),
        summary: `تطابق در ${realDbs.length} دیتابیس ایندکس LeakOSINT (${dbNames.join("، ")})؛ جزئیات حساس ماسک/حذف شد.`,
        evidence: dbNames.map((d) => ({ source: "leakosint", url: "https://leakosint.com/", detail: d })),
      };
    })());
  }

  const leakCheckKey = String(env?.LEAKCHECK_API_KEY || "").trim();
  const targetForLc = (email && isPrivate) ? email : (phone && isPrivate) ? phone : (username || null);
  const lcType = (email && isPrivate) ? "email" : (phone && isPrivate) ? "phone" : "username";
  if (leakCheckKey && targetForLc) {
    tasks.push((async () => {
      const url = `https://leakcheck.io/api/v2/query/${encodeURIComponent(targetForLc)}?type=${lcType}`;
      const res = await safeApiFetch(url, { headers: { "X-API-Key": leakCheckKey, Accept: "application/json" }, env, cacheNs: `lc2_${lcType}`, cacheKey: targetForLc, bypassCache });
      if (!res.ok) return { key: "leakcheck_v2", label: "LeakCheck Pro (v2)", status: "unavailable", category: "breach", summary: "سرویس LeakCheck v2 در دسترس نبود یا محدودیت نرخ داشت.", evidence: [] };
      const j = res.json;
      if (!j || j.success === false) return { key: "leakcheck_v2", label: "LeakCheck Pro (v2)", status: "unavailable", category: "breach", summary: "پاسخ نامعتبر از LeakCheck v2.", evidence: [] };
      const found = Number(j.found || 0);
      const list = Array.isArray(j.result) ? j.result : [];
      if (found <= 0 && !list.length) return { key: "leakcheck_v2", label: "LeakCheck Pro (v2)", status: "clean", category: "breach", confidence: "confirmed", summary: "تطابقی در ایندکس LeakCheck v2 یافت نشد.", evidence: [] };
      const breachEntries = list.map((r) => ({
        name: sanitizeDisplayLabel(r?.source?.name || r?.origin || "Breach", 38),
        date: String(r?.source?.breach_date || r?.collected || "").slice(0, 10),
        source: "LeakCheck v2",
        dataClasses: Array.isArray(r?.fields) ? r.fields : [],
      })).filter((b) => b.name);
      const sources = [...new Set(breachEntries.map((b) => b.name))];
      return {
        key: "leakcheck_v2",
        label: "LeakCheck Pro (v2)",
        status: "hit",
        category: "breach",
        severity: "critical",
        confidence: "confirmed",
        points: Math.min(30 + Math.max(found, list.length) * 4, 46),
        hasCredentialLeak: true,
        breachEntries,
        summary: `تایید در ${Math.max(found, list.length)} رکورد LeakCheck Pro${sources.length ? `: ${sources.slice(0, 4).join("، ")}` : ""} (جزئیات خام گذرواژه حذف شد).`,
        evidence: sources.slice(0, 4).map((s) => ({ source: "leakcheck-v2", url: "https://leakcheck.io/", detail: s })),
      };
    })());
  }

  // EmailRep is keyed-only as of 2026 (unauthenticated returns 429) — NEVER query without EMAILREP_API_KEY
  const emailRepKey = String(env?.EMAILREP_API_KEY || "").trim();
  if (emailRepKey && email && isPrivate) {
    tasks.push((async () => {
      const res = await safeApiFetch(`https://emailrep.io/${encodeURIComponent(email)}`, {
        headers: { Key: emailRepKey, Accept: "application/json" }, env, cacheNs: "erep", cacheKey: email, bypassCache,
      });
      if (!res.ok || !res.json) return { key: "emailrep", label: "EmailRep Reputation", status: "unavailable", category: "breach", summary: "سرویس EmailRep در دسترس نبود.", evidence: [] };
      const j = res.json;
      const leaked = Boolean(j?.details?.data_breach || j?.details?.credentials_leaked);
      if (!leaked) return { key: "emailrep", label: "EmailRep Reputation", status: "clean", category: "breach", confidence: "observed", summary: `امتیاز شهرت ایمیل: ${sanitizeDisplayLabel(j.reputation || "good", 16)} (بدون پرچم نشت).`, evidence: [] };
      return {
        key: "emailrep",
        label: "EmailRep Reputation",
        status: "hit",
        category: "breach",
        severity: j?.details?.credentials_leaked ? "high" : "medium",
        confidence: "observed",
        points: j?.details?.credentials_leaked ? 22 : 12,
        hasCredentialLeak: Boolean(j?.details?.credentials_leaked),
        summary: `EmailRep سابقهٔ نشت/افشای اعتبار برای این ایمیل ثبت کرده است (شهرت: ${sanitizeDisplayLabel(j.reputation || "medium", 16)}).`,
        evidence: [{ source: "emailrep", url: "https://emailrep.io/", detail: `reputation:${j.reputation}` }],
      };
    })());
  }

  const customUrl = String(env?.BREACH_API_URL || "").trim();
  if (customUrl) {
    tasks.push((async () => {
      const headers = { Accept: "application/json" };
      const cKey = String(env?.BREACH_API_KEY || "").trim();
      const cHdr = String(env?.BREACH_API_KEY_HEADER || "Authorization").trim();
      if (cKey && /^[A-Za-z0-9_-]{1,64}$/.test(cHdr)) headers[cHdr] = cKey;
      const u = new URL(customUrl);
      if (numericId) u.searchParams.set("id", numericId);
      if (username) u.searchParams.set("username", username);
      if (email && isPrivate) u.searchParams.set("email", email);
      if (phone && isPrivate) u.searchParams.set("phone", phone);
      const res = await safeApiFetch(u.toString(), { headers, validateUrl: true });
      if (!res.ok || !res.json || typeof res.json !== "object") {
        return { key: "custom_breach", label: "منبع اختصاصی مالک (Breach API)", status: "unavailable", category: "breach", summary: "منبع اختصاصی تنظیم‌شده در دسترس نبود.", evidence: [] };
      }
      const j = res.json;
      const exposed = Boolean(j.exposed || j.found > 0 || (Array.isArray(j.hits) && j.hits.length));
      if (!exposed) return { key: "custom_breach", label: "منبع اختصاصی مالک (Breach API)", status: "clean", category: "breach", confidence: "observed", summary: "منبع اختصاصی مالک موردی گزارش نکرد.", evidence: [] };
      return {
        key: "custom_breach",
        label: "منبع اختصاصی مالک (Breach API)",
        status: "hit",
        category: "breach",
        severity: "high",
        confidence: "observed",
        points: 30,
        hasCredentialLeak: true,
        summary: stripUnsafeCredentials(sanitizeDisplayLabel(j.summary || `${j.found || j.hits?.length || 1} تطابق در منبع اختصاصی یافت شد.`, 140)),
        evidence: [{ source: "custom-api", url: u.origin, detail: "Custom breach API match" }],
      };
    })());
  }

  return Promise.all(tasks);
}

// ── Remediation & Security Hardening Advisor (Deterministic) ──────────
export function buildExposureAdvice({
  hits = [],
  numericId = null,
  username = null,
  kind = "user",
  epochInfo = null,
  hasEmailPivot = false,
  isPrivate = false,
  cleanCount = 0,
  insufficientEvidence = false,
  domainMissingDmarcOrSpf = false,
  hasPwnedPassword = false,
}) {
  const steps = [];
  const hasInfostealer = hits.some((h) => h.isInfostealer);
  const hasCredential = hits.some((h) => h.hasCredentialLeak);
  const hasCode = hits.some((h) => h.hasCodeExposure);
  const hasSurfaceId = hits.some((h) => h.key === "web_id_surface" || h.key === "github_id");
  const hasBioEmail = hits.some((h) => h.key === "tme_public" && /ایمیل عمومی/.test(h.summary || ""));
  const hasWaybackOrIndex = hits.some((h) => h.key === "wayback_tme" || h.key === "web_username_surface");
  const hasCrossPlatform = hits.some((h) => h.key === "keybase" || h.key === "social_reuse" || h.key === "github_username" || h.key === "gravatar");

  if (hits.length > 0 && (hasInfostealer || hasCredential || hasCode || hasSurfaceId || hasBioEmail || hasWaybackOrIndex || hasPwnedPassword || domainMissingDmarcOrSpf)) {
    if (hasInfostealer) {
      steps.push({
        priority: "🔴 فوری",
        title: "اول دستگاه را پاکسازی کنید، بعد رمزها را عوض کنید",
        detail: "چون سابقهٔ بدافزار سرقت اطلاعات (Infostealer) دیده شد، اگر بدون پاکسازی دستگاه رمز را عوض کنید دوباره دزدیده می‌شود. یک اسکن کامل ضدبدافزار بزنید و نشست‌های Active Sessions تلگرام را همین الان Terminate کنید.",
      });
    }
    if (hasCredential || hasPwnedPassword) {
      steps.push({
        priority: "🔴 فوری",
        title: "تغییر گذرواژه‌ها و فعال‌سازی تایید دومرحله‌ای (2FA)",
        detail: "گذرواژهٔ سرویس‌های آسیب‌دیده و هر حسابی که رمز مشابه داشته را با رمز منحصربه‌فرد جدید (یا Passkey) جایگزین کنید؛ برای تلگرام حتماً Two-Step Verification (Cloud Password) بگذارید یا رمز آن را عوض کنید.",
      });
    }
    if (hasBioEmail) {
      steps.push({
        priority: "🟠 مهم",
        title: "حذف ایمیل از بیوی عمومی تلگرام",
        detail: "ایمیل درج‌شده در بیو توسط ربات‌های جمع‌آوری داده (Scraper) اسکن و به فیشینگ یا اسپم وصل می‌شود؛ در صورت نیاز از ایمیل مستعار (Alias) استفاده کنید.",
      });
    }
    if (hasCode) {
      steps.push({
        priority: "🟠 مهم",
        title: "محافظت از ایمیل و شناسه در کدهای عمومی (GitHub)",
        detail: "در تنظیمات گیت‌هاب گزینهٔ «Keep my email addresses private» را فعال کنید و آیدی عددی تلگرام یا توکن‌ها را از فایل‌ها و Issueهای عمومی پاک کرده و تاریخچه را بازنویسی/چرخش کلید بدهید.",
      });
    }
    if (hasSurfaceId || hasWaybackOrIndex) {
      steps.push({
        priority: "🟠 مهم",
        title: "شکستن پیوند بین آیدی عددی ثابت و هویت بیرونی",
        detail: "آیدی عددی تلگرام قابل تغییر نیست، اما پیوند آن را می‌توان برید: ۱) در تلگرام Forwarded Messages ← Nobody بگذارید، ۲) Phone Number ← Nobody و Who can find me ← My Contacts کنید، ۳) در صورت نیاز @username را تغییر دهید و حذف کش قدیمی را از گوگل/Wayback بخواهید.",
      });
    }
    if (domainMissingDmarcOrSpf) {
      steps.push({
        priority: "🟠 مهم",
        title: "تنظیم رکوردهای DNS ایمیل (SPF و DMARC)",
        detail: "برای جلوگیری از ارسال ایمیل جعلی (Phishing/Spoofing) با نام دامنه شما، رکوردهای TXT مربوط به v=spf1 و _dmarc (v=DMARC1; p=quarantine/reject) را تنظیم کنید.",
      });
    }
    if (hasCrossPlatform) {
      steps.push({
        priority: "🟡 تکمیلی",
        title: "جداسازی یوزرنیم تلگرام از سایر پلتفرم‌ها",
        detail: "یکسان‌بودن @username در تلگرام با گیت‌هاب/Keybase/شبکه‌های اجتماعی همبستگی هویتی می‌سازد؛ برای اکانت‌های حساس از نام کاربری غیرتکراری استفاده کنید.",
      });
    }
  } else {
    steps.push({
      priority: "🔐 گام ۱",
      title: "قفل کامل حریم خصوصی ضد-OSINT در تلگرام",
      detail: "Settings → Privacy & Security: شماره تلفن روی Nobody و Who can find me by my number روی My Contacts (حیاتی برای جلوگیری از کشف آیدی از روی شماره)، Forwarded Messages روی Nobody، و Calls → Peer-to-Peer روی My Contacts یا Never (جلوگیری از لو رفتن IP).",
    });
    steps.push({
      priority: "🔑 گام ۲",
      title: "تایید دومرحله‌ای + پاکسازی نشست‌های فعال",
      detail: "رمز دوعاملی (Two-Step Verification) با ایمیل بازیابی امن فعال کنید، کد قفل برنامه (Passcode) بگذارید و در بخش Devices نشست‌های قدیمی را پاک و Auto-Terminate Inactive را روی ۱ تا ۳ ماه تنظیم کنید.",
    });
    if (username) {
      steps.push({
        priority: "🧩 گام ۳",
        title: "مدیریت سطح تماس یوزرنیم عمومی",
        detail: `داشتن یوزرنیم عمومی (@${username}) پیدا کردن و ایندکس شدن حساب را آسان می‌کند؛ اگر این حساب صرفاً شخصی است، حذف یوزرنیم یا استفاده از یوزرنیم متفاوت از بقیهٔ شبکه‌ها امنیت را چند برابر می‌کند.`,
      });
    } else if (numericId && !hasEmailPivot) {
      steps.push({
        priority: "🔎 گام ۳",
        title: isPrivate ? "بررسی تکمیلی ایمیل متصل (اختیاری)" : "پیشنهاد بررسی ایمیل در گفتگوی خصوصی",
        detail: isPrivate
          ? "چون این اکانت @username یا ایمیل عمومی نداشت و اغلب دیتابیس‌های افشا با ایمیل/یوزرنیم فهرست می‌شوند، برای اطمینان کامل می‌توانید ایمیل خودتان را در همین پیوی با دستور `/idcheck ایمیل` چک کنید."
          : "بیشتر دیتابیس‌های افشا با ایمیل یا یوزرنیم جستجو می‌شوند؛ برای بررسی ایمیل متصل، از ربات در گفتگوی خصوصی استفاده کنید.",
      });
    }
    if (epochInfo?.era && !epochInfo.isSystem && kind === "user") {
      steps.push({
        priority: "🛡 گام ۴",
        title: "بهداشت ضد فیشینگ و کلاهبرداری",
        detail: "پیش‌نمایش لینک‌ها در چت‌های ناشناس را محدود کنید، دانلود خودکار فایل‌های اجرایی/APK را خاموش نگه دارید و هرگز کد ورود ۵ رقمی تلگرام یا رمز دومرحله‌ای را وارد ربات یا لینک ناشناس نکنید.",
      });
    }
  }

  if ((cleanCount === 0 && !hits.length) || insufficientEvidence) {
    steps.unshift({
      priority: "⚠️ توجه",
      title: "پوشش منابع اصلی نشت ناکامل بود",
      detail: "به دلیل محدودیت موقت منابع بیرونی یا حالت حریم خصوصی، پاک بودن قطعی قابل تایید نیست؛ دقایقی دیگر با دکمه «اسکن تازه» دوباره بررسی کنید.",
    });
  }
  return steps.slice(0, 5);
}

// ── Evidence Snapshot Drawer Helper (for interactive "🔬 شواهد کامل") ─
export async function getStoredExposureEvidenceHtml(env, evidenceId, requesterKey) {
  const rec = isolateEvidenceStore.get(evidenceId);
  if (rec && rec.expiresAt > Date.now() && (!rec.ownerKey || rec.ownerKey === requesterKey)) {
    return rec.html;
  }
  const kv = env?.SYLVIE_KV;
  if (kv && typeof kv.get === "function") {
    try {
      const raw = await kv.get(`sylvie:idexp_ev:${evidenceId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && (!parsed.ownerKey || parsed.ownerKey === requesterKey)) return parsed.html;
      }
    } catch {}
  }
  return null;
}

async function storeExposureEvidenceHtml(env, ownerKey, html) {
  const token = (await sha256Hex(`${ownerKey}|${Date.now()}|${Math.random()}`)).slice(0, 12);
  const expiresAt = Date.now() + 2 * 60 * 60 * 1000;
  if (isolateEvidenceStore.size >= MAX_EVIDENCE_CACHE) {
    const oldest = isolateEvidenceStore.keys().next().value;
    if (oldest) isolateEvidenceStore.delete(oldest);
  }
  isolateEvidenceStore.set(token, { expiresAt, ownerKey, html });
  const kv = env?.SYLVIE_KV;
  if (kv && typeof kv.put === "function" && !isPrivacyMode(env)) {
    await kv.put(`sylvie:idexp_ev:${token}`, JSON.stringify({ ownerKey, html }), { expirationTtl: 7200 }).catch(() => {});
  }
  return token;
}

export function buildIdExposureDeepQueuePayload({ numericId, username, email, phone, domain, chatId, isPrivate }) {
  return {
    kind: "idcheck_deep",
    chatId: String(chatId || ""),
    numericId: numericId || null,
    username: username || null,
    email: isPrivate ? (email || null) : null,
    phone: isPrivate ? (phone || null) : null,
    domain: domain || null,
  };
}

// ── Main Orchestrator ─────────────────────────────────────────────────
export async function runIdExposureInvestigation({
  env,
  token,
  identities,
  query = "",
  chatId,
  isPrivate = false,
  isGroup = false,
  callerIsOwner = false,
  isUserbotSurface = false,
  lookupViaUserbot = null,
  surface = null,
  vpsOnline = false,
} = {}) {
  const parsedFlags = splitIdCheckFlags(query);
  const rawQ = parsedFlags.query;
  const bypassCache = parsedFlags.bypassCache;

  // Privacy guard in group chats: block explicit email / phone / pass lookups publicly
  const passQuery = parsePasswordCheckQuery(rawQ);
  if (isGroup && rawQ && (isExplicitEmailQuery(rawQ) || isExplicitPhoneQuery(rawQ) || passQuery)) {
    return {
      action: "group_sensitive_blocked",
      html: `🔒 <b>بررسی مستقیم ایمیل یا شماره تلفن در گروه مجاز نیست</b>\n<blockquote>برای حفظ حریم خصوصی اعضا و جلوگیری از افشای اطلاعات شخصی در چت عمومی، لطفاً بررسی مستقیم ایمیل، شماره تلفن یا هش گذرواژه را فقط در گفتگوی خصوصی با ربات انجام دهید.\n└ 💡 در گروه می‌توانید با <code>/idcheck</code> (خودتان)، ریپلای یا <code>/idcheck @username</code> وضعیت آیدی تلگرام را بررسی کنید.</blockquote>`,
      inlineKeyboard: null,
    };
  }

  let explicitEmail = isExplicitEmailQuery(rawQ) ? rawQ.toLowerCase() : null;
  let explicitPhone = isExplicitPhoneQuery(rawQ) ? `+${rawQ.replace(/\D/g, "")}` : null;
  let explicitDomain = (!explicitEmail && !explicitPhone && isExplicitDomainQuery(rawQ))
    ? rawQ.toLowerCase().replace(/^https?:\/\//, "").split(/[/?#]/)[0]
    : null;

  let targetRec = null;
  if (!explicitEmail && !explicitPhone && !explicitDomain && !passQuery) {
    const resolved = await resolveTargetIdentity({
      env,
      token,
      identities,
      query: rawQ,
      chatId,
      isPrivate,
      isGroup,
      callerIsOwner,
      isUserbotSurface,
      lookupViaUserbot,
      detailed: false,
    });
    if (resolved?.matches?.length) {
      targetRec = resolved.matches.find((m) => m && m.id && !m.isSystemProxy) || resolved.matches[0];
    } else if (rawQ && /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z][A-Za-z0-9_]{2,63})\/?$/i.test(rawQ)) {
      const m = rawQ.match(/([A-Za-z][A-Za-z0-9_]{2,63})\/?$/);
      targetRec = { id: null, name: `@${m[1]}`, username: normalizeUsername(m[1]), kind: "user" };
    } else if (rawQ && /^@[A-Za-z][A-Za-z0-9_]{2,63}$/.test(rawQ)) {
      targetRec = { id: null, name: rawQ, username: normalizeUsername(rawQ), kind: "user" };
    } else {
      return {
        action: "not_found",
        html: resolved?.html || `⚠️ <b>هدف معتبری برای بررسی پیدا نشد</b>\n<blockquote>لطفاً آیدی عددی، <code>@username</code>، دامنه (مثل <code>example.com</code>)، یا در چت خصوصی ایمیل/شماره تلفن بفرستید، یا روی پیام کاربر موردنظر <b>ریپلای</b> بزنید و <code>/idcheck</code> بنویسید.</blockquote>`,
        replyKeyboard: !isUserbotSurface && isPrivate ? buildNativePickerReplyKeyboard() : null,
        inlineKeyboard: null,
      };
    }
  }

  let numericId = targetRec?.id ? String(targetRec.id) : null;
  let username = targetRec?.username ? normalizeUsername(targetRec.username) : null;
  const kind = targetRec?.kind || "user";
  const isBot = Boolean(targetRec?.isBot);
  const epochInfo = numericId ? estimateTelegramIdEpoch(numericId, { kind, isBot }) : null;

  if (epochInfo?.isSystem) {
    return {
      action: "system_id",
      target: { numericId, username, name: targetRec?.name },
      riskScore: 0,
      tier: "system",
      html: `🛡 <b>شناسایی حساب سیستمی تلگرام</b>\n<blockquote>🔢 آیدی <code>${escapeIdentityHtml(numericId)}</code> متعلق به سیستم رسمی تلگرام است (مانند فوروارد ناشناس یا سرویس اعلان) و حساب شخصی برای ممیزی افشا نیست.</blockquote>`,
      inlineKeyboard: null,
    };
  }

  const privacyLocked = isPrivacyMode(env);
  const checks = [];
  const discoveredEmails = explicitEmail ? [explicitEmail] : [];
  const discoveredNames = targetRec?.name ? [targetRec.name] : [];
  const discoveredPivotHandles = [];
  const discoveredOutboundLinks = [];
  let tmeMeta = null;
  let botChatInfo = null;
  let emailTraits = explicitEmail ? classifyEmailTraits(explicitEmail) : null;
  let xonCatalog = null;

  if (privacyLocked) {
    checks.push({
      key: "privacy_mode",
      label: "استعلام‌های سطح اینترنت",
      status: "unavailable",
      category: "surface",
      summary: "حالت سخت‌گیرانهٔ حریم خصوصی (SYLVIE_PRIVACY_MODE=1) فعال است و هیچ درخواستی به بیرون ارسال نشد.",
      evidence: [],
    });
  } else if (passQuery) {
    // Dedicated privacy-preserving k-Anonymity Password check
    const passRes = await inspectPasswordKAnonymity(passQuery, { env, bypassCache });
    if (passRes) checks.push(passRes);
  } else if (explicitPhone) {
    // Explicit PV phone audit: Hudson Rock + LeakLens + keyed LeakCheck v2
    const [hrPhone, llPhone, optPhone] = await Promise.all([
      inspectHudsonRock("phone", explicitPhone, { env, bypassCache }),
      inspectLeakLens("phone", explicitPhone, { env, bypassCache }),
      inspectOptionalKeyedSources({ phone: explicitPhone, env, isPrivate, bypassCache }),
    ]);
    if (hrPhone) checks.push(hrPhone);
    if (llPhone) checks.push(llPhone);
    if (Array.isArray(optPhone)) checks.push(...optPhone);
  } else if (explicitDomain) {
    // Explicit Domain Exposure audit (100% keyless)
    const [hrDom, wbDom, domDnsCt] = await Promise.all([
      inspectHudsonRock("domain", explicitDomain, { env, bypassCache }),
      inspectWayback(explicitDomain, "wayback_domain", "آرشیو تاریخی دامنه (Wayback)", { env, bypassCache }),
      inspectDomainSecurityAndCt(explicitDomain, { mode: "domain_full", isGroup, env, bypassCache }),
    ]);
    if (hrDom) checks.push(hrDom);
    if (wbDom) checks.push(wbDom);
    if (Array.isArray(domDnsCt)) checks.push(...domDnsCt);
  } else {
    // Pass 0: Enrich Telegram target from Bot API getChat (bio, active_usernames)
    if (numericId || username) {
      botChatInfo = await fetchTelegramBotChatBio(token, numericId, username);
      if (botChatInfo) {
        if (!numericId && botChatInfo.id) numericId = botChatInfo.id;
        if (!username && botChatInfo.username) username = botChatInfo.username;
        if (botChatInfo.name && !discoveredNames.includes(botChatInfo.name)) discoveredNames.push(botChatInfo.name);
        if (botChatInfo.bio) {
          const parsedBio = extractEmailsAndLinksFromText(botChatInfo.bio);
          for (const e of parsedBio.emails) if (!discoveredEmails.includes(e)) discoveredEmails.push(e);
          for (const l of parsedBio.links) if (!discoveredOutboundLinks.includes(l)) discoveredOutboundLinks.push(l);
          for (const ph of parsedBio.pivotHandles) discoveredPivotHandles.push(ph);
        }
      }
    }

    // Wave 1: Primary Telegram numericId + username checks
    const wave1 = [];
    if (username) wave1.push(inspectPublicTmeProfile(username, { botChatBio: botChatInfo?.bio || "", env, bypassCache }));
    if (numericId) wave1.push(inspectNumericIdSurfaceWeb(numericId, { shortIdRisk: Boolean(epochInfo?.shortIdRisk), env, bypassCache }));
    if (username) wave1.push(inspectUsernameSurfaceWeb(username, { env, bypassCache }));
    if (username) wave1.push(inspectWayback(`t.me/${username}`, "wayback_tme", "آرشیو تاریخی وب (Wayback Machine)", { env, bypassCache }));
    if (numericId) wave1.push(inspectGitHubNumericId(numericId, env, { bypassCache }));
    if (username) wave1.push(inspectGitHubUsernameAndCommits(username, env, { isGroup, bypassCache }));
    if (username) wave1.push(inspectHudsonRock("username", username, { env, bypassCache }));
    if (username) wave1.push(inspectProxyNovaComb("username", username, { isGroup, env, bypassCache }));
    else if (numericId && numericId.length >= 6) wave1.push(inspectProxyNovaComb("numeric_id", numericId, { isGroup, env, bypassCache }));
    if (username) wave1.push(inspectLeakCheckPublic("username", username, { env, bypassCache }));
    if (username) wave1.push(inspectLeakLens("username", username, { env, bypassCache }));
    if (username) wave1.push(inspectCrossPlatformProfiles(username, { env, bypassCache }));

    const wave1Settled = await Promise.allSettled(wave1);
    for (const s of wave1Settled) {
      if (s.status !== "fulfilled" || !s.value) continue;
      const val = Array.isArray(s.value) ? s.value : [s.value];
      for (const item of val) {
        if (!item) continue;
        checks.push(item);
        if (item.key === "tme_public") tmeMeta = item;
        if (Array.isArray(item.discoveredEmails)) {
          for (const em of item.discoveredEmails) if (!discoveredEmails.includes(em)) discoveredEmails.push(em);
        }
        if (Array.isArray(item.pivotHandles)) discoveredPivotHandles.push(...item.pivotHandles);
        if (Array.isArray(item.discoveredNames)) {
          for (const nm of item.discoveredNames) if (!discoveredNames.includes(nm)) discoveredNames.push(nm);
        }
        if (Array.isArray(item.outboundLinks)) {
          for (const ol of item.outboundLinks) if (!discoveredOutboundLinks.includes(ol)) discoveredOutboundLinks.push(ol);
        }
      }
    }

    // Wave 1.5 (Multi-hop Bio/OAuth Pivot): if t.me bio or Dev.to OAuth named a DIFFERENT GitHub handle, probe it!
    const diffGithubPivot = discoveredPivotHandles.find(
      (p) => p.platform === "github" && p.handle && (!username || p.handle.toLowerCase() !== username.toLowerCase()),
    );
    if (diffGithubPivot) {
      const ghPivotRes = await inspectGitHubUsernameAndCommits(diffGithubPivot.handle, env, {
        isGroup,
        bypassCache,
        keySuffix: "github_bio_pivot",
        linkedFromPrimaryBio: true,
      });
      if (ghPivotRes) {
        checks.push(ghPivotRes);
        if (Array.isArray(ghPivotRes.discoveredEmails)) {
          for (const em of ghPivotRes.discoveredEmails) if (!discoveredEmails.includes(em)) discoveredEmails.push(em);
        }
      }
    }

    // Wave 2: Email-pivot & identity/key/paste intelligence
    const pivotEmail = explicitEmail || discoveredEmails[0] || null;
    if (pivotEmail && (isPrivate || discoveredEmails.includes(pivotEmail))) {
      emailTraits = classifyEmailTraits(pivotEmail);
      const leakCheckCalledInWave1 = checks.some((c) => c.key === "leakcheck_username" && c.status !== "unavailable");

      const wave2 = [
        getXonBreachCatalog(env, (u, opts) => safeApiFetch(u, opts)),
        inspectXposedOrNotEmail(pivotEmail, { env, bypassCache }),
        inspectHudsonRock("email", pivotEmail, { env, bypassCache }),
        inspectLeakCheckPublic("email", pivotEmail, {
          env,
          bypassCache,
          delayBeforeMs: leakCheckCalledInWave1 ? 1050 : 0,
        }),
        inspectProxyNovaComb("email", pivotEmail, { isGroup, env, bypassCache }),
        inspectPastebinPsbdmp(pivotEmail, { env, bypassCache }),
        inspectGravatarSha256(pivotEmail, { env, bypassCache }),
        inspectOpenPgpAndProtonKeys(pivotEmail, { isGroup, env, bypassCache }),
        inspectGitHubEmailAndNpm(pivotEmail, env, { bypassCache }),
        inspectOptionalKeyedSources({ numericId, username, email: pivotEmail, env, isPrivate, bypassCache }),
      ];

      if (emailTraits && !emailTraits.isFreeProvider && !emailTraits.isDisposable) {
        wave2.push(inspectDomainSecurityAndCt(emailTraits.domain, { mode: "email_domain", isGroup, env, bypassCache }));
        wave2.push(inspectHudsonRock("domain", emailTraits.domain, { env, bypassCache }));
      }

      const wave2Settled = await Promise.allSettled(wave2);
      // First element was xonCatalog
      if (wave2Settled[0]?.status === "fulfilled" && wave2Settled[0].value instanceof Map) {
        xonCatalog = wave2Settled[0].value;
      }
      for (let i = 1; i < wave2Settled.length; i++) {
        const s = wave2Settled[i];
        if (s.status !== "fulfilled" || !s.value) continue;
        const val = Array.isArray(s.value) ? s.value : [s.value];
        for (const item of val) if (item) checks.push(item);
      }
    } else {
      const opt = await inspectOptionalKeyedSources({ numericId, username, email: null, env, isPrivate, bypassCache });
      if (Array.isArray(opt)) checks.push(...opt);
    }
  }

  // Deduplicate canonical breach records across all breach lanes
  const rawBreachEntries = [];
  for (const c of checks) {
    if (Array.isArray(c.breachEntries)) rawBreachEntries.push(...c.breachEntries);
  }
  const dedupedBreaches = dedupeBreachEntries(rawBreachEntries, xonCatalog);

  // Cross-corroborate any discovered cross-platform profiles
  const profileChecks = checks.filter((c) => c.key === "github_username" || c.key === "github_bio_pivot" || c.key === "keybase" || c.key === "social_reuse");
  const corroborated = corroborateCrossPlatformProfiles(profileChecks, {
    names: discoveredNames,
    urls: discoveredOutboundLinks,
    handles: username ? [username] : [],
  });
  for (let i = 0; i < profileChecks.length; i++) {
    const orig = profileChecks[i];
    const enriched = corroborated[i];
    if (orig && enriched) {
      orig.corroborationScore = enriched.corroborationScore;
      orig.corroborationTier = enriched.corroborationTier;
      orig.corroborationReasons = enriched.corroborationReasons;
      if (orig.status === "hit" && enriched.corroborationTier === "confirmed" && orig.confidence === "unverified") {
        orig.confidence = "probable";
      }
    }
  }

  // Compute professional risk score with Infostealer floor (>=76), recency, hash weakness & sufficiency
  const hits = checks.filter((c) => c.status === "hit");
  const clean = checks.filter((c) => c.status === "clean");
  const unavailable = checks.filter((c) => c.status === "unavailable");

  const hasInfostealer = hits.some((h) => h.isInfostealer);
  const stealerCount = hits.reduce((acc, h) => acc + Number(h.stealerCount || 0), 0);
  const combHit = hits.find((h) => h.key?.startsWith("proxynova_"));
  const pasteCount = hits.reduce((acc, h) => acc + Number(h.pasteCount || 0), 0);
  const surfaceHitCount = hits.filter((h) => h.category === "surface").length;

  const riskSummary = assessProfessionalExposureRisk({
    hasInfostealer,
    stealerCount,
    dedupedBreaches,
    combHits: combHit?.combHits || 0,
    combHasWeakShape: Boolean(combHit?.combHasWeakShape),
    pasteCount,
    surfaceHitCount,
    hasBioEmailOrPhone: hits.some((h) => h.key === "tme_public" && /ایمیل عمومی/.test(h.summary || "")),
    hasCommitEmail: hits.some((h) => h.hasCodeExposure),
    hasWaybackHistory: hits.some((h) => h.key?.startsWith("wayback")),
    emailTraits,
    domainMissingDmarcOrSpf: hits.some((h) => h.domainMissingDmarcOrSpf),
    hasPwnedPasswordHit: hits.some((h) => h.hasPwnedPasswordHit),
    checks,
  });

  const { riskScore, verdictTier } = riskSummary;
  let verdictBadge = "🟢 پاک در منابع بررسی‌شده";
  let meter = "🟩🟩🟩🟩🟩";
  if (verdictTier === "incomplete") {
    verdictBadge = "⚪️ پوشش ناکامل (بدون نتیجه قطعی)";
    meter = "⬜️⬜️⬜️⬜️⬜️";
  } else if (verdictTier === "critical") {
    verdictBadge = "🔴 ریسک بحرانی / افشای جدی";
    meter = "🟥🟥🟥🟥🟥";
  } else if (verdictTier === "high") {
    verdictBadge = "🟠 ریسک متوسط تا بالا";
    meter = "🟧🟧🟧🟧⬜️";
  } else if (verdictTier === "low") {
    verdictBadge = "🟡 ردپای عمومی / احتیاط";
    meter = "🟨🟨⬜️⬜️⬜️";
  }

  const advice = buildExposureAdvice({
    hits,
    numericId,
    username,
    kind,
    epochInfo,
    hasEmailPivot: discoveredEmails.length > 0,
    isPrivate,
    cleanCount: clean.length,
    insufficientEvidence: riskSummary.insufficientEvidence,
    domainMissingDmarcOrSpf: hits.some((h) => h.domainMissingDmarcOrSpf),
    hasPwnedPassword: hits.some((h) => h.hasPwnedPasswordHit),
  });

  const targetDisplay = explicitEmail
    ? maskEmailAddress(explicitEmail, { strictMaskDomain: isGroup })
    : explicitPhone
      ? maskPhoneNumber(explicitPhone)
      : explicitDomain
        ? explicitDomain
        : passQuery
          ? "بررسی k-Anonymity گذرواژه"
          : sanitizeDisplayLabel(targetRec?.name || botChatInfo?.name || (username ? `@${username}` : `User ${numericId}`), 44);

  const report = formatIdExposureReportHtml({
    targetDisplay,
    numericId,
    username,
    explicitEmail,
    explicitPhone,
    explicitDomain,
    passQuery,
    emailTraits,
    epochInfo,
    tmeMeta,
    dedupedBreaches,
    discoveredEmails,
    riskScore,
    riskDrivers: riskSummary.drivers,
    verdictTier,
    verdictBadge,
    meter,
    hits,
    clean,
    unavailable,
    advice,
    isGroup,
    isPrivate,
    privacyLocked,
  });

  // Save full evidence card for interactive "🔬 شواهد کامل" drill-down
  let evidenceToken = null;
  if (!isUserbotSurface) {
    const evHtml = buildIdExposureEvidenceHtml({
      targetDisplay,
      numericId,
      username,
      dedupedBreaches,
      checks,
      riskScore,
      verdictBadge,
      isGroup,
    });
    evidenceToken = await storeExposureEvidenceHtml(env, String(chatId || ""), evHtml);
  }

  const cbTarget = numericId
    ? `id:${numericId}`
    : username
      ? `u:${username}`
      : explicitDomain && explicitDomain.length <= 44
        ? `dom:${explicitDomain}`
        : null;

  const summaryForCopy = buildPlainCopySummary({
    targetDisplay,
    numericId,
    username,
    verdictBadge,
    riskScore,
    dedupedBreaches,
    hits,
    clean,
    unavailable,
    advice,
  });

  const deepQueueSpec = (isPrivate && callerIsOwner && (numericId || username || explicitEmail || explicitDomain))
    ? buildIdExposureDeepQueuePayload({ numericId, username, email: explicitEmail || discoveredEmails[0] || null, phone: explicitPhone, domain: explicitDomain, chatId, isPrivate })
    : null;

  const inlineKeyboard = !isUserbotSurface
    ? buildIdExposureKeyboard({
        cbTarget,
        numericId,
        isPrivate,
        summaryForCopy,
        evidenceToken,
        showDeepScan: Boolean(vpsOnline && deepQueueSpec),
        surface,
      })
    : null;

  return {
    action: "completed",
    target: {
      numericId,
      username,
      email: explicitEmail ? maskEmailAddress(explicitEmail, { strictMaskDomain: isGroup }) : null,
      phone: explicitPhone ? maskPhoneNumber(explicitPhone) : null,
      domain: explicitDomain || null,
      kind: explicitDomain ? "domain" : explicitPhone ? "phone" : passQuery ? "password" : kind,
    },
    riskScore,
    verdictTier,
    hitsCount: hits.length,
    cleanCount: clean.length,
    unavailableCount: unavailable.length,
    dedupedBreaches,
    checks,
    advice,
    deepQueueSpec,
    deepScanRequested: parsedFlags.deepScan,
    html: report,
    inlineKeyboard,
  };
}

// ── Pro Visual HTML Renderer (Telegram-safe HTML, 4096-capped) ────────
const CONFIDENCE_FA = {
  confirmed: "قطعی",
  observed: "مشاهده‌شده",
  probable: "احتمالی",
  unverified: "هم‌نامی تاییدنشده",
};

function formatIdExposureReportHtml({
  targetDisplay,
  numericId,
  username,
  explicitEmail,
  explicitPhone,
  explicitDomain,
  passQuery,
  emailTraits,
  epochInfo,
  tmeMeta,
  dedupedBreaches = [],
  discoveredEmails = [],
  riskScore,
  riskDrivers = [],
  verdictTier,
  verdictBadge,
  meter,
  hits,
  clean,
  unavailable,
  advice,
  isGroup,
  privacyLocked,
}) {
  const lines = [];
  lines.push(`🛡 <b>ممیزی امنیتی و بررسی افشای آیدی در سطح وب</b>`);
  lines.push(`━━━━━━━━━━━━━━━━━━━━━━`);

  const targetParts = [`👤 <b>هدف:</b> ${escapeIdentityHtml(targetDisplay)}`];
  if (numericId) targetParts.push(`🔢 <code>${escapeIdentityHtml(numericId)}</code>`);
  if (username) targetParts.push(`🏷 @${escapeIdentityHtml(username)}`);
  if (explicitDomain) targetParts.push(`🌐 <code>${escapeIdentityHtml(explicitDomain)}</code>`);
  lines.push(targetParts.join(" · "));

  if (epochInfo && !epochInfo.isSystem) {
    lines.push(`⏳ <b>حدود سابقهٔ آیدی:</b> ${escapeIdentityHtml(epochInfo.era)} <i>(تخمینی)</i>`);
  }
  if (emailTraits) {
    const tags = [];
    if (emailTraits.isFreeProvider) tags.push("سرویس‌دهنده رایگان");
    else tags.push(`دامنه اختصاصی (${emailTraits.domain})`);
    if (emailTraits.isDisposable) tags.push("⚠️ یک‌بارمصرف (Disposable)");
    if (emailTraits.isRoleAccount) tags.push("اکانت نقشی/عمومی (Role)");
    if (emailTraits.hasPlusAlias) tags.push(`مستعار + (${maskEmailAddress(emailTraits.baseEmail, { strictMaskDomain: isGroup })})`);
    lines.push(`📧 <b>ویژگی ایمیل:</b> ${escapeIdentityHtml(tags.join(" · "))}`);
  }
  if (passQuery?.hadRawInput) {
    lines.push(`⚠️ <i>توصیه امنیتی: متن رمز از گزارش حذف شد، اما برای حذف آن از تاریخچه تلگرام بهتر است پیام قبلی خودتان را پاک کنید و دفعه بعد از</i> <code>sha1:5CHAR</code> <i>استفاده کنید.</i>`);
  }
  if (tmeMeta?.tmeExtra && verdictTier !== "incomplete" && (!username || !new RegExp(`^@?${escapeRegExp(username)}$`, "i").test(tmeMeta.tmeExtra.trim()))) {
    lines.push(`📢 <b>وضعیت t.me:</b> ${escapeIdentityHtml(tmeMeta.tmeExtra.slice(0, 60))}`);
  }
  if (!explicitEmail && discoveredEmails.length) {
    const maskedDisc = discoveredEmails.slice(0, 2).map((e) => maskEmailAddress(e, { strictMaskDomain: isGroup }));
    lines.push(`🔗 <b>پیوت ایمیل کشف‌شده:</b> ${escapeIdentityHtml(maskedDisc.join("، "))}`);
  }

  lines.push(`\n📊 <b>امتیاز ریسک:</b> <b>${riskScore}/100</b> ${meter} · <b>${verdictBadge}</b>`);
  if (riskDrivers.length && hits.length) {
    lines.push(`🎯 <i>عوامل کلیدی: ${escapeIdentityHtml(riskDrivers.slice(0, 3).join(" · "))}</i>`);
  }

  if (dedupedBreaches.length > 0) {
    const bLines = dedupedBreaches.slice(0, 6).map((b) => {
      const yr = b.date ? ` (${escapeIdentityHtml(b.date)})` : "";
      const risk = b.passwordRisk ? ` · 🔐 ${escapeIdentityHtml(b.passwordRisk)}` : "";
      const corr = b.corroborated ? ` · ✅ تایید ${b.sources.length} منبع` : ` · ${escapeIdentityHtml(b.sources[0] || "OSINT")}`;
      return `• <b>${escapeIdentityHtml(b.canonicalName)}</b>${yr}${risk}${corr}`;
    });
    if (dedupedBreaches.length > 6) bLines.push(`<i>… و ${dedupedBreaches.length - 6} نشت یکتای دیگر.</i>`);
    lines.push(`\n💥 <b>فهرست یکتای نشت‌های داده‌ای (${dedupedBreaches.length})</b>\n<blockquote>${bLines.join("\n")}</blockquote>`);
  }

  if (hits.length) {
    const hitLines = hits.slice(0, 6).map((h) => {
      const conf = CONFIDENCE_FA[h.confidence] || "مشاهده‌شده";
      const icon = h.severity === "critical" ? "🚨" : h.severity === "high" ? "⚠️" : "🔎";
      const firstEv = h.evidence?.[0]?.url
        ? ` · <a href="${escapeIdentityHtml(h.evidence[0].url)}">منبع</a>`
        : "";
      return `${icon} <b>${escapeIdentityHtml(h.label)}</b> <i>(${conf})</i>\n└ ${escapeIdentityHtml(stripUnsafeCredentials(h.summary))}${firstEv}`;
    });
    if (hits.length > 6) {
      hitLines.push(`<i>… و ${hits.length - 6} یافتهٔ دیگر در جزئیات پایین / دکمه شواهد.</i>`);
    }
    lines.push(`\n🔍 <b>یافته‌ها و تطابق‌ها (${hits.length})</b>\n<blockquote>${hitLines.join("\n")}</blockquote>`);
  } else if (!privacyLocked) {
    const scopeNote = (!username && !explicitEmail && !explicitPhone && !explicitDomain && !passQuery)
      ? "بیشتر دیتابیس‌های افشا بر اساس ایمیل/یوزرنیم فهرست می‌شوند؛ این آیدی عددی در ایندکس‌های عمومی و منابع آزاد بررسی‌شده دیده نشد (اما نبود نتیجه در سطح وب تضمین ۱۰۰٪ نبود افشا در منابع بسته نیست)."
      : "در تمامی منابع آزاد بررسی‌شده، تطابق افشاشده‌ای برای این شناسه دیده نشد.";
    lines.push(`\n✅ <b>نتیجهٔ بررسی</b>\n<blockquote>${escapeIdentityHtml(scopeNote)}\n└ پوشش موفق: <b>${clean.length}</b> منبع پاک${unavailable.length ? ` · <b>${unavailable.length}</b> منبع ناموجود` : ""}</blockquote>`);
  }

  const adviceHeading = hits.length > 0
    ? `🛠 <b>اقدامات لازم و راهنمای پاکسازی</b>`
    : `🔐 <b>چطور امنیت این حساب را بیشتر کنیم؟</b>`;
  const adviceBody = advice.map((a) => `${a.priority} <b>${escapeIdentityHtml(a.title)}</b>\n└ ${escapeIdentityHtml(a.detail)}`).join("\n");
  lines.push(`\n${adviceHeading}\n<blockquote>${adviceBody}</blockquote>`);

  const drawer = [];
  if (hits.length > 6) {
    drawer.push(`🔺 <b>سایر یافته‌ها (${hits.length - 6}):</b>`);
    for (const eh of hits.slice(6)) drawer.push(`• ${escapeIdentityHtml(eh.label)} — ${escapeIdentityHtml(stripUnsafeCredentials(eh.summary))}`);
    drawer.push("");
  }
  if (clean.length) {
    drawer.push(`🟢 <b>منابع بررسی‌شده و پاک (${clean.length}):</b>`);
    for (const c of clean) drawer.push(`• ${escapeIdentityHtml(c.label)} — ${escapeIdentityHtml(c.summary)}`);
  }
  if (unavailable.length) {
    drawer.push(`\n⚪️ <b>منابع در دسترس‌نبوده / ناموفق (${unavailable.length}):</b>`);
    for (const u of unavailable) drawer.push(`• ${escapeIdentityHtml(u.label)} — ${escapeIdentityHtml(u.summary)}`);
  }
  drawer.push(`\n<i>ℹ️ سیاست امنیتی: هیچ گذرواژهٔ خام، توکن، نام ماشین قربانی یا ایمیل افشاشدهٔ کامل${isGroup ? " در گروه" : ""} نمایش یا نگهداری نمی‌شود.</i>`);

  lines.push(`\n<blockquote expandable>📋 <b>جزئیات کامل منابع بررسی‌شده (${clean.length + hits.length}/${clean.length + hits.length + unavailable.length} پاسخ‌گو)</b>\n${drawer.join("\n")}</blockquote>`);

  return clampTelegramHtml(lines.join("\n"));
}

export function buildIdExposureEvidenceHtml({ targetDisplay, numericId, username, dedupedBreaches = [], checks = [], riskScore = 0, verdictBadge = "", isGroup = false }) {
  const lines = [];
  lines.push(`🔬 <b>ماتریس کامل شواهد و منابع ممیزی</b>`);
  lines.push(`━━━━━━━━━━━━━━━━━━━━━━`);
  lines.push(`👤 <b>هدف:</b> ${escapeIdentityHtml(targetDisplay)}${numericId ? ` · <code>${escapeIdentityHtml(numericId)}</code>` : ""}${username ? ` · @${escapeIdentityHtml(username)}` : ""}`);
  lines.push(`📊 <b>امتیاز نهایی:</b> <b>${riskScore}/100</b> · ${verdictBadge}`);

  if (dedupedBreaches.length) {
    lines.push(`\n💥 <b>نشت‌های یکتاسازی‌شده (${dedupedBreaches.length}):</b>`);
    const bBlock = dedupedBreaches.slice(0, 12).map((b) => {
      const fields = b.dataClasses?.length ? ` · [${escapeIdentityHtml(b.dataClasses.slice(0, 4).join(", "))}]` : "";
      return `• <b>${escapeIdentityHtml(b.canonicalName)}</b>${b.date ? ` (${escapeIdentityHtml(b.date)})` : ""} — منابع: ${escapeIdentityHtml(b.sources.join(" + "))}${fields}`;
    }).join("\n");
    lines.push(`<blockquote>${bBlock}</blockquote>`);
  }

  lines.push(`\n📡 <b>وضعیت تک‌تک منابع (${checks.length}):</b>`);
  const rows = checks.slice(0, 24).map((c) => {
    const icon = c.status === "hit" ? "🔴" : c.status === "clean" ? "🟢" : "⚪️";
    const sum = escapeIdentityHtml(stripUnsafeCredentials(c.summary || "")).slice(0, 110);
    return `${icon} <b>${escapeIdentityHtml(c.label)}</b>\n└ ${sum}`;
  });
  lines.push(`<blockquote>${rows.join("\n")}</blockquote>`);
  if (isGroup) lines.push(`<i>🔒 ایمیل‌ها و جزئیات حساس در گروه به‌صورت کامل پوشانده شده‌اند.</i>`);
  return clampTelegramHtml(lines.join("\n"));
}

function buildPlainCopySummary({ targetDisplay, numericId, username, verdictBadge, riskScore, dedupedBreaches = [], hits, clean, unavailable, advice }) {
  const parts = [
    `Sylvie ID Audit: ${targetDisplay}${numericId ? ` (ID: ${numericId})` : ""}${username ? ` (@${username})` : ""}`,
    `Score: ${riskScore}/100 | ${verdictBadge}`,
    `Hits: ${hits.length} (${dedupedBreaches.length} unique breaches) | Clean: ${clean.length} | Unavailable: ${unavailable.length}`,
  ];
  if (hits.length) {
    parts.push("Top Findings: " + hits.slice(0, 3).map((h) => h.label).join(" · "));
  }
  if (advice.length) {
    parts.push("Top Action: " + advice[0].title);
  }
  const full = parts.join("\n");
  if (full.length <= 250) return full;
  const cut = full.slice(0, 247);
  const lastWs = cut.lastIndexOf(" ");
  return (lastWs > 180 ? cut.slice(0, lastWs) : cut) + "…";
}

export function buildIdExposureKeyboard({
  cbTarget = null,
  numericId = null,
  isPrivate = false,
  summaryForCopy = "",
  evidenceToken = null,
  showDeepScan = false,
  surface = null,
} = {}) {
  const resolvedSurface = surface || (isPrivate ? "private" : "group");
  const rows = [];
  const row1 = [];
  if (cbTarget) {
    const freshCb = `idcheck_fresh_${cbTarget}`;
    if (UTF8_ENCODER.encode(freshCb).length <= 64) {
      row1.push({ text: "🔄 اسکن تازه", callback_data: freshCb, style: "primary" });
    }
  }
  row1.push({ text: "🛡 قفل تلگرام", callback_data: "idcheck_hardening" });
  rows.push(row1);

  const row2 = [];
  if (evidenceToken) {
    const evCb = `idcheck_ev_${evidenceToken}`;
    if (UTF8_ENCODER.encode(evCb).length <= 64) {
      row2.push({ text: "🔬 شواهد کامل", callback_data: evCb });
    }
  }
  if (numericId) {
    const infoCb = `id_detail_id:${numericId}`;
    if (UTF8_ENCODER.encode(infoCb).length <= 64) {
      row2.push({ text: "🔍 پروفایل", callback_data: infoCb });
    }
  }
  if (summaryForCopy && summaryForCopy.length <= 256) {
    row2.push({ text: "📋 کپی خلاصه", copy_text: { text: summaryForCopy } });
  }
  if (row2.length) rows.push(row2);

  if (showDeepScan && cbTarget && isPrivate) {
    const deepCb = `idcheck_deep_${cbTarget}`;
    if (UTF8_ENCODER.encode(deepCb).length <= 64) {
      rows.push([{ text: "🛰 اسکن عمیق VPS (۴۰+ پلتفرم)", callback_data: deepCb }]);
    }
  }
  if (isPrivate) {
    rows.push([{ text: "👤 بررسی اکانت دیگر", callback_data: "id_open_picker" }]);
  }
  return rows.length
    ? applyResponsiveKeyboardLayout({ inline_keyboard: rows }, { surface: resolvedSurface })
    : null;
}

function clampTelegramHtml(html, maxLen = 3980) {
  const text = String(html || "");
  if (text.length <= maxLen) return text;
  let cutAt = maxLen - 64;
  if (cutAt > 0 && cutAt < text.length) {
    const prev = text.charCodeAt(cutAt - 1);
    if (prev >= 0xd800 && prev <= 0xdbff) cutAt -= 1;
  }
  let sliced = text.slice(0, cutAt);
  const lastLt = sliced.lastIndexOf("<");
  const lastGt = sliced.lastIndexOf(">");
  if (lastLt > lastGt) sliced = sliced.slice(0, lastLt);
  sliced = sliced.replace(/&[a-zA-Z0-9#]{0,10}$/, "");
  const lastNl = sliced.lastIndexOf("\n");
  if (lastNl > maxLen * 0.6) sliced = sliced.slice(0, lastNl);
  const stack = [];
  const tagRe = /<\/?(b|strong|i|em|u|ins|s|strike|del|code|pre|a|blockquote|tg-spoiler|span)(?:\s[^<>]*)?>/gi;
  for (const m of sliced.matchAll(tagRe)) {
    const full = m[0];
    const name = m[1].toLowerCase();
    if (full.startsWith("</")) {
      const idx = stack.lastIndexOf(name);
      if (idx >= 0) stack.splice(idx, 1);
    } else if (!full.endsWith("/>")) {
      stack.push(name);
    }
  }
  let closers = "";
  while (stack.length) closers += `</${stack.pop()}>`;
  return `${sliced}${closers}\n… <i>(خلاصه شد)</i>`;
}

export function buildTelegramHardeningGuideHtml() {
  return (
    `🛡 <b>راهنمای فوری قفل‌کردن حریم خصوصی و امنیت تلگرام (ضد OSINT)</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `<blockquote>` +
    `۱️⃣ <b>جلوگیری از کشف شماره و آیدی عددی:</b>\n` +
    `└ <code>Privacy & Security → Phone Number</code>: گزینهٔ بالا روی <b>Nobody</b> و <i>Who can find me by my number</i> روی <b>My Contacts</b> (حیاتی!).\n\n` +
    `۲️⃣ <b>قطع ردیابی از پیام‌های فورواردی:</b>\n` +
    `└ <code>Forwarded Messages → Nobody</code> تا با فوروارد شدن پیامت لینک به اکانتت بسته شود.\n\n` +
    `۳️⃣ <b>محافظت از IP واقعی در تماس‌ها:</b>\n` +
    `└ <code>Calls → Peer-to-Peer</code> روی <b>My Contacts</b> یا <b>Never</b> (تماس از سرور تلگرام عبور کند).\n\n` +
    `۴️⃣ <b>تایید دومرحله‌ای و کنترل نشست‌ها:</b>\n` +
    `└ <code>Two-Step Verification</code> را با رمز قوی روشن کن و هر ماه <code>Devices → Active Sessions</code> را چک کن + <code>Terminate Old Sessions</code> را روی ۱ ماه بگذار.\n\n` +
    `۵️⃣ <b>جداسازی هویت سطح وب:</b>\n` +
    `└ در بیوی تلگرام ایمیل واقعی نگذار؛ اگر حساب حساس است، یوزرنیم یکسان با GitHub / X / Instagram استفاده نکن.` +
    `</blockquote>`
  );
}
