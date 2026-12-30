// Multi-source Telegram Numeric ID & Surface-Web Exposure Investigator.
//
// Defensive OSINT & security audit module designed for Cloudflare Workers:
//   Layer 1 — Local structural Telegram ID analysis (zero external egress):
//             entity classification, system-proxy detection, monotonic epoch band
//             estimation, short-ID false-positive threshold calibration.
//   Layer 2 — Public surface-web & archive investigation:
//             t.me/<username> bio/link/email discovery, DuckDuckGo Lite / Bing
//             structured search with token + Telegram/leak context validation,
//             Wayback Machine CDX archive check.
//   Layer 3 — Keyless breach / infostealer / credential / code intelligence:
//             • Hudson Rock Cavalier (infostealer infections; counts/dates/families only)
//             • ProxyNova COMB (11B+ dataset with strict left-side exact-match filter; zero plaintext passwords returned)
//             • LeakCheck Public API (breach names/dates/field categories only)
//             • LeakLens MCP registry (with honest degraded-upstream handling)
//             • GitHub public API (numeric ID mentions, user lookup, commit author-email exposure with 422 clean-vs-error discrimination)
//             • XposedOrNot Breach Analytics (explicit PV email or discovered bio/commit email)
//             • Keybase (verified state=1 proofs only), Hacker News, Bluesky (marked clearly as probable/unverified name matches)
//   Layer 4 — Optional keyed enterprise/pro sources (when secrets are set):
//             HIBP v3, LeakCheck v2, LeakOSINT (PII-masked, count-capped), custom BREACH_API_URL.
//
// Security & Epistemic Rules (never relaxed):
//   • SYLVIE_PRIVACY_MODE=1 skips ALL external HTTP calls and reports unavailable honestly.
//   • Timeouts / 429 / 5xx / degraded upstreams NEVER turn into a fake "clean" verdict.
//   • Raw passwords, session tokens, victim computer names, and third-party IPs are dropped at parse time.
//   • Email addresses are ALWAYS masked in group output (and locally masked in PV reports).
//   • Direct email/phone checks are rejected in group chats to prevent accidental public disclosure.
//   • Cross-platform username matches never claim confirmed identity without reciprocal proof.
//
// References (see THIRD_PARTY_NOTICES.md):
//   RanaKhan77/Exposure-Check-OSINT (Apache-2.0), BillyBobMcgee/footprint-osint (MIT),
//   Ho3einX/osint-telegram (MIT), haltman-io/search-leaks (Unlicense).

import { isPrivacyMode } from "./security.js";
import { assertPublicUrl, readTextCapped } from "./netguard.js";
import { applyResponsiveKeyboardLayout } from "./keyboard.js";
import {
  escapeIdentityHtml,
  sanitizeDisplayLabel,
  validTelegramId,
  normalizeUsername,
  resolveTargetIdentity,
  buildNativePickerReplyKeyboard,
} from "./identity.js";

const UTF8_ENCODER = new TextEncoder();

const DEFAULT_TIMEOUT_MS = 4500;
const MAX_BODY_CHARS = 160_000;
const USER_AGENT = "SylvieSecurityAudit/2.0 (defensive-id-exposure-checker)";
const SYSTEM_PROXY_IDS = new Set(["777000", "1087968824", "136817688", "42777"]);

// ── Command & Natural-Input Parsing ─────────────────────────────────
export function parseIdCheckCommandQuery(rawText) {
  const txt = String(rawText || "").trim();
  const m = txt.match(/^\/(?:idcheck|id_check|exposure|idleak|auditid|oshield)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!m) return { isCommand: false, cmd: null, query: "" };
  const cmd = txt.slice(1).split(/[\s@]/)[0].toLowerCase();
  const query = String(m[1] || "").trim();
  return { isCommand: true, cmd, query };
}

export function isExplicitEmailQuery(q) {
  const s = String(q || "").trim();
  return /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,24}$/.test(s);
}

export function isExplicitPhoneQuery(q) {
  const s = String(q || "").trim();
  if (!s || /^-\d+$/.test(s) || (/^\d+$/.test(s) && !s.startsWith("00") && s.length <= 11)) {
    // Pure Telegram IDs (especially <= 11 digits without '+' or separators) stay IDs,
    // unless prefixed with '+', '00', or phone formatting like dashes/spaces/parens.
    return false;
  }
  const digits = s.replace(/\D/g, "");
  return (/^\+/.test(s) || /^00/.test(s) || /[\s\-()]/.test(s)) && digits.length >= 8 && digits.length <= 15;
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

export function stripUnsafeCredentials(text) {
  return String(text || "")
    .replace(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\s*[:;|]\s*([^\s]+)/g, (_, e) => `${maskEmailAddress(e, { strictMaskDomain: true })}:[redacted]`)
    .replace(/(password|passwd|pwd|pass|token|secret|hash)\s*[:=]\s*[^\s,;]+/gi, "$1:[redacted]")
    .trim();
}

// ── Layer 1: Telegram Numeric ID Structural & Epoch Estimation ──────
// Note: Monotonic IDs estimate relative account era only — Telegram has used
// multiple allocation blocks over time, so we explicitly present this as an
// approximate era signal rather than an exact signup timestamp.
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

// ── Safe Fetch Helper (Workers-safe, SSRF-guarded, timeout-bounded) ──
async function safeApiFetch(url, {
  method = "GET",
  headers = {},
  body = undefined,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxChars = MAX_BODY_CHARS,
  validateUrl = false,
} = {}) {
  try {
    if (validateUrl) await assertPublicUrl(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: {
          "User-Agent": USER_AGENT,
          ...headers,
        },
        body,
        redirect: "manual",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    // Never blindly follow redirects on external OSINT fetches; re-validate Location if 3xx.
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (loc) {
        const nextUrl = new URL(loc, url).toString();
        await assertPublicUrl(nextUrl);
        const c2 = new AbortController();
        const t2 = setTimeout(() => c2.abort(), timeoutMs);
        try {
          res = await fetch(nextUrl, {
            method,
            headers: { "User-Agent": USER_AGENT, ...headers },
            body,
            redirect: "manual",
            signal: c2.signal,
          });
        } finally {
          clearTimeout(t2);
        }
      }
    }
    const text = await readTextCapped(res, maxChars).catch(() => "");
    return { ok: res.ok, status: res.status, text, url: res.url || url };
  } catch (err) {
    return { ok: false, status: 0, text: "", error: String(err?.message || err || "fetch_failed").slice(0, 120) };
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

// ── Layer 2a: Public t.me Profile + Bio Email/Link Discovery ──────────
async function inspectPublicTmeProfile(username) {
  const cleanUser = normalizeUsername(username);
  if (!cleanUser) return { key: "tme_public", label: "پروفایل عمومی t.me", status: "unavailable", summary: "یوزرنیم معتبر وجود ندارد.", evidence: [] };
  const targetUrl = `https://t.me/${encodeURIComponent(cleanUser)}`;
  const res = await safeApiFetch(targetUrl, { headers: { Accept: "text/html" }, timeoutMs: 4200 });
  if (!res.ok || !res.text) {
    return { key: "tme_public", label: "پروفایل عمومی t.me", status: "unavailable", summary: "صفحهٔ عمومی t.me در دسترس نبود.", evidence: [] };
  }
  const html = res.text;
  // Telegram returns a generic "Contact @x" stub with robots noindex when handle is unclaimed
  const robotsVal = extractMetaTagContent(html, "name", "robots");
  const isUnclaimed = /tgme_page_icon_user/i.test(html) && !/tgme_page_title/i.test(html) && /noindex/i.test(robotsVal);
  const ogTitle = extractMetaTagContent(html, "property", "og:title");
  const titleMatch = !ogTitle && html.match(/<div[^>]+class=["'][^"']*tgme_page_title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const ogDesc = extractMetaTagContent(html, "property", "og:description");
  const descMatch = !ogDesc && html.match(/<div[^>]+class=["'][^"']*tgme_page_description[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const extraMatch = html.match(/<div[^>]+class=["'][^"']*tgme_page_extra[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);

  const title = decodeHtmlText(ogTitle || (titleMatch ? titleMatch[1] : ""));
  const bio = decodeHtmlText(ogDesc || (descMatch ? descMatch[1] : ""));
  const extra = extraMatch ? decodeHtmlText(extraMatch[1]) : "";
  const hasRealPage = Boolean(!isUnclaimed && (title || extra || (bio && !/^You can contact @/i.test(bio))));

  if (!hasRealPage) {
    return {
      key: "tme_public",
      label: "پروفایل عمومی t.me",
      status: "clean",
      confidence: "confirmed",
      summary: `صفحهٔ عمومی فعالی برای @${cleanUser} در t.me وجود ندارد یا بیوی عمومی ندارد.`,
      evidence: [],
      discoveredEmails: [],
      discoveredLinks: [],
    };
  }

  const emails = [...new Set((bio.match(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,18}/g) || []).map((e) => e.toLowerCase()))];
  const links = [];
  for (const lm of bio.matchAll(/(?:https?:\/\/)?(?:github\.com|x\.com|twitter\.com|instagram\.com|linkedin\.com|keybase\.io|gitlab\.com|youtube\.com)\/[A-Za-z0-9_.\-\/]+/gi)) {
    const clean = lm[0].replace(/[.,;)]+$/, "");
    if (!links.includes(clean)) links.push(clean);
  }
  const hasExposureInBio = emails.length > 0 || links.length > 0;
  return {
    key: "tme_public",
    label: "پروفایل عمومی t.me",
    status: "hit",
    severity: emails.length ? "medium" : "low",
    confidence: "confirmed",
    points: emails.length ? 16 : 6,
    summary: emails.length
      ? `پروفایل عمومی t.me/${cleanUser} باز است و در بیو ایمیل عمومی پیدا شد (${emails.length} مورد).`
      : `پروفایل عمومی t.me/${cleanUser} در سطح وب باز است${extra ? ` (${extra.slice(0, 60)})` : ""}${links.length ? ` و لینک به پلتفرم دیگر دارد` : ""}.`,
    evidence: [
      { source: "t.me", url: targetUrl, detail: title ? `عنوان: ${title.slice(0, 60)}` : "صفحه عمومی فعال", hasBioEmail: hasExposureInBio },
      ...links.slice(0, 3).map((l) => ({ source: "bio-link", url: l.startsWith("http") ? l : `https://${l}`, detail: `لینک درج‌شده در بیو: ${l.slice(0, 60)}` })),
    ],
    discoveredEmails: emails.slice(0, 2),
    discoveredLinks: links.slice(0, 4),
    tmeTitle: title,
    tmeExtra: extra,
  };
}

// ── Layer 2b: Structured Surface-Web Search (DuckDuckGo Lite + Bing) ──
function parseDuckDuckGoLiteStructured(html) {
  const out = [];
  const raw = String(html || "");
  // Parse <a> attributes order-independently (href can appear before or after class="result-link")
  const links = [];
  for (const m of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = m[1];
    if (!/\bclass\s*=\s*["'][^"']*result-link[^"']*["']/i.test(attrs)) continue;
    const hrefM = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefM) continue;
    links.push({ href: hrefM[1], title: decodeHtmlText(m[2]) });
    if (links.length >= 8) break;
  }
  const snippetRe = /<td[^>]+class=['"][^'"]*result-snippet[^'"]*['"][^>]*>([\s\S]*?)<\/td>/gi;
  const snippets = [...raw.matchAll(snippetRe)];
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
  const blockRe = /<li[^>]+class=['"][^'"]*b_algo[^'"]*['"][^>]*>([\s\S]*?)<\/li>/gi;
  for (const m of raw.matchAll(blockRe)) {
    const b = m[1];
    const a = b.match(/<h2[^>]*>[\s\S]*?<a[^>]+href=['"](https?:\/\/[^'"]+)['"][^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    const p = b.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    out.push({
      url: a[1],
      title: decodeHtmlText(a[2]),
      snippet: p ? decodeHtmlText(p[1]) : "",
    });
    if (out.length >= 8) break;
  }
  return out;
}

async function searchSurfaceStructured(query) {
  const ddg = await safeApiFetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, {
    headers: { Accept: "text/html" },
    timeoutMs: 4200,
  });
  if (ddg.ok && ddg.text) {
    const parsed = parseDuckDuckGoLiteStructured(ddg.text);
    if (parsed.length) return { ok: true, engine: "DuckDuckGo", items: parsed };
    // Even if 0 results, check if it's an anti-bot challenge vs genuine zero-results page
    const isRealZero = /No results|نتیجه‌ای یافت نشد|result-form/i.test(ddg.text) && !/anomaly|bot|captcha|blocked/i.test(ddg.text);
    if (isRealZero) return { ok: true, engine: "DuckDuckGo", items: [] };
  }
  const bing = await safeApiFetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&count=6`, {
    headers: { Accept: "text/html" },
    timeoutMs: 4200,
  });
  if (bing.ok && bing.text) {
    const parsed = parseBingStructured(bing.text);
    const hasResultsMarker = /b_results|sb_count|No results found/i.test(bing.text);
    if (parsed.length || hasResultsMarker) return { ok: true, engine: "Bing", items: parsed };
  }
  return { ok: false, engine: null, items: [] };
}

const CONTEXT_KW_RE = /(telegram|t\.me|telegram\.me|tgstat|telemetr|tlgrm|lyzem|user_id|chat_id|userid|chatid|tg:\/\/|osint|leak|leaked|breach|dump|paste|pastebin|ghostbin|github|gist|telergam|تلگرام|آیدی|ایدی|افشا|لو\s*رفته)/i;
const LEAK_KW_RE = /(leak|leaked|breach|dump|combo|stealer|pastebin|ghostbin|rentry|dox|exposed|افشا|لو\s*رفته|دیتابیس|نشت)/i;
const INDEX_DOMAIN_RE = /(tgstat\.|telemetr\.|tlgrm\.|lyzem\.|tg-stat|combot\.|nicegram|telegram-store|t\.me\/|telegram\.me\/)/i;

async function inspectNumericIdSurfaceWeb(numericId, { shortIdRisk = false } = {}) {
  const idStr = String(numericId || "").trim();
  const shortCh = idStr.startsWith("-100") && idStr.length >= 10 ? idStr.slice(4) : null;
  const q1 = shortCh
    ? `("${idStr}" OR "t.me/c/${shortCh}") (telegram OR t.me OR tg)`
    : `"${idStr}" (telegram OR t.me OR tg)`;
  const q2 = `"${idStr}" (leak OR breach OR dump OR pastebin OR osint)`;
  const [r1, r2] = await Promise.all([searchSurfaceStructured(q1), searchSurfaceStructured(q2)]);

  if (!r1.ok && !r2.ok) {
    return {
      key: "web_id_surface",
      label: "جستجوی سطح وب برای آیدی عددی",
      status: "unavailable",
      summary: "موتورهای جستجوی عمومی موقتاً محدود بودند یا پاسخ ندادند.",
      evidence: [],
    };
  }

  const seenUrls = new Set();
  const matched = [];
  for (const item of [...(r1.items || []), ...(r2.items || [])]) {
    if (!item?.url || seenUrls.has(item.url)) continue;
    seenUrls.add(item.url);
    const combined = `${item.url} ${item.title} ${item.snippet}`;
    const hasIdTok = containsExactToken(combined, idStr) || (shortCh ? containsExactToken(combined, `c/${shortCh}`) : false);
    if (!hasIdTok) continue;
    // Short IDs (<7 digits) require stronger Telegram/leak corroboration to avoid phone/zip false positives
    const hasCtx = CONTEXT_KW_RE.test(combined);
    const hasStrongLink = /(?:user\?id=|t\.me\/|telegram|tgstat|telemetr|leak|breach|dump)/i.test(combined);
    if (shortIdRisk ? !hasStrongLink : !hasCtx) continue;
    matched.push({
      url: item.url,
      title: item.title.slice(0, 75),
      isLeakContext: LEAK_KW_RE.test(combined),
      isIndex: INDEX_DOMAIN_RE.test(item.url),
    });
  }

  if (!matched.length) {
    return {
      key: "web_id_surface",
      label: "جستجوی سطح وب برای آیدی عددی",
      status: "clean",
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
    severity: leakHits.length ? "high" : "medium",
    confidence: leakHits.length ? "observed" : "probable",
    points: pts,
    summary: leakHits.length
      ? `آیدی عددی در ${matched.length} صفحهٔ سطح وب (از جمله ${leakHits.length} مورد مرتبط با افشا/دیتابیس یا پیست) پیدا شد.`
      : `آیدی عددی در ${matched.length} صفحه یا ایندکس عمومی مرتبط با تلگرام ایندکس شده است.`,
    evidence: matched.slice(0, 4).map((m) => ({
      source: m.isLeakContext ? "leak-index" : m.isIndex ? "tg-index" : "surface-web",
      url: m.url,
      detail: m.title || m.url,
    })),
  };
}

async function inspectUsernameSurfaceWeb(username) {
  const cleanUser = normalizeUsername(username);
  if (!cleanUser) return null;
  const q = `"${cleanUser}" (t.me OR tgstat OR telemetr OR tlgrm OR telegram)`;
  const r = await searchSurfaceStructured(q);
  if (!r.ok) {
    return {
      key: "web_username_surface",
      label: "ایندکس‌های وب و دایرکتوری‌های تلگرام",
      status: "unavailable",
      summary: "جستجوی ایندکس‌های عمومی یوزرنیم در دسترس نبود.",
      evidence: [],
    };
  }
  const needle = cleanUser.toLowerCase();
  const matched = [];
  for (const item of r.items || []) {
    const combined = `${item.url} ${item.title} ${item.snippet}`.toLowerCase();
    if (!combined.includes(needle)) continue;
    if (!CONTEXT_KW_RE.test(combined)) continue;
    matched.push({
      url: item.url,
      title: item.title.slice(0, 75),
      isLeakContext: LEAK_KW_RE.test(combined),
      isIndex: INDEX_DOMAIN_RE.test(item.url),
    });
  }
  if (!matched.length) {
    return {
      key: "web_username_surface",
      label: "ایندکس‌های وب و دایرکتوری‌های تلگرام",
      status: "clean",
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
async function inspectWaybackTme(username) {
  const cleanUser = normalizeUsername(username);
  if (!cleanUser) return null;
  const cdxUrl = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(`t.me/${cleanUser}`)}&output=json&limit=5&collapse=timestamp:6&fl=timestamp,original,statuscode`;
  const res = await safeApiFetch(cdxUrl, { headers: { Accept: "application/json" }, timeoutMs: 4200 });
  if (!res.ok) {
    return {
      key: "wayback_tme",
      label: "آرشیو تاریخی وب (Wayback Machine)",
      status: "unavailable",
      summary: "سرویس آرشیو Wayback موقتاً پاسخ نداد.",
      evidence: [],
    };
  }
  const rows = tryJson(res.text);
  if (!Array.isArray(rows)) {
    return {
      key: "wayback_tme",
      label: "آرشیو تاریخی وب (Wayback Machine)",
      status: "unavailable",
      summary: "پاسخ آرشیو Wayback قابل‌خواندن نبود.",
      evidence: [],
    };
  }
  // First row is column header ["timestamp","original","statuscode"] when snapshots exist
  const dataRows = rows.slice(1).filter((r) => Array.isArray(r) && /^\d{8,14}$/.test(String(r[0] || "")));
  if (!dataRows.length) {
    return {
      key: "wayback_tme",
      label: "آرشیو تاریخی وب (Wayback Machine)",
      status: "clean",
      confidence: "confirmed",
      summary: `اسنپ‌شات تاریخی از t.me/${cleanUser} در آرشیو Wayback یافت نشد.`,
      evidence: [],
    };
  }
  const timestamps = dataRows.map((r) => String(r[0])).sort();
  const fmtTs = (ts) => `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`;
  const first = fmtTs(timestamps[0]);
  const last = fmtTs(timestamps[timestamps.length - 1]);
  return {
    key: "wayback_tme",
    label: "آرشیو تاریخی وب (Wayback Machine)",
    status: "hit",
    severity: "low",
    confidence: "confirmed",
    points: 8,
    summary: `صفحهٔ t.me/${cleanUser} در آرشیو تاریخی اینترنت ذخیره شده است (${dataRows.length} دوره؛ از ${first} تا ${last}).`,
    evidence: [{
      source: "wayback",
      url: `https://web.archive.org/web/*/https://t.me/${encodeURIComponent(cleanUser)}`,
      detail: `اسنپ‌شات‌ها: ${first} تا ${last}`,
    }],
  };
}

// ── Layer 3a: Hudson Rock Cavalier (Infostealer Telemetry) ────────────
async function inspectHudsonRock(kind, identifier) {
  const variant = kind === "email" ? "email" : "username";
  const url = `https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-${variant}?${variant}=${encodeURIComponent(identifier)}`;
  const res = await safeApiFetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    return {
      key: `hudsonrock_${variant}`,
      label: variant === "email" ? "Hudson Rock (استیلر ایمیل)" : "Hudson Rock (لاگ‌های بدافزار Infostealer)",
      status: "unavailable",
      summary: "سرویس هوش تهدید Hudson Rock موقتاً در دسترس نبود.",
      evidence: [],
    };
  }
  const json = tryJson(res.text);
  if (!json || typeof json !== "object") {
    return {
      key: `hudsonrock_${variant}`,
      label: variant === "email" ? "Hudson Rock (استیلر ایمیل)" : "Hudson Rock (لاگ‌های بدافزار Infostealer)",
      status: "unavailable",
      summary: "پاسخ نامعتبر از سرویس Hudson Rock دریافت شد.",
      evidence: [],
    };
  }
  const stealers = Array.isArray(json.stealers) ? json.stealers : [];
  const total = Number(json.total_results ?? stealers.length) || 0;
  if (total <= 0 && stealers.length === 0) {
    return {
      key: `hudsonrock_${variant}`,
      label: variant === "email" ? "Hudson Rock (استیلر ایمیل)" : "Hudson Rock (لاگ‌های بدافزار Infostealer)",
      status: "clean",
      confidence: "observed",
      summary: "در بیش از ۳۶.۹ میلیون لاگ بدافزارهای سرقت اطلاعات (Infostealer) ثبت نشده است.",
      evidence: [],
    };
  }
  // Ethics & privacy: ONLY counts, infection dates, and malware families — NEVER victim computer names, IPs, or URLs.
  const dates = [];
  const families = new Set();
  for (const s of stealers) {
    if (!s || typeof s !== "object") continue;
    if (typeof s.date_infected === "string" && s.date_infected) dates.push(s.date_infected.slice(0, 10));
    if (typeof s.malware_family === "string" && s.malware_family) families.add(s.malware_family.trim());
  }
  dates.sort();
  const count = Math.max(total, stealers.length);
  const famText = families.size ? ` · خانوادهٔ بدافزار: ${[...families].slice(0, 4).join(", ")}` : "";
  const dateText = dates.length ? ` · تاریخ: ${dates[0]}${dates.length > 1 && dates[dates.length - 1] !== dates[0] ? ` تا ${dates[dates.length - 1]}` : ""}` : "";
  return {
    key: `hudsonrock_${variant}`,
    label: variant === "email" ? "Hudson Rock (استیلر ایمیل)" : "Hudson Rock (لاگ‌های بدافزار Infostealer)",
    status: "hit",
    severity: "critical",
    confidence: "observed",
    points: Math.min(40 + count * 4, 52),
    isInfostealer: true,
    summary: `هشدار جدی: تطابق با ${count} پروندهٔ بدافزار سرقت اطلاعات (Infostealer)${famText}${dateText}.`,
    evidence: [{
      source: "hudsonrock",
      url: "https://cavalier.hudsonrock.com/",
      detail: `${count} infection(s)${famText}${dateText}`,
    }],
  };
}

// ── Layer 3b: ProxyNova COMB (11B+ credential corpus — strict match, zero raw passwords) ─
async function inspectProxyNovaComb(kind, identifier, { isGroup = false } = {}) {
  const needle = String(identifier || "").trim().toLowerCase();
  if (!needle || (kind === "numeric_id" && needle.length < 6)) return null;
  const combLabel = kind === "email"
    ? "ProxyNova COMB (ایمیل · ۱۱+ میلیارد رکورد)"
    : "ProxyNova COMB (۱۱+ میلیارد رکورد نشتی)";
  const url = `https://api.proxynova.com/comb?query=${encodeURIComponent(needle)}&start=0&limit=50`;
  const res = await safeApiFetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    return {
      key: `proxynova_${kind}`,
      label: combLabel,
      status: "unavailable",
      summary: "دیتاست ProxyNova COMB در دسترس نبود.",
      evidence: [],
    };
  }
  const json = tryJson(res.text);
  const lines = json && Array.isArray(json.lines) ? json.lines : null;
  if (!lines) {
    return {
      key: `proxynova_${kind}`,
      label: combLabel,
      status: "unavailable",
      summary: "پاسخ غیرمنتظره از ProxyNova COMB دریافت شد.",
      evidence: [],
    };
  }
  // COMB does substring search — filter strictly on left-hand identifier before ':'
  let matchCount = 0;
  const maskedDomains = new Set();
  for (const rawLine of lines) {
    if (typeof rawLine !== "string") continue;
    const colonIdx = rawLine.indexOf(":");
    const ident = (colonIdx >= 0 ? rawLine.slice(0, colonIdx) : rawLine).trim().toLowerCase();
    if (!ident) continue;
    let isExact = false;
    if (kind === "email") {
      isExact = ident === needle;
    } else if (kind === "username") {
      isExact = ident === needle || ident.startsWith(`${needle}@`);
    } else if (kind === "numeric_id") {
      isExact = ident === needle;
    }
    if (!isExact) continue;
    matchCount += 1;
    if (ident.includes("@")) {
      maskedDomains.add(maskEmailAddress(ident, { strictMaskDomain: isGroup }));
    }
  }
  if (matchCount === 0) {
    return {
      key: `proxynova_${kind}`,
      label: combLabel,
      status: "clean",
      confidence: "observed",
      summary: "تطابق دقیقی در مجموعه داده‌های افشاشدهٔ COMB یافت نشد.",
      evidence: [],
    };
  }
  const sampleNote = maskedDomains.size ? ` (نمونهٔ پوشیده‌شده: ${[...maskedDomains].slice(0, 2).join(", ")})` : "";
  return {
    key: `proxynova_${kind}`,
    label: combLabel,
    status: "hit",
    severity: "critical",
    confidence: "observed",
    points: Math.min(34 + matchCount * 3, 46),
    hasCredentialLeak: true,
    summary: `${matchCount} رکورد دقیق منطبق در مجموعهٔ افشای رمز COMB دیده شد${sampleNote}. (گذرواژه‌ها به دلایل امنیتی نمایش داده نمی‌شوند)`,
    evidence: [{
      source: "proxynova-comb",
      url: "https://www.proxynova.com/tools/comb",
      detail: `${matchCount} matched credential line(s); raw passwords stripped`,
    }],
  };
}

// ── Layer 3c: LeakCheck Public API ────────────────────────────────────
async function inspectLeakCheckPublic(kind, identifier) {
  const clean = String(identifier || "").trim();
  if (!clean || (kind === "username" && clean.length < 3)) return null;
  const url = `https://leakcheck.io/api/public?check=${encodeURIComponent(clean)}`;
  const res = await safeApiFetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    return {
      key: `leakcheck_${kind}`,
      label: "LeakCheck Public Breach Index",
      status: "unavailable",
      summary: "سرویس LeakCheck Public موقتاً در دسترس نبود.",
      evidence: [],
    };
  }
  const json = tryJson(res.text);
  if (!json || typeof json !== "object") {
    return {
      key: `leakcheck_${kind}`,
      label: "LeakCheck Public Breach Index",
      status: "unavailable",
      summary: "پاسخ غیرقابل‌خواندن از LeakCheck دریافت شد.",
      evidence: [],
    };
  }
  if (json.success === false) {
    const errText = String(json.error || "");
    if (/not found/i.test(errText)) {
      return {
        key: `leakcheck_${kind}`,
        label: "LeakCheck Public Breach Index",
        status: "clean",
        confidence: "observed",
        summary: "در فهرست نشت‌های عمومی LeakCheck یافت نشد.",
        evidence: [],
      };
    }
    return {
      key: `leakcheck_${kind}`,
      label: "LeakCheck Public Breach Index",
      status: "unavailable",
      summary: `LeakCheck در دسترس نبود${errText ? ` (${sanitizeDisplayLabel(errText, 40)})` : ""}.`,
      evidence: [],
    };
  }
  const found = Number(json.found || 0);
  const sources = Array.isArray(json.sources) ? json.sources : [];
  if (found <= 0 && sources.length === 0) {
    return {
      key: `leakcheck_${kind}`,
      label: "LeakCheck Public Breach Index",
      status: "clean",
      confidence: "observed",
      summary: "هیچ سابقهٔ نشتی در LeakCheck یافت نشد.",
      evidence: [],
    };
  }
  const fields = Array.isArray(json.fields) ? json.fields.map((f) => sanitizeDisplayLabel(f, 24)).filter(Boolean) : [];
  const sourceLabels = sources
    .slice(0, 6)
    .map((s) => `${sanitizeDisplayLabel(s?.name || "Breach", 32)}${s?.date ? ` (${sanitizeDisplayLabel(s.date, 10)})` : ""}`);
  const hasSensitiveField = fields.some((f) => /pass|hash|phone|token/i.test(f));
  return {
    key: `leakcheck_${kind}`,
    label: "LeakCheck Public Breach Index",
    status: "hit",
    severity: hasSensitiveField ? "critical" : "high",
    confidence: "observed",
    points: Math.min(28 + Math.max(found, sources.length) * 4, 44),
    hasCredentialLeak: hasSensitiveField,
    summary: `در ${Math.max(found, sources.length)} نشت شناخته‌شده ثبت شده است${sourceLabels.length ? `: ${sourceLabels.slice(0, 4).join("، ")}` : ""}${fields.length ? ` · فیلدهای لو رفته: ${fields.slice(0, 4).join("، ")}` : ""}.`,
    evidence: sources.slice(0, 4).map((s) => ({
      source: "leakcheck",
      url: "https://leakcheck.io/",
      detail: `${sanitizeDisplayLabel(s?.name || "Breach", 40)}${s?.date ? ` · ${s.date}` : ""}`,
    })),
  };
}

// ── Layer 3d: LeakLens Public Registry MCP ────────────────────────────
async function inspectLeakLensUsername(username) {
  const clean = normalizeUsername(username);
  if (!clean) return null;
  const payload = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "search_username", arguments: { username: clean } },
  });
  const res = await safeApiFetch("https://leaklens.org/api/mcp", {
    method: "POST",
    headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body: payload,
    timeoutMs: 4500,
  });
  if (!res.ok) {
    return {
      key: "leaklens",
      label: "LeakLens Breach Registry",
      status: "unavailable",
      summary: "رگستری LeakLens موقتاً پاسخ نداد.",
      evidence: [],
    };
  }
  const envlp = tryJson(res.text);
  const innerText = envlp?.result?.content?.[0]?.text;
  const inner = typeof innerText === "string" ? tryJson(innerText) : null;
  if (!inner || envlp?.result?.isError) {
    return {
      key: "leaklens",
      label: "LeakLens Breach Registry",
      status: "unavailable",
      summary: "پاسخ نامعتبر از رگستری LeakLens.",
      evidence: [],
    };
  }
  const exposed = Boolean(inner.isExposed);
  const degraded = Boolean(inner.degraded);
  if (!exposed && degraded) {
    return {
      key: "leaklens",
      label: "LeakLens Breach Registry",
      status: "unavailable",
      summary: "منابع بالادستی LeakLens ناقص پاسخ دادند — امکان تایید پاک بودن نیست.",
      evidence: [],
    };
  }
  if (!exposed) {
    return {
      key: "leaklens",
      label: "LeakLens Breach Registry",
      status: "clean",
      confidence: "observed",
      summary: "تطابقی در رگستری نشت‌های عمومی LeakLens یافت نشد.",
      evidence: [],
    };
  }
  const records = (Array.isArray(inner.results) ? inner.results : [])
    .slice(0, 5)
    .map((r) => typeof r === "string" ? sanitizeDisplayLabel(r, 48) : sanitizeDisplayLabel(r?.breach || r?.name || r?.source || r?.database || "Record", 48))
    .filter(Boolean);
  const count = Number(inner.exposedCount || records.length) || records.length;
  return {
    key: "leaklens",
    label: "LeakLens Breach Registry",
    status: "hit",
    severity: "high",
    confidence: "observed",
    points: Math.min(24 + count * 4, 38),
    hasCredentialLeak: true,
    summary: `یافت‌شده در ${count} رگستری نشت LeakLens${records.length ? `: ${records.slice(0, 3).join("، ")}` : ""}.`,
    evidence: records.slice(0, 3).map((rec) => ({
      source: "leaklens",
      url: "https://leaklens.org/",
      detail: rec,
    })),
  };
}

// ── Layer 3e: XposedOrNot Breach Analytics (for email pivots / PV email) ─
async function inspectXposedOrNotEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (!isExplicitEmailQuery(clean)) return null;
  const url = `https://api.xposedornot.com/v1/breach-analytics?email=${encodeURIComponent(clean)}`;
  const res = await safeApiFetch(url, { headers: { Accept: "application/json" } });
  // XposedOrNot returns HTTP 404 or JSON {"Error":"Not found"} when clean
  if (res.status === 404) {
    return {
      key: "xposedornot",
      label: "XposedOrNot Breach Analytics",
      status: "clean",
      confidence: "observed",
      summary: "این ایمیل در پایگاه نشت‌های XposedOrNot یافت نشد.",
      evidence: [],
    };
  }
  if (!res.ok && res.status !== 200) {
    return {
      key: "xposedornot",
      label: "XposedOrNot Breach Analytics",
      status: "unavailable",
      summary: "سرویس XposedOrNot موقتاً در دسترس نبود.",
      evidence: [],
    };
  }
  const json = tryJson(res.text);
  if (!json || typeof json !== "object") {
    return {
      key: "xposedornot",
      label: "XposedOrNot Breach Analytics",
      status: "unavailable",
      summary: "پاسخ نامعتبر از XposedOrNot.",
      evidence: [],
    };
  }
  if (typeof json.Error === "string" && /not found/i.test(json.Error)) {
    return {
      key: "xposedornot",
      label: "XposedOrNot Breach Analytics",
      status: "clean",
      confidence: "observed",
      summary: "این ایمیل در پایگاه نشت‌های XposedOrNot یافت نشد.",
      evidence: [],
    };
  }
  const details = Array.isArray(json?.ExposedBreaches?.breaches_details) ? json.ExposedBreaches.breaches_details : [];
  const siteStr = String(json?.BreachesSummary?.site || "").trim();
  const siteList = siteStr ? siteStr.split(";").map((s) => s.trim()).filter(Boolean) : [];
  if (!details.length && !siteList.length) {
    return {
      key: "xposedornot",
      label: "XposedOrNot Breach Analytics",
      status: "clean",
      confidence: "observed",
      summary: "هیچ سابقهٔ افشایی در XposedOrNot یافت نشد.",
      evidence: [],
    };
  }
  const names = details.length
    ? [...new Set(details.map((b) => sanitizeDisplayLabel(b?.breach || "", 36)).filter(Boolean))]
    : siteList.slice(0, 8).map((s) => sanitizeDisplayLabel(s, 36));
  const dataTypes = new Set();
  for (const b of details) {
    for (const part of String(b?.xposed_data || "").split(";")) {
      const cleanPart = sanitizeDisplayLabel(part.trim(), 28);
      if (cleanPart) dataTypes.add(cleanPart);
    }
  }
  const plainRisk = Number(json?.BreachMetrics?.passwords_strength?.[0]?.PlainText || 0) > 0
    || Number(json?.BreachMetrics?.passwords_strength?.[0]?.EasyToCrack || 0) > 0;
  return {
    key: "xposedornot",
    label: "XposedOrNot Breach Analytics",
    status: "hit",
    severity: plainRisk || names.length >= 3 ? "critical" : "high",
    confidence: "observed",
    points: Math.min(28 + names.length * 4 + (plainRisk ? 10 : 0), 48),
    hasCredentialLeak: true,
    summary: `ایمیل در ${names.length} نشت داده (${names.slice(0, 4).join("، ")}) یافت شد${dataTypes.size ? ` · داده‌های لو رفته: ${[...dataTypes].slice(0, 4).join("، ")}` : ""}.`,
    evidence: names.slice(0, 4).map((n) => ({
      source: "xposedornot",
      url: "https://xposedornot.com/",
      detail: n,
    })),
  };
}

// ── Layer 3f: GitHub Public API (Numeric ID mentions + Author Email exposure) ─
function buildGitHubHeaders(env) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const tok = String(env?.SYLVIE_GITHUB_OSINT_TOKEN || "").trim();
  if (tok) headers.Authorization = `Bearer ${tok}`;
  return headers;
}

async function inspectGitHubNumericId(numericId, env) {
  const idStr = String(numericId || "").trim();
  const isChan = /^-100\d{6,17}$/.test(idStr);
  const searchTok = isChan ? idStr : (/^\d{6,20}$/.test(idStr) ? idStr : "");
  if (!searchTok) return null;
  const headers = buildGitHubHeaders(env);
  const useCodeEndpoint = Boolean(headers.Authorization);
  const endpoint = useCodeEndpoint
    ? `https://api.github.com/search/code?q=${encodeURIComponent(`"${searchTok}"`)}&per_page=5`
    : `https://api.github.com/search/issues?q=${encodeURIComponent(`"${searchTok}" telegram`)}&per_page=5`;
  const res = await safeApiFetch(endpoint, { headers, timeoutMs: 4200 });
  if (!res.ok) {
    return {
      key: "github_id",
      label: "جستجوی عمومی GitHub برای آیدی",
      status: "unavailable",
      summary: (res.status === 403 || res.status === 429)
        ? "سهمیهٔ ساعتی API گیت‌هاب موقتاً پر شده است."
        : "جستجوی عمومی گیت‌هاب در دسترس نبود.",
      evidence: [],
    };
  }
  const json = tryJson(res.text);
  const items = Array.isArray(json?.items) ? json.items : [];
  const exactHits = [];
  for (const it of items) {
    const textBlob = `${it?.title || ""} ${it?.body || ""} ${it?.path || ""} ${it?.repository?.full_name || ""}`;
    if (useCodeEndpoint || containsExactToken(textBlob, idStr)) {
      exactHits.push({
        url: it?.html_url || "https://github.com",
        detail: sanitizeDisplayLabel(it?.repository?.full_name || it?.title || it?.path || "GitHub Match", 64),
      });
    }
  }
  if (!exactHits.length) {
    return {
      key: "github_id",
      label: "جستجوی عمومی GitHub برای آیدی",
      status: "clean",
      confidence: "observed",
      summary: `آیدی ${idStr} در ${useCodeEndpoint ? "کدهای عمومی" : "issue/گزارش‌های عمومی"} گیت‌هاب یافت نشد.`,
      evidence: [],
    };
  }
  return {
    key: "github_id",
    label: "جستجوی عمومی GitHub برای آیدی",
    status: "hit",
    severity: "medium",
    confidence: "observed",
    points: Math.min(18 + exactHits.length * 4, 30),
    hasCodeExposure: true,
    summary: `آیدی عددی در ${exactHits.length} مورد عمومی گیت‌هاب مشاهده شد.`,
    evidence: exactHits.slice(0, 3).map((h) => ({ source: "github", ...h })),
  };
}

async function inspectGitHubUsernameAndCommits(username, env, { isGroup = false } = {}) {
  const clean = normalizeUsername(username);
  if (!clean || clean.length > 39 || !/^[a-z0-9-]+$/i.test(clean)) return null;
  const headers = buildGitHubHeaders(env);
  const [userRes, commitRes] = await Promise.all([
    safeApiFetch(`https://api.github.com/users/${encodeURIComponent(clean)}`, { headers, timeoutMs: 4000 }),
    safeApiFetch(`https://api.github.com/search/commits?q=${encodeURIComponent(`author:${clean}`)}&per_page=30&sort=author-date`, { headers, timeoutMs: 4200 }),
  ]);

  const discoveredEmails = [];
  const evidence = [];
  let userExists = false;
  let linksToTelegram = false;
  let commitStatus = "unknown";

  if (userRes.ok) {
    const uj = tryJson(userRes.text);
    if (uj && uj.login) {
      userExists = true;
      const bio = String(uj.bio || "");
      const blog = String(uj.blog || "");
      linksToTelegram = new RegExp(`(?:t\\.me\\/|telegram\\.me\\/|@)${escapeRegExp(clean)}\\b`, "i").test(`${bio} ${blog}`);
      evidence.push({
        source: "github-user",
        url: uj.html_url || `https://github.com/${clean}`,
        detail: `حساب گیت‌هاب @${uj.login}${linksToTelegram ? " (دارای لینک مستقیم به تلگرام در پروفایل)" : " (هم‌نامی پلتفرم)"}`,
      });
      if (uj.email && isExplicitEmailQuery(uj.email) && !/noreply\.github\.com$/i.test(uj.email)) {
        discoveredEmails.push(uj.email.toLowerCase());
      }
    }
  }

  if (commitRes.status === 422 && /Search text is required|qualifiers only/i.test(commitRes.text)) {
    commitStatus = "clean_no_commits";
  } else if (commitRes.ok) {
    const cj = tryJson(commitRes.text);
    const items = Array.isArray(cj?.items) ? cj.items : [];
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
      for (const e of realEmails) {
        if (!discoveredEmails.includes(e)) discoveredEmails.push(e);
      }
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
      key: "github_username",
      label: "GitHub پروفایل و ایمیل کامیت‌ها",
      status: "hit",
      severity: "medium",
      confidence: linksToTelegram ? "observed" : "probable",
      points: linksToTelegram ? 24 : 14,
      hasCodeExposure: true,
      summary: `حساب هم‌نام @${clean} در گیت‌هاب دارای کامیت با ایمیل واقعی است (${maskedList.join("، ")})؛ توجه: هدر ایمیل کامیت قابل جعل است و صرفاً هم‌نامی یا سرنخ احتمالی است.`,
      evidence,
      discoveredEmails: linksToTelegram ? discoveredEmails.slice(0, 1) : [],
    };
  }
  if (userExists) {
    return {
      key: "github_username",
      label: "GitHub پروفایل و ایمیل کامیت‌ها",
      status: "hit",
      severity: "low",
      confidence: linksToTelegram ? "probable" : "unverified",
      points: linksToTelegram ? 10 : 4,
      summary: linksToTelegram
        ? `حساب GitHub @${clean} با ارجاع مستقیم به تلگرام پیدا شد${commitStatus === "good_noreply" ? " (خوشبختانه ایمیل کامیت‌ها با noreply محافظت شده است)" : ""}.`
        : `یک حساب هم‌نام @${clean} در GitHub وجود دارد (هم‌نامی تاییدنشده؛ بدون پیوند قطعی به اکانت تلگرام).`,
      evidence,
      discoveredEmails: linksToTelegram ? discoveredEmails.slice(0, 1) : [],
    };
  }
  if (userRes.status === 404) {
    return {
      key: "github_username",
      label: "GitHub پروفایل و ایمیل کامیت‌ها",
      status: "clean",
      confidence: "confirmed",
      summary: `حساب هم‌نام @${clean} در GitHub وجود ندارد.`,
      evidence: [],
      discoveredEmails: [],
    };
  }
  return {
    key: "github_username",
    label: "GitHub پروفایل و ایمیل کامیت‌ها",
    status: "unavailable",
    summary: "سرویس GitHub موقتاً پاسخ نداد یا سقف درخواست پر بود.",
    evidence: [],
    discoveredEmails: [],
  };
}

// ── Layer 3g: Cross-Platform Identity Signals (Keybase verified state=1 + HN + Bluesky) ─
async function inspectCrossPlatformProfiles(username) {
  const clean = normalizeUsername(username);
  if (!clean) return [];
  const tasks = [];

  // Keybase (1-20 chars [a-z0-9_])
  if (/^[a-z0-9_]{1,20}$/i.test(clean)) {
    tasks.push((async () => {
      const res = await safeApiFetch(`https://keybase.io/_/api/1.0/user/lookup.json?username=${encodeURIComponent(clean.toLowerCase())}`, { headers: { Accept: "application/json" } });
      if (!res.ok || res.status === 429) {
        return { key: "keybase", label: "Keybase Verified Identity Graph", status: "unavailable", summary: "سرویس Keybase در دسترس نبود.", evidence: [] };
      }
      const j = tryJson(res.text);
      const code = Number(j?.status?.code ?? -1);
      if (code === 205) {
        return { key: "keybase", label: "Keybase Verified Identity Graph", status: "clean", confidence: "confirmed", summary: "حساب Keybase با این یوزرنیم ثبت نشده است.", evidence: [] };
      }
      if (code !== 0 || !j?.them) {
        return { key: "keybase", label: "Keybase Verified Identity Graph", status: "unavailable", summary: "پاسخ نامعتبر از Keybase.", evidence: [] };
      }
      const proofsRaw = Array.isArray(j.them?.proofs_summary?.all) ? j.them.proofs_summary.all : [];
      const verified = proofsRaw.filter((p) => Number(p?.state) === 1);
      const proofNames = verified.map((p) => `${sanitizeDisplayLabel(p.proof_type, 16)}:${sanitizeDisplayLabel(p.nametag, 24)}`).slice(0, 5);
      return {
        key: "keybase",
        label: "Keybase Verified Identity Graph",
        status: "hit",
        severity: verified.length ? "medium" : "low",
        confidence: verified.length ? "probable" : "unverified",
        points: verified.length ? 12 : 4,
        summary: verified.length
          ? `پروفایل Keybase هم‌نام دارای ${verified.length} پیوند تاییدشده است (${proofNames.join("، ")}) — احتمال لو رفتن گراف هویتی در صورت یکسان‌بودن یوزرنیم.`
          : `پروفایل Keybase هم‌نام برای @${clean} وجود دارد (بدون اثبات متقابل تاییدشده).`,
        evidence: [{ source: "keybase", url: `https://keybase.io/${encodeURIComponent(clean.toLowerCase())}`, detail: proofNames.join(", ") || "Keybase profile" }],
      };
    })());
  }

  // Hacker News + Bluesky (lightweight name-reuse signal)
  if (/^[a-z0-9_-]{1,30}$/i.test(clean)) {
    tasks.push((async () => {
      const [hn, bsky] = await Promise.all([
        safeApiFetch(`https://hacker-news.firebaseio.com/v0/user/${encodeURIComponent(clean.toLowerCase())}.json`, { headers: { Accept: "application/json" }, timeoutMs: 3500 }),
        safeApiFetch(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(`${clean.toLowerCase()}.bsky.social`)}`, { headers: { Accept: "application/json" }, timeoutMs: 3500 }),
      ]);
      const foundOn = [];
      const evidence = [];
      let anyReachable = false;
      if (hn.ok && hn.status < 500) {
        anyReachable = true;
        const hj = tryJson(hn.text);
        if (hj && hj.id) {
          foundOn.push("Hacker News");
          evidence.push({ source: "hackernews", url: `https://news.ycombinator.com/user?id=${encodeURIComponent(hj.id)}`, detail: `HN: ${hj.id}` });
        }
      }
      if (bsky.status === 200 || bsky.status === 400 || bsky.status === 404) {
        anyReachable = true;
        const bj = bsky.ok ? tryJson(bsky.text) : null;
        if (bj && bj.handle) {
          foundOn.push("Bluesky");
          evidence.push({ source: "bluesky", url: `https://bsky.app/profile/${encodeURIComponent(bj.handle)}`, detail: `Bluesky: ${bj.handle}` });
        }
      }
      if (!anyReachable) {
        return { key: "social_reuse", label: "هم‌نامی پلتفرم‌های دیگر (HN / Bluesky)", status: "unavailable", summary: "سرویس‌های بررسی هم‌نامی در دسترس نبودند.", evidence: [] };
      }
      if (!foundOn.length) {
        return { key: "social_reuse", label: "هم‌نامی پلتفرم‌های دیگر (HN / Bluesky)", status: "clean", confidence: "observed", summary: "هم‌نامی در Hacker News یا Bluesky مشاهده نشد.", evidence: [] };
      }
      return {
        key: "social_reuse",
        label: "هم‌نامی پلتفرم‌های دیگر (HN / Bluesky)",
        status: "hit",
        severity: "low",
        confidence: "unverified",
        points: 4,
        summary: `هم‌نامی احتمالی در ${foundOn.join(" و ")} دیده شد (هم‌نامی به تنهایی مالکیت مشترک را ثابت نمی‌کند، اما از ریسک استفادهٔ تکراری یوزرنیم است).`,
        evidence,
      };
    })());
  }

  return Promise.all(tasks);
}

// ── Layer 4: Optional Keyed Sources (HIBP v3, LeakCheck v2, LeakOSINT, Custom Bridge) ─
async function inspectOptionalKeyedSources({ numericId, username, email, env, isPrivate }) {
  const tasks = [];
  const hibpKey = String(env?.HIBP_API_KEY || "").trim();
  if (hibpKey && email && isPrivate) {
    tasks.push((async () => {
      const url = `https://haveibeenpwned.com/api/v3/breachedaccount/${encodeURIComponent(email)}?truncateResponse=false`;
      const res = await safeApiFetch(url, { headers: { "hibp-api-key": hibpKey, Accept: "application/json" } });
      if (res.status === 404) {
        return { key: "hibp", label: "Have I Been Pwned v3", status: "clean", confidence: "confirmed", summary: "در پایگاه Have I Been Pwned ثبت نشده است.", evidence: [] };
      }
      if (!res.ok) {
        return { key: "hibp", label: "Have I Been Pwned v3", status: "unavailable", summary: "خطا یا محدودیت نرخ در HIBP v3.", evidence: [] };
      }
      const arr = tryJson(res.text);
      if (!Array.isArray(arr) || !arr.length) {
        return { key: "hibp", label: "Have I Been Pwned v3", status: "clean", confidence: "confirmed", summary: "نشتی در HIBP یافت نشد.", evidence: [] };
      }
      const names = arr.slice(0, 6).map((b) => sanitizeDisplayLabel(b?.Title || b?.Name || "Breach", 32));
      return {
        key: "hibp",
        label: "Have I Been Pwned v3",
        status: "hit",
        severity: "critical",
        confidence: "confirmed",
        points: Math.min(32 + arr.length * 4, 48),
        hasCredentialLeak: true,
        summary: `در ${arr.length} نشت HIBP تایید شد: ${names.slice(0, 4).join("، ")}.`,
        evidence: names.slice(0, 4).map((n) => ({ source: "hibp", url: "https://haveibeenpwned.com/", detail: n })),
      };
    })());
  }

  const leakOsintKey = String(env?.LEAKOSINT_API_KEY || "").trim();
  const targetForOsint = numericId || username || email;
  if (leakOsintKey && targetForOsint) {
    tasks.push((async () => {
      const body = JSON.stringify({ token: leakOsintKey, request: String(targetForOsint), limit: 5, lang: "en" });
      const res = await safeApiFetch("https://leakosintapi.com/", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body,
      });
      if (!res.ok) {
        return { key: "leakosint", label: "LeakOSINT Multi-Index", status: "unavailable", summary: "سرویس LeakOSINT پاسخ نداد.", evidence: [] };
      }
      const j = tryJson(res.text);
      if (!j || j["Error code"]) {
        return { key: "leakosint", label: "LeakOSINT Multi-Index", status: "unavailable", summary: "کلید یا سهمیهٔ LeakOSINT در دسترس نبود.", evidence: [] };
      }
      const list = j.List && typeof j.List === "object" ? Object.entries(j.List) : [];
      const realDbs = list.filter(([k]) => k && k !== "No results found");
      if (!realDbs.length) {
        return { key: "leakosint", label: "LeakOSINT Multi-Index", status: "clean", confidence: "observed", summary: "رکوردی در LeakOSINT یافت نشد.", evidence: [] };
      }
      const dbNames = realDbs.slice(0, 5).map(([k]) => sanitizeDisplayLabel(k, 36));
      return {
        key: "leakosint",
        label: "LeakOSINT Multi-Index",
        status: "hit",
        severity: "high",
        confidence: "observed",
        points: Math.min(28 + realDbs.length * 5, 45),
        hasCredentialLeak: true,
        summary: `تطابق در ${realDbs.length} دیتابیس ایندکس LeakOSINT (${dbNames.join("، ")})؛ جزئیات حساس ماسک/حذف شد.`,
        evidence: dbNames.map((d) => ({ source: "leakosint", url: "https://leakosint.com/", detail: d })),
      };
    })());
  }

  const leakCheckKey = String(env?.LEAKCHECK_API_KEY || "").trim();
  const targetForLc = (email && isPrivate) ? email : (username || null);
  if (leakCheckKey && targetForLc) {
    tasks.push((async () => {
      const url = `https://leakcheck.io/api/v2/query/${encodeURIComponent(targetForLc)}`;
      const res = await safeApiFetch(url, {
        headers: { "X-API-Key": leakCheckKey, Accept: "application/json" },
      });
      if (!res.ok) {
        return { key: "leakcheck_v2", label: "LeakCheck Pro (v2)", status: "unavailable", summary: "سرویس LeakCheck v2 در دسترس نبود یا محدودیت نرخ داشت.", evidence: [] };
      }
      const j = tryJson(res.text);
      if (!j || j.success === false) {
        return { key: "leakcheck_v2", label: "LeakCheck Pro (v2)", status: "unavailable", summary: "پاسخ نامعتبر از LeakCheck v2.", evidence: [] };
      }
      const found = Number(j.found || 0);
      const list = Array.isArray(j.result) ? j.result : [];
      if (found <= 0 && !list.length) {
        return { key: "leakcheck_v2", label: "LeakCheck Pro (v2)", status: "clean", confidence: "confirmed", summary: "تطابقی در ایندکس LeakCheck v2 یافت نشد.", evidence: [] };
      }
      const sources = [...new Set(list.map((r) => sanitizeDisplayLabel(r?.source?.name || r?.origin || "Breach", 32)).filter(Boolean))];
      return {
        key: "leakcheck_v2",
        label: "LeakCheck Pro (v2)",
        status: "hit",
        severity: "critical",
        confidence: "confirmed",
        points: Math.min(30 + Math.max(found, list.length) * 4, 46),
        hasCredentialLeak: true,
        summary: `تایید در ${Math.max(found, list.length)} رکورد LeakCheck Pro${sources.length ? `: ${sources.slice(0, 4).join("، ")}` : ""} (جزئیات خام گذرواژه حذف شد).`,
        evidence: sources.slice(0, 4).map((s) => ({ source: "leakcheck-v2", url: "https://leakcheck.io/", detail: s })),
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
      const res = await safeApiFetch(u.toString(), { headers, validateUrl: true });
      if (!res.ok) {
        return { key: "custom_breach", label: "منبع اختصاصی مالک (Breach API)", status: "unavailable", summary: "منبع اختصاصی تنظیم‌شده در دسترس نبود.", evidence: [] };
      }
      const j = tryJson(res.text);
      if (!j || typeof j !== "object") {
        return { key: "custom_breach", label: "منبع اختصاصی مالک (Breach API)", status: "unavailable", summary: "پاسخ نامعتبر از منبع اختصاصی.", evidence: [] };
      }
      const exposed = Boolean(j.exposed || j.found > 0 || (Array.isArray(j.hits) && j.hits.length));
      if (!exposed) {
        return { key: "custom_breach", label: "منبع اختصاصی مالک (Breach API)", status: "clean", confidence: "observed", summary: "منبع اختصاصی مالک موردی گزارش نکرد.", evidence: [] };
      }
      return {
        key: "custom_breach",
        label: "منبع اختصاصی مالک (Breach API)",
        status: "hit",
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
}) {
  const steps = [];
  const hasInfostealer = hits.some((h) => h.isInfostealer);
  const hasCredential = hits.some((h) => h.hasCredentialLeak);
  const hasCode = hits.some((h) => h.hasCodeExposure);
  const hasSurfaceId = hits.some((h) => h.key === "web_id_surface" || h.key === "github_id");
  const hasBioEmail = hits.some((h) => h.key === "tme_public" && /ایمیل عمومی/.test(h.summary || ""));
  const hasWaybackOrIndex = hits.some((h) => h.key === "wayback_tme" || h.key === "web_username_surface");
  const hasCrossPlatform = hits.some((h) => h.key === "keybase" || h.key === "social_reuse" || h.key === "github_username");

  if (hits.length > 0 && (hasInfostealer || hasCredential || hasCode || hasSurfaceId || hasBioEmail || hasWaybackOrIndex)) {
    if (hasInfostealer) {
      steps.push({
        priority: "🔴 فوری",
        title: "اول دستگاه را پاکسازی کنید، بعد رمزها را عوض کنید",
        detail: "چون سابقهٔ بدافزار سرقت اطلاعات (Infostealer) دیده شد، اگر بدون پاکسازی دستگاه رمز را عوض کنید دوباره دزدیده می‌شود. یک اسکن کامل ضدبدافزار بزنید و نشست‌های Active Sessions تلگرام را همین الان Terminate کنید.",
      });
    }
    if (hasCredential) {
      steps.push({
        priority: "🔴 فوری",
        title: "تغییر گذرواژه‌ها و فعال‌سازی تایید دومرحله‌ای (2FA)",
        detail: "گذرواژهٔ سرویس‌های آسیب‌دیده و هر حسابی که رمز مشابه داشته را با رمز منحصربه‌فرد جدید جایگزین کنید؛ برای تلگرام حتماً Two-Step Verification (Cloud Password) بگذارید یا رمز آن را عوض کنید.",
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
    if (hasCrossPlatform) {
      steps.push({
        priority: "🟡 تکمیلی",
        title: "جداسازی یوزرنیم تلگرام از سایر پلتفرم‌ها",
        detail: "یکسان‌بودن @username در تلگرام با گیت‌هاب/Keybase/شبکه‌های اجتماعی همبستگی هویتی می‌سازد؛ برای اکانت‌های حساس از نام کاربری غیرتکراری استفاده کنید.",
      });
    }
  } else {
    // Clean / Low-exposure hardening checklist tailored to observed target traits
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

  if (cleanCount === 0 && !hits.length) {
    steps.unshift({
      priority: "⚠️ توجه",
      title: "پوشش منابع اینترنتی ناکامل بود",
      detail: "به دلیل محدودیت حالت حریم خصوصی یا در دسترس نبودن موقت منابع بیرونی، پاک بودن قطعی قابل تایید نیست؛ بعداً دوباره اسکن کنید.",
    });
  }
  return steps.slice(0, 5);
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
} = {}) {
  const rawQ = String(query || "").trim();

  // Privacy guard in group chats: block explicit email / phone lookups publicly
  if (isGroup && rawQ && (isExplicitEmailQuery(rawQ) || isExplicitPhoneQuery(rawQ))) {
    return {
      action: "group_sensitive_blocked",
      html: `🔒 <b>بررسی مستقیم ایمیل یا شماره تلفن در گروه مجاز نیست</b>\n<blockquote>برای حفظ حریم خصوصی اعضا و جلوگیری از افشای اطلاعات شخصی در چت عمومی، لطفاً بررسی مستقیم ایمیل را فقط در گفتگوی خصوصی با ربات انجام دهید.\n└ 💡 در گروه می‌توانید با <code>/idcheck</code> (خودتان)، ریپلای یا <code>/idcheck @username</code> وضعیت آیدی تلگرام را بررسی کنید.</blockquote>`,
      inlineKeyboard: null,
    };
  }
  if (isExplicitPhoneQuery(rawQ)) {
    return {
      action: "phone_not_supported",
      html: `ℹ️ <b>بررسی مستقیم شماره تلفن فعلاً فعال نیست</b>\n<blockquote>لطفاً آیدی عددی تلگرام، <code>@username</code> یا (در گفتگوی خصوصی) آدرس ایمیل را ارسال کنید:\n└ مثال: <code>/idcheck 123456789</code> یا <code>/idcheck @username</code></blockquote>`,
      inlineKeyboard: null,
    };
  }

  let explicitEmail = isExplicitEmailQuery(rawQ) ? rawQ.toLowerCase() : null;
  let targetRec = null;

  if (!explicitEmail) {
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
    } else if (rawQ && /^@[A-Za-z][A-Za-z0-9_]{2,63}$/.test(rawQ)) {
      targetRec = { id: null, name: rawQ, username: normalizeUsername(rawQ), kind: "user" };
    } else {
      return {
        action: "not_found",
        html: resolved?.html || `⚠️ <b>هدف معتبری برای بررسی پیدا نشد</b>\n<blockquote>لطفاً آیدی عددی، <code>@username</code>، یا در چت خصوصی ایمیل بفرستید، یا روی پیام کاربر موردنظر <b>ریپلای</b> بزنید و <code>/idcheck</code> بنویسید.</blockquote>`,
        replyKeyboard: !isUserbotSurface && isPrivate ? buildNativePickerReplyKeyboard() : null,
        inlineKeyboard: null,
      };
    }
  }

  const numericId = targetRec?.id ? String(targetRec.id) : null;
  const username = targetRec?.username ? normalizeUsername(targetRec.username) : null;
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
  let discoveredEmails = explicitEmail ? [explicitEmail] : [];
  let tmeMeta = null;

  if (privacyLocked) {
    checks.push({
      key: "privacy_mode",
      label: "استعلام‌های سطح اینترنت",
      status: "unavailable",
      summary: "حالت سخت‌گیرانهٔ حریم خصوصی (SYLVIE_PRIVACY_MODE=1) فعال است و هیچ درخواستی به بیرون ارسال نشد.",
      evidence: [],
    });
  } else {
    const wave1 = [];
    if (username) wave1.push(inspectPublicTmeProfile(username));
    if (numericId) wave1.push(inspectNumericIdSurfaceWeb(numericId, { shortIdRisk: Boolean(epochInfo?.shortIdRisk) }));
    if (username) wave1.push(inspectUsernameSurfaceWeb(username));
    if (username) wave1.push(inspectWaybackTme(username));
    if (numericId) wave1.push(inspectGitHubNumericId(numericId, env));
    if (username) wave1.push(inspectGitHubUsernameAndCommits(username, env, { isGroup }));
    if (username) wave1.push(inspectHudsonRock("username", username));
    if (username) wave1.push(inspectProxyNovaComb("username", username, { isGroup }));
    else if (numericId && numericId.length >= 6) wave1.push(inspectProxyNovaComb("numeric_id", numericId, { isGroup }));
    if (username) wave1.push(inspectLeakCheckPublic("username", username));
    if (username) wave1.push(inspectLeakLensUsername(username));
    if (username) wave1.push(inspectCrossPlatformProfiles(username));

    const wave1Settled = await Promise.allSettled(wave1);
    for (const s of wave1Settled) {
      if (s.status !== "fulfilled" || !s.value) continue;
      const val = Array.isArray(s.value) ? s.value : [s.value];
      for (const item of val) {
        if (!item) continue;
        checks.push(item);
        if (item.key === "tme_public") tmeMeta = item;
        if (Array.isArray(item.discoveredEmails) && item.discoveredEmails.length) {
          for (const em of item.discoveredEmails) {
            if (!discoveredEmails.includes(em)) discoveredEmails.push(em);
          }
        }
      }
    }

    // Wave 2: Email-pivot checks (explicit PV email, or 1 verified bio/linked email — never spam in groups unless masked)
    const pivotEmail = explicitEmail || (discoveredEmails[0] || null);
    const wave2 = [];
    if (pivotEmail && (isPrivate || discoveredEmails.includes(pivotEmail))) {
      wave2.push(inspectXposedOrNotEmail(pivotEmail));
      wave2.push(inspectHudsonRock("email", pivotEmail));
      wave2.push(inspectLeakCheckPublic("email", pivotEmail));
      wave2.push(inspectProxyNovaComb("email", pivotEmail, { isGroup }));
    }
    wave2.push(inspectOptionalKeyedSources({ numericId, username, email: pivotEmail, env, isPrivate }));

    const wave2Settled = await Promise.allSettled(wave2);
    for (const s of wave2Settled) {
      if (s.status !== "fulfilled" || !s.value) continue;
      const val = Array.isArray(s.value) ? s.value : [s.value];
      for (const item of val) {
        if (item) checks.push(item);
      }
    }
  }

  // Deduplicate & classify hits / clean / unavailable
  const hits = checks.filter((c) => c.status === "hit");
  const clean = checks.filter((c) => c.status === "clean");
  const unavailable = checks.filter((c) => c.status === "unavailable");

  // Compute transparent 0..100 risk score (additive with diminishing cap, matching footprint-osint discipline)
  let rawPoints = 0;
  for (const h of hits) rawPoints += Number(h.points || 0);
  const riskScore = Math.min(100, Math.max(0, Math.round(rawPoints)));

  let verdictTier = "clean";
  let verdictBadge = "🟢 پاک در منابع بررسی‌شده";
  let meter = "🟩🟩🟩🟩🟩";
  if (hits.length === 0 && clean.length === 0) {
    verdictTier = "incomplete";
    verdictBadge = "⚪️ پوشش ناکامل (بدون نتیجه قطعی)";
    meter = "⬜️⬜️⬜️⬜️⬜️";
  } else if (riskScore >= 55) {
    verdictTier = "critical";
    verdictBadge = "🔴 ریسک بالا / افشای جدی";
    meter = "🟥🟥🟥🟥🟥";
  } else if (riskScore >= 25) {
    verdictTier = "high";
    verdictBadge = "🟠 ریسک متوسط تا بالا";
    meter = "🟧🟧🟧🟧⬜️";
  } else if (riskScore > 0) {
    verdictTier = "low";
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
  });

  const targetDisplay = explicitEmail
    ? maskEmailAddress(explicitEmail, { strictMaskDomain: isGroup })
    : sanitizeDisplayLabel(targetRec?.name || (username ? `@${username}` : `User ${numericId}`), 44);

  const report = formatIdExposureReportHtml({
    targetDisplay,
    numericId,
    username,
    explicitEmail,
    epochInfo,
    tmeMeta,
    riskScore,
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

  const cbTarget = numericId
    ? `id:${numericId}`
    : username
      ? `u:${username}`
      : null;

  const summaryForCopy = buildPlainCopySummary({
    targetDisplay,
    numericId,
    username,
    verdictBadge,
    riskScore,
    hits,
    clean,
    unavailable,
    advice,
  });

  const inlineKeyboard = !isUserbotSurface
    ? buildIdExposureKeyboard({
        cbTarget,
        numericId,
        isPrivate,
        summaryForCopy,
      })
    : null;

  return {
    action: "completed",
    target: { numericId, username, email: explicitEmail ? maskEmailAddress(explicitEmail, { strictMaskDomain: isGroup }) : null, kind },
    riskScore,
    verdictTier,
    hitsCount: hits.length,
    cleanCount: clean.length,
    unavailableCount: unavailable.length,
    checks,
    advice,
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
  epochInfo,
  tmeMeta,
  riskScore,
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

  // Target header summary
  const targetParts = [`👤 <b>هدف:</b> ${escapeIdentityHtml(targetDisplay)}`];
  if (numericId) targetParts.push(`🔢 <code>${escapeIdentityHtml(numericId)}</code>`);
  if (username) targetParts.push(`🏷 @${escapeIdentityHtml(username)}`);
  lines.push(targetParts.join(" · "));

  if (epochInfo && !epochInfo.isSystem) {
    lines.push(`⏳ <b>حدود سابقهٔ آیدی:</b> ${escapeIdentityHtml(epochInfo.era)} <i>(تخمینی)</i>`);
  }
  if (tmeMeta?.tmeExtra && verdictTier !== "incomplete" && (!username || !new RegExp(`^@?${escapeRegExp(username)}$`, "i").test(tmeMeta.tmeExtra.trim()))) {
    lines.push(`📢 <b>وضعیت t.me:</b> ${escapeIdentityHtml(tmeMeta.tmeExtra.slice(0, 60))}`);
  }

  lines.push(`\n📊 <b>امتیاز ریسک:</b> <b>${riskScore}/100</b> ${meter} · <b>${verdictBadge}</b>`);

  // Hits or Clean block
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
      hitLines.push(`<i>… و ${hits.length - 6} یافتهٔ دیگر در فهرست منابع پایین.</i>`);
    }
    lines.push(`\n🔍 <b>یافته‌ها و تطابق‌ها (${hits.length})</b>\n<blockquote>${hitLines.join("\n")}</blockquote>`);
  } else if (!privacyLocked) {
    const scopeNote = (!username && !explicitEmail)
      ? "بیشتر دیتابیس‌های افشا بر اساس ایمیل/یوزرنیم فهرست می‌شوند؛ این آیدی عددی در ایندکس‌های عمومی و منابع آزاد بررسی‌شده دیده نشد (اما نبود نتیجه در سطح وب تضمین ۱۰۰٪ نبود افشا در منابع بسته نیست)."
      : "در تمامی منابع آزاد بررسی‌شده، تطابق افشاشده‌ای برای این شناسه دیده نشد.";
    lines.push(`\n✅ <b>نتیجهٔ بررسی</b>\n<blockquote>${escapeIdentityHtml(scopeNote)}\n└ پوشش موفق: <b>${clean.length}</b> منبع پاک${unavailable.length ? ` · <b>${unavailable.length}</b> منبع ناموجود` : ""}</blockquote>`);
  }

  // Actionable Advice Block (Remediation if exposed, Security Hardening if clean)
  const adviceHeading = hits.length > 0
    ? `🛠 <b>اقدامات لازم و راهنمای پاکسازی</b>`
    : `🔐 <b>چطور امنیت این حساب را بیشتر کنیم؟</b>`;
  const adviceBody = advice.map((a) => `${a.priority} <b>${escapeIdentityHtml(a.title)}</b>\n└ ${escapeIdentityHtml(a.detail)}`).join("\n");
  lines.push(`\n${adviceHeading}\n<blockquote>${adviceBody}</blockquote>`);

  // Expandable Transparency Drawer: overflow hits + checked/clean/unavailable sources + methodology note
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
  drawer.push(`\n<i>ℹ️ سیاست امنیتی: هیچ گذرواژهٔ خام، توکن یا ایمیل افشاشدهٔ کامل${isGroup ? " در گروه" : ""} نمایش داده یا ذخیره نمی‌شود. تخمین سن آیدی صرفاً تقریبی است.</i>`);

  lines.push(`\n<blockquote expandable>📋 <b>جزئیات کامل منابع بررسی‌شده (${clean.length + hits.length}/${clean.length + hits.length + unavailable.length} پاسخ‌گو)</b>\n${drawer.join("\n")}</blockquote>`);

  return clampTelegramHtml(lines.join("\n"));
}

function buildPlainCopySummary({ targetDisplay, numericId, username, verdictBadge, riskScore, hits, clean, unavailable, advice }) {
  const parts = [
    `Sylvie ID Audit: ${targetDisplay}${numericId ? ` (ID: ${numericId})` : ""}${username ? ` (@${username})` : ""}`,
    `Score: ${riskScore}/100 | ${verdictBadge}`,
    `Hits: ${hits.length} | Clean: ${clean.length} | Unavailable: ${unavailable.length}`,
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
  surface = null,
} = {}) {
  const resolvedSurface = surface || (isPrivate ? "private" : "group");
  const rows = [];
  const row1 = [];
  if (cbTarget) {
    const rescanCb = `idcheck_run_${cbTarget}`;
    if (UTF8_ENCODER.encode(rescanCb).length <= 64) {
      row1.push({ text: "🔄 اسکن مجدد", callback_data: rescanCb, style: "primary" });
    }
  }
  row1.push({ text: "🛡 قفل تلگرام", callback_data: "idcheck_hardening" });
  rows.push(row1);

  const row2 = [];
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

  if (isPrivate) {
    rows.push([{ text: "👤 بررسی اکانت دیگر", callback_data: "id_open_picker" }]);
  }
  return rows.length
    ? applyResponsiveKeyboardLayout({ inline_keyboard: rows }, { surface: resolvedSurface })
    : null;
}

// Safe HTML truncation (preserves balanced <b>/<i>/<code>/<a>/<blockquote>/<blockquote expandable> tags <= 4096)
function clampTelegramHtml(html, maxLen = 3980) {
  const text = String(html || "");
  if (text.length <= maxLen) return text;
  let sliced = text.slice(0, maxLen - 64);
  const lastLt = sliced.lastIndexOf("<");
  const lastGt = sliced.lastIndexOf(">");
  if (lastLt > lastGt) sliced = sliced.slice(0, lastLt);
  sliced = sliced.replace(/&[a-zA-Z0-9#]{0,10}$/, "");
  const lastNl = sliced.lastIndexOf("\n");
  if (lastNl > maxLen * 0.6) sliced = sliced.slice(0, lastNl);
  // Balance basic tags safely
  const stack = [];
  const tagRe = /<\/?(b|strong|i|em|u|s|code|pre|a|blockquote)(?:\s[^>]*)?>/gi;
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

// Dedicated Telegram Hardening Guide (for inline button callback "idcheck_hardening")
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
