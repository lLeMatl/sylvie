// Telegram Numeric ID Exposure, Disclosed-Data Matching & Account Security Advisor
//
// Combines verified open-source OSINT & anti-abuse engineering patterns:
//   - yasinfadayiee/telegram-id-creation-date-table (MIT): 56-point Telegram ID
//     creation-era interpolation & historical scraper window assessment
//   - stufently/telegram-antispam (MIT): CAS (api.cas.chat) & LOLS (api.lols.bot)
//     direct numeric user_id blocklist/scam lookup semantics
//   - RanaKhan77/Exposure-Check-OSINT (Apache-2.0): parallel keyless OSINT lanes
//     (HudsonRock, LeakLens MCP, ProxyNova COMB, Keybase), strict PII masking,
//     and honest-degradation verdicts ("unavailable" never fakes "clean")
//   - HackUnderway/HudsonRock (MIT): Cavalier infostealer metadata schema
//   - r4venrudy/rudy-breach-checker (MIT): byte-capped JSON reader, header-based
//     breach API auth (never key-in-URL), and user lookup cooldown
//   - rosyidesemka/rexsint-bot (MIT): optional owner-configured LeakOSINT JSON API
//
// Security & privacy invariants:
//   1. SYLVIE_PRIVACY_MODE=1 disables ALL outbound HTTP lookups cleanly and runs
//      only local account-era & attack-surface security analysis.
//   2. Raw leaked passwords, unmasked phones, unmasked emails, and victim machine
//      IPs/hostnames are NEVER returned in Telegram chat replies or stored.
//   3. Deep breach-corpus API keys (LEAKOSINT_API_KEY, BREACH_API_KEY) run ONLY
//      for the owner in private chat — never in groups or for guests.
//   4. Username-pivoted third-party checks (HudsonRock, LeakLens, ProxyNova,
//      Keybase) run ONLY in private chat (never publicly embarrassing or doxing
//      group participants in front of bystanders).

import { isPrivacyMode, isStrictPrivacyMode, scrubLogValue } from "./security.js";
import { assertPublicUrl } from "./netguard.js";
import {
  escapeIdentityHtml,
  estimateTelegramAccountAge,
  normalizeUsername,
  sanitizeDisplayLabel,
  truncateTelegramHtmlSafe,
  validTelegramId,
} from "./identity.js";

export { estimateTelegramAccountAge };

const MAX_JSON_BYTES = 1024 * 1024;
const EXPOSURE_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 80;
const DEFAULT_HTTP_TIMEOUT_MS = 7000;
const WEB_SEARCH_BUDGET_MS = 5500;

// Bounded isolate cache (in-memory only, never persisted plaintext PII)
const exposureCache = new Map();
const lookupCooldown = new Map();

export function validEmailAddress(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s || s.length > 254) return "";
  return /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]+\.[a-z]{2,24}$/.test(s) ? s : "";
}

function decodeHtmlEntitiesMinimal(s) {
  return String(s || "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function extractFirstEmailFromText(raw) {
  const m = String(raw || "").match(/\b([A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,24})\b/);
  return m ? validEmailAddress(m[1]) : "";
}

// ── PII Masking & Unverified Content Sanitization ───────────────────
export function maskPhone(raw) {
  const s = String(raw || "").trim();
  const digits = s.replace(/\D/g, "");
  if (digits.length < 7) return "[MASKED]";
  const hasPlus = s.startsWith("+");
  const head = digits.slice(0, digits.length >= 10 ? 4 : 3);
  const tail = digits.slice(-2);
  return `${hasPlus ? "+" : ""}${head}${"*".repeat(Math.max(3, digits.length - head.length - 2))}${tail}`;
}

export function maskEmail(raw) {
  const s = String(raw || "").trim();
  const at = s.indexOf("@");
  if (at < 1 || at >= s.length - 2) return "[MASKED]";
  const local = s.slice(0, at);
  const dom = s.slice(at + 1);
  const domParts = dom.split(".");
  const maskedLocal = local.length <= 2 ? `${local[0]}*` : `${local[0]}***${local[local.length - 1]}`;
  const maskedDom = domParts[0] ? `${domParts[0][0]}***${domParts.length > 1 ? "." + domParts.slice(1).join(".") : ""}` : "***";
  return `${maskedLocal}@${maskedDom}`;
}

export function redactSensitiveText(raw, maxLen = 160) {
  let s = scrubLogValue(String(raw || ""))
    .replace(/<[^>]*>/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/([A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, (m) => maskEmail(m))
    .replace(/(?<![\d/.-])(?:\+?\d[\d\s-]{8,14}\d)(?![\d/.-])/g, (m) => {
      const d = m.replace(/\D/g, "");
      if (d.length >= 10 && d.length <= 15 && !/^20\d{6,}$/.test(d)) return maskPhone(m);
      return m;
    })
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[IP-REDACTED]")
    .replace(/\b(?:password|passwd|pass|pwd|secret|token)\s*[:=]\s*\S+/gi, "[CREDENTIAL-REDACTED]")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > maxLen) s = `${s.slice(0, maxLen - 1).trim()}…`;
  return s;
}

// ── Byte-Capped JSON HTTP Reader (adapted from rudy-breach-checker) ─
async function fetchJsonCapped(url, init = {}, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS) {
  const resp = await fetch(url, {
    redirect: init.redirect || "follow",
    ...init,
    signal: init.signal || AbortSignal.timeout(timeoutMs),
  });
  if (!resp) return { ok: false, status: 0, error: "no_response", data: null };
  if (!resp.ok) {
    try { await resp.body?.cancel(); } catch {}
    return { ok: false, status: resp.status, error: `http_${resp.status}`, data: null };
  }
  if (!resp.body) {
    try {
      const data = await resp.json();
      return { ok: true, status: resp.status, data };
    } catch {
      return { ok: false, status: resp.status, error: "bad_json", data: null };
    }
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_JSON_BYTES) {
        try { await reader.cancel(); } catch {}
        return { ok: false, status: resp.status, error: "response_too_large", data: null };
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  const rawText = new TextDecoder().decode(merged);
  try {
    return { ok: true, status: resp.status, data: JSON.parse(rawText) };
  } catch {
    if (rawText.includes("data:")) {
      const lines = rawText.split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i--) {
        const ln = lines[i].trim();
        if (!ln.startsWith("data:")) continue;
        const payload = ln.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          return { ok: true, status: resp.status, data: JSON.parse(payload) };
        } catch {}
      }
    }
    return { ok: false, status: resp.status, error: "bad_json", data: null };
  }
}

// ── Individual Exposure Lanes (Isolated, Honest Degradation) ──────────

// 1. CAS (Combot Anti-Spam) — direct numeric Telegram user_id lookup
async function checkCasBlocklist(numericId) {
  const base = {
    key: "cas",
    label: "بانک ضداسپم تلگرام (CAS)",
    scope: "numeric_id",
    exposureTypes: [],
    details: [],
  };
  try {
    const res = await fetchJsonCapped(
      `https://api.cas.chat/check?user_id=${encodeURIComponent(numericId)}`,
      { headers: { Accept: "application/json" } },
    );
    if (!res.ok || !res.data || typeof res.data !== "object") {
      return { ...base, status: "unavailable", severity: "info", summary: "سرویس CAS موقتاً در دسترس نبود." };
    }
    if (res.data.ok === true && res.data.result) {
      const r = res.data.result;
      const offenses = Number(r.offenses || 1);
      const added = r.time_added ? String(r.time_added).slice(0, 10) : "";
      return {
        ...base,
        status: "hit",
        severity: "high",
        summary: `این آیدی در فهرست جهانی CAS با ${offenses} گزارش ثبت شده است${added ? ` (${added})` : ""}.`,
        details: [
          `تعداد تخلف ثبت‌شده: ${offenses}`,
          added ? `تاریخ ثبت: ${added}` : null,
        ].filter(Boolean),
        exposureTypes: ["spam_blocklist"],
      };
    }
    return { ...base, status: "clean", severity: "info", summary: "در فهرست تخلف/اسپم CAS ثبت نشده است." };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "بررسی CAS با خطای شبکه مواجه شد." };
  }
}

// 2. LOLS Anti-Spam / Scammer DB — direct numeric Telegram user_id lookup
async function checkLolsBlocklist(numericId) {
  const base = {
    key: "lols",
    label: "پایگاه اسکمر و اسپم تلگرام (LOLS)",
    scope: "numeric_id",
    exposureTypes: [],
    details: [],
  };
  try {
    const res = await fetchJsonCapped(
      `https://api.lols.bot/account?id=${encodeURIComponent(numericId)}&quick=true`,
      { headers: { Accept: "application/json" } },
    );
    if (!res.ok || !res.data || res.data.ok !== true) {
      return { ...base, status: "unavailable", severity: "info", summary: "سرویس LOLS موقتاً پاسخگو نبود." };
    }
    const d = res.data;
    if (d.banned === true || d.scammer === true) {
      const tags = [];
      if (d.scammer) tags.push("گزارش اسکم (Scammer)");
      if (d.banned) tags.push("مسدودی ضداسپم");
      if (Number(d.offenses || 0) > 0) tags.push(`${Number(d.offenses)} مورد ثبت‌شده`);
      return {
        ...base,
        status: "hit",
        severity: d.scammer ? "critical" : "high",
        summary: `این آیدی در LOLS پرچم خورده است (${tags.join(" · ")}).`,
        details: tags,
        exposureTypes: [d.scammer ? "scam_flag" : "spam_blocklist"],
      };
    }
    return { ...base, status: "clean", severity: "info", summary: "در فهرست اسکم/اسپم LOLS یافت نشد." };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "بررسی LOLS با خطای اتصال مواجه شد." };
  }
}

// 3. Public Web / Leak-Index / Paste Search for Exact Numeric ID (& optional @handle)
const WEB_LEAK_ANCHOR_RE = /(?:leak|breach|dump|paste|database|combo|stealer|osint|dox|scam|scrape|exposed|user_id|tg:\/\/|t\.me\/|telegram|تلگرام|نشت|نشتی|افشا|لورفته|دیتابیس|اسکم)/i;
const WEB_DOC_NOISE_HOST_RE = /(?:^|\.)(?:core\.telegram\.org|telegram\.org\/blog|wikipedia\.org|wikidata\.org)$/i;

export function parseAndVerifyWebMentions(searchMarkdown, numericId, username = "") {
  const txt = String(searchMarkdown || "").trim();
  if (!txt) return [];
  const cleanNum = String(numericId || "");
  const absId = cleanNum.replace(/^-/, "");
  const strippedChannelId = cleanNum.startsWith("-100") ? cleanNum.slice(4) : "";
  const uname = normalizeUsername(username) || "";
  const idBoundaryRe = absId.length >= 7
    ? new RegExp(`(?<!\\d)${cleanNum.replace("-", "-?")}(?!\\d)`)
    : null;
  const channelLinkRe = strippedChannelId.length >= 6
    ? new RegExp(`t\\.me/c/${strippedChannelId}(?![0-9])`, "i")
    : null;
  const unameRe = uname.length >= 4
    ? new RegExp(`(?:@|t\\.me/|telegram\\.me/)${uname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`, "i")
    : null;

  // Support ALL searchWeb() provider formats:
  //   1. DuckDuckGo Lite: "• Title — Snippet (https://...)" (newline-separated)
  //   2. Bing HTML:       "Title — Snippet\nhttps://..." (double-newline-separated)
  //   3. Markdown link:   "[Title](https://...) — Snippet"
  const rawParagraphs = txt.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const entries = [];
  for (const para of rawParagraphs) {
    const lines = para.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 2 && /^https?:\/\/\S+$/i.test(lines[1]) && !/^https?:\/\//i.test(lines[0])) {
      entries.push(`${lines[0]} (${lines[1]})`);
    } else {
      entries.push(...lines);
    }
  }

  const hits = [];
  const seenHosts = new Set();
  for (const entry of entries) {
    let title = "";
    let url = "";
    let snippet = "";

    const md = entry.match(/\[([^\]]{1,160})\]\((https?:\/\/[^\s)]+)\)/);
    const ddg = !md ? entry.match(/^[•\-*]?\s*(.+?)\s+\((https?:\/\/[^\s)]+)\)\s*$/) : null;
    const anyUrl = !md && !ddg ? entry.match(/(https?:\/\/[^\s)<>]+)/) : null;

    if (md) {
      title = md[1];
      url = md[2];
      snippet = entry.slice(md.index + md[0].length).replace(/^[\s\-–—:]+/, "");
    } else if (ddg) {
      url = ddg[2];
      const parts = ddg[1].split(/\s+[—–-]{1,2}\s+/);
      title = parts[0] || ddg[1];
      snippet = parts.slice(1).join(" — ");
    } else if (anyUrl) {
      url = anyUrl[1];
      title = entry.replace(anyUrl[0], "").trim();
    } else {
      continue;
    }

    let host = "";
    try { host = new URL(url).hostname.toLowerCase(); } catch {}
    if (!host) continue;

    const fullText = `${title} ${url} ${snippet}`;
    const hasId = (idBoundaryRe ? idBoundaryRe.test(fullText) : false)
      || (channelLinkRe ? channelLinkRe.test(fullText) : false);
    const hasHandle = unameRe ? unameRe.test(fullText) : false;
    if (!hasId && !hasHandle) continue;
    if (!WEB_LEAK_ANCHOR_RE.test(fullText)) continue;
    if (WEB_DOC_NOISE_HOST_RE.test(host) && !/(?:leak|breach|dump|paste|scam|نشت|افشا|لورفته)/i.test(fullText)) {
      continue;
    }
    const dedupKey = `${host}:${title.slice(0, 32)}`;
    if (seenHosts.has(dedupKey)) continue;
    seenHosts.add(dedupKey);

    const isLeakKeyword = /(?:leak|breach|dump|paste|combo|stealer|dox|scrape|نشت|نشتی|افشا|لورفته|دیتابیس)/i.test(fullText);
    hits.push({
      host,
      title: redactSensitiveText(title || host, 70),
      snippet: redactSensitiveText(snippet, 120),
      matchedBy: hasId ? "numeric_id" : "username",
      isLeakContext: isLeakKeyword,
    });
    if (hits.length >= 4) break;
  }
  return hits;
}

async function checkPublicWebIndex(numericId, username, searchWebFn, env = null) {
  const absDigits = String(numericId || "").replace(/\D/g, "");
  const base = {
    key: "web_index",
    label: "جستجوی وب عمومی و ایندکس نشت (OSINT)",
    scope: numericId ? "numeric_id" : "username",
    exposureTypes: [],
    details: [],
  };
  if (absDigits.length < 7 && (!username || username.length < 4)) {
    return {
      ...base,
      status: "skipped",
      severity: "info",
      summary: "آیدی خیلی کوتاه است (< ۷ رقم)؛ برای جلوگیری از تطابق کاذب، جستجوی آزاد وب انجام نشد.",
    };
  }
  try {
    let rawMd = null;
    if (typeof searchWebFn === "function") {
      const query = absDigits.length >= 7
        ? `"${numericId}" (telegram OR t.me OR leak OR breach OR dump OR database OR نشت OR تلگرام)`
        : `"t.me/${username}" OR "@${username}" (telegram OR leak OR breach OR dump OR scam OR paste OR نشت)`;
      let timerId = null;
      rawMd = await Promise.race([
        Promise.resolve().then(() => searchWebFn(query)),
        new Promise((resolve) => {
          timerId = setTimeout(() => resolve("__SYLVIE_WEB_TIMEOUT__"), WEB_SEARCH_BUDGET_MS);
        }),
      ]).finally(() => {
        if (timerId !== null) clearTimeout(timerId);
      });
    }
    if (rawMd !== "__SYLVIE_WEB_TIMEOUT__" && rawMd != null) {
      const verified = parseAndVerifyWebMentions(rawMd, numericId, username);
      if (!verified.length) {
        return { ...base, status: "clean", severity: "info", summary: "ارجاع تأییدشده‌ای از این شناسه در صفحات عمومی نشت/وب یافت نشد." };
      }
      const leakHits = verified.filter((h) => h.isLeakContext);
      const idDirectHits = verified.filter((h) => h.matchedBy === "numeric_id");
      const sev = leakHits.length && idDirectHits.length ? "high" : "medium";
      return {
        ...base,
        status: "hit",
        severity: sev,
        summary: leakHits.length
          ? `${verified.length} نتیجهٔ عمومی با کلیدواژهٔ نشت/دیتابیس برای این شناسه در ایندکس وب دیده شد.`
          : `${verified.length} ردپای عمومی (OSINT/ذکر شناسه در وب) برای این شناسه دیده شد.`,
        details: verified.map((h) => `${h.host} (${h.matchedBy === "numeric_id" ? "تطابق آیدی" : "تطابق یوزرنیم"}): ${h.title}`),
        exposureTypes: leakHits.length ? ["public_leak_index"] : ["public_web_mention"],
      };
    }

    // Fallback when DDG/Bing rate-limit Worker egress IPs: keyless GitHub repository search
    const ghTerm = absDigits.length >= 7 ? `"${numericId}"` : `"${username}" telegram`;
    const ghToken = String(env?.SYLVIE_GITHUB_OSINT_TOKEN || env?.GITHUB_TOKEN || "").trim();
    const ghHeaders = {
      Accept: "application/vnd.github+json",
      "User-Agent": "sylvie-telegram-security-audit",
      ...(ghToken ? { Authorization: `Bearer ${ghToken}` } : {}),
    };
    const ghRes = await fetchJsonCapped(
      `https://api.github.com/search/repositories?q=${encodeURIComponent(ghTerm)}&per_page=5`,
      { headers: ghHeaders, redirect: "error" },
      4500,
    ).catch(() => null);
    if (ghRes?.ok && Array.isArray(ghRes.data?.items)) {
      const idRe = absDigits.length >= 7 ? new RegExp(`(?<!\\d)${absDigits}(?!\\d)`) : null;
      const safeU = username ? String(username).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";
      const uRe = safeU ? new RegExp(`(?<![A-Za-z0-9_])${safeU}(?![A-Za-z0-9_])`, "i") : null;
      const matches = [];
      for (const it of ghRes.data.items.slice(0, 5)) {
        const hay = `${it?.full_name || ""} ${it?.description || ""}`;
        if ((idRe && idRe.test(hay)) || (uRe && uRe.test(hay))) {
          matches.push(`github.com: ${redactSensitiveText(it?.full_name || "", 48)}`);
        }
      }
      if (matches.length) {
        return {
          ...base,
          status: "hit",
          severity: "medium",
          summary: `${matches.length} مخزن عمومی در GitHub به این شناسه اشاره داشته است.`,
          details: matches.slice(0, 3),
          exposureTypes: ["public_web_mention"],
        };
      }
      return { ...base, status: "clean", severity: "info", summary: "در جستجوی پشتیبان GitHub ارجاعی یافت نشد (موتور وب عمومی پاسخ نداد)." };
    }
    return { ...base, status: "unavailable", severity: "info", summary: "جستجوی وب عمومی در این لحظه پاسخ نداد." };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "خطا در جستجوی وب عمومی." };
  }
}

// 4. HudsonRock Cavalier Infostealer (username-level, PV only, counts+dates+families only)
async function checkHudsonRockUsername(username) {
  const uname = normalizeUsername(username) || "";
  const base = {
    key: "hudsonrock",
    label: `آلودگی Infostealer روی یوزرنیم (@${uname})`,
    scope: "username",
    exposureTypes: [],
    details: [],
  };
  if (!uname || uname.length < 4) {
    return { ...base, status: "skipped", severity: "info", summary: "یوزرنیم مناسب برای بررسی Infostealer وجود ندارد." };
  }
  try {
    const res = await fetchJsonCapped(
      `https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-username?username=${encodeURIComponent(uname)}`,
      { headers: { Accept: "application/json" } },
    );
    if (!res.ok || !res.data || typeof res.data !== "object" || res.data.error) {
      return { ...base, status: "unavailable", severity: "info", summary: "پایگاه HudsonRock موقتاً در دسترس نبود." };
    }
    const stealers = Array.isArray(res.data.stealers) ? res.data.stealers : [];
    const total = Number(res.data.total_results ?? stealers.length);
    if (total <= 0 && !stealers.length) {
      return { ...base, status: "clean", severity: "info", summary: `برای یوزرنیم @${uname} گزارشی در لاگ‌های Infostealer نیست.` };
    }
    const families = [...new Set(stealers.map((s) => sanitizeDisplayLabel(s?.malware_family || "", 24)).filter(Boolean))].slice(0, 4);
    const dates = stealers.map((s) => String(s?.date_infected || "").slice(0, 10)).filter(Boolean).sort();
    const count = Math.max(total, stealers.length);
    return {
      ...base,
      status: "hit",
      severity: "critical",
      summary: `تطابق یوزرنیم @${uname} در ${count} گزارش Infostealer (احتمال سرقت کوکی/نشست مرورگر — ممکن است یوزرنیم مشترک در پلتفرم دیگر باشد).`,
      details: [
        `تعداد گزارش‌ها: ${count}`,
        families.length ? `خانوادهٔ بدافزار: ${families.join("، ")}` : null,
        dates.length ? `بازهٔ زمانی: ${dates[0]} تا ${dates[dates.length - 1]}` : null,
      ].filter(Boolean),
      exposureTypes: ["infostealer"],
    };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "خطا در اتصال به HudsonRock." };
  }
}

// 5. LeakLens Public Breach Registry MCP (username-level, PV only, honest degraded rule)
async function checkLeakLensUsername(username) {
  const uname = normalizeUsername(username) || "";
  const base = {
    key: "leaklens",
    label: `رجیستری نشت عمومی برای @${uname} (LeakLens)`,
    scope: "username",
    exposureTypes: [],
    details: [],
  };
  if (!uname || uname.length < 4) {
    return { ...base, status: "skipped", severity: "info", summary: "یوزرنیم برای LeakLens کافی نبود." };
  }
  try {
    const res = await fetchJsonCapped("https://leaklens.org/api/mcp", {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_username", arguments: { username: uname } },
      }),
    });
    if (!res.ok || !res.data?.result || res.data.result.isError) {
      return { ...base, status: "unavailable", severity: "info", summary: "سرویس LeakLens موقتاً در دسترس نبود." };
    }
    const text = res.data.result?.content?.[0]?.text;
    if (typeof text !== "string" || !text) {
      return { ...base, status: "unavailable", severity: "info", summary: "پاسخ نامعتبر از LeakLens." };
    }
    const inner = JSON.parse(text);
    const exposed = Boolean(inner?.isExposed);
    const degraded = Boolean(inner?.degraded);
    if (!exposed && degraded) {
      return { ...base, status: "unavailable", severity: "info", summary: "منابع بالادستی LeakLens ناقص پاسخ دادند؛ پاک‌بودن قابل‌تضمین نیست." };
    }
    if (!exposed) {
      return { ...base, status: "clean", severity: "info", summary: `یوزرنیم @${uname} در دیتابیس LeakLens دیده نشد.` };
    }
    const records = [];
    for (const r of (Array.isArray(inner?.results) ? inner.results : []).slice(0, 6)) {
      if (typeof r === "string" && r.trim()) {
        records.push(redactSensitiveText(r.trim(), 64));
      } else if (r && typeof r === "object") {
        const name = r.breach || r.name || r.source || r.title || r.database || "";
        const dt = r.date || r.xposed_date || r.year || r.breach_date || "";
        const line = [name, dt].filter(Boolean).map((x) => redactSensitiveText(x, 40)).join(" — ");
        if (line) records.push(line);
      }
    }
    const cnt = Number(inner?.exposedCount || records.length || 1);
    return {
      ...base,
      status: "hit",
      severity: "high",
      summary: `یوزرنیم @${uname} در ${cnt} منبع نشت عمومی ثبت شده است (بر اساس نام کاربری).`,
      details: records,
      exposureTypes: ["breach_username"],
    };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "بررسی LeakLens انجام نشد." };
  }
}

// 6. ProxyNova COMB (username-level, PV only, STRICTLY count-only — zero passwords shown!)
async function checkProxyNovaCombUsername(username) {
  const uname = normalizeUsername(username) || "";
  const base = {
    key: "proxynova",
    label: `دیتابیس ترکیبی COMB برای @${uname}`,
    scope: "username",
    exposureTypes: [],
    details: [],
  };
  if (!uname || uname.length < 5 || !/[a-z]/i.test(uname)) {
    return { ...base, status: "skipped", severity: "info", summary: "یوزرنیم خیلی کوتاه/عددی بود؛ COMB برای جلوگیری از تطابق کاذب رد شد." };
  }
  try {
    const res = await fetchJsonCapped(
      `https://api.proxynova.com/comb?query=${encodeURIComponent(uname)}&start=0&limit=50`,
      { headers: { Accept: "application/json" } },
    );
    if (!res.ok || !res.data || typeof res.data !== "object") {
      return { ...base, status: "unavailable", severity: "info", summary: "پایگاه ProxyNova COMB موقتاً در دسترس نبود." };
    }
    const lines = Array.isArray(res.data.lines) ? res.data.lines : [];
    const targetLower = uname.toLowerCase();
    let matchedCount = 0;
    const maskedDomains = new Set();
    for (const line of lines) {
      if (typeof line !== "string") continue;
      const sep = line.indexOf(":");
      const ident = (sep >= 0 ? line.slice(0, sep) : line).trim().toLowerCase();
      if (ident === targetLower || ident.startsWith(`${targetLower}@`)) {
        matchedCount++;
        if (ident.includes("@")) maskedDomains.add(maskEmail(ident));
      }
    }
    if (matchedCount === 0) {
      return { ...base, status: "clean", severity: "info", summary: `شناسهٔ دقیق @${uname} در نمونهٔ COMB یافت نشد.` };
    }
    return {
      ...base,
      status: "hit",
      severity: "high",
      summary: `نام کاربری @${uname} در ${matchedCount} رکورد نشت رمز/ایمیل (COMB) تطابق دارد (گذرواژه‌ها نمایش داده نمی‌شوند).`,
      details: maskedDomains.size ? [`نمونه دامنه‌های مرتبط (ماسک‌شده): ${[...maskedDomains].slice(0, 3).join(" · ")}`] : [],
      exposureTypes: ["credential_combo"],
    };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "بررسی COMB انجام نشد." };
  }
}

// 7. Keybase Identity Graph Pivot (username-level, PV only)
async function checkKeybaseIdentityGraph(username) {
  const uname = (normalizeUsername(username) || "").toLowerCase();
  const base = {
    key: "keybase",
    label: `پیوند هویت بین‌شبکه‌ای (Keybase) برای @${uname}`,
    scope: "username",
    exposureTypes: [],
    details: [],
  };
  if (!uname || uname.length > 20 || !/^[a-z0-9_]+$/.test(uname)) {
    return { ...base, status: "skipped", severity: "info", summary: "فرمت یوزرنیم در Keybase وجود ندارد." };
  }
  try {
    const res = await fetchJsonCapped(
      `https://keybase.io/_/api/1.0/user/lookup.json?username=${encodeURIComponent(uname)}`,
      { headers: { Accept: "application/json" } },
    );
    if (!res.ok || !res.data || typeof res.data !== "object") {
      return { ...base, status: "unavailable", severity: "info", summary: "سرویس Keybase موقتاً در دسترس نبود." };
    }
    const apiCode = Number(res.data?.status?.code ?? -1);
    if (apiCode === 205) {
      return { ...base, status: "clean", severity: "info", summary: "حساب پیونددهندهٔ Keybase با این یوزرنیم ثبت نشده است." };
    }
    if (apiCode !== 0 || !res.data.them) {
      return { ...base, status: "unavailable", severity: "info", summary: "پاسخ Keybase نامشخص بود." };
    }
    const proofs = (Array.isArray(res.data.them?.proofs_summary?.all) ? res.data.them.proofs_summary.all : [])
      .filter((p) => Number(p?.state) === 1 && p?.proof_type)
      .slice(0, 6);
    if (!proofs.length) {
      return { ...base, status: "clean", severity: "info", summary: "حساب Keybase وجود دارد اما پیوند عمومی تأییدشده‌ای ثبت نشده است." };
    }
    const services = proofs.map((p) => `${sanitizeDisplayLabel(p.proof_type, 20)}: ${sanitizeDisplayLabel(p.nametag || "", 24)}`);
    return {
      ...base,
      status: "hit",
      severity: proofs.length >= 3 ? "medium" : "low",
      summary: `یوزرنیم @${uname} به‌صورت عمومی به ${proofs.length} شبکهٔ دیگر در Keybase متصل است (ریسک همبستگی هویت).`,
      details: services,
      exposureTypes: ["identity_graph"],
    };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "خطا در بررسی Keybase." };
  }
}

// 8. Optional Owner-Configured Deep Breach Adapters (Owner PV ONLY!)
async function checkOptionalLeakOsint(env, numericId) {
  const apiKey = String(env?.LEAKOSINT_API_KEY || "").trim();
  if (!apiKey) return null;
  const base = {
    key: "leakosint",
    label: "دیتابیس‌های نشت تلگرام/شماره (LeakOSINT)",
    scope: "deep_corpus",
    exposureTypes: [],
    details: [],
  };
  try {
    const res = await fetchJsonCapped("https://leakosintapi.com/", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        token: apiKey,
        request: String(numericId),
        limit: 20,
        lang: "en",
        type: "json",
      }),
    });
    if (!res.ok || !res.data || typeof res.data !== "object" || res.data["Error code"]) {
      return { ...base, status: "unavailable", severity: "info", summary: "سرویس LeakOSINT خطا برگرداند یا در دسترس نبود." };
    }
    const list = res.data.List && typeof res.data.List === "object" ? res.data.List : {};
    const dbNames = Object.keys(list).filter((k) => k && !/no results/i.test(k));
    if (!dbNames.length) {
      return { ...base, status: "clean", severity: "info", summary: "این آیدی عددی در دیتابیس‌های ایندکس‌شدهٔ LeakOSINT تطابق نداشت." };
    }
    const details = [];
    const fieldNames = new Set();
    for (const db of dbNames.slice(0, 6)) {
      if (!Object.prototype.hasOwnProperty.call(list, db)) continue;
      const entry = list[db];
      if (!entry || typeof entry !== "object") continue;
      const rows = Array.isArray(entry?.Data) ? entry.Data : [];
      const rowFields = new Set();
      let maskedSample = "";
      for (const row of rows.slice(0, 3)) {
        if (!row || typeof row !== "object") continue;
        for (const [fk, fv] of Object.entries(row)) {
          const fkLow = String(fk).toLowerCase();
          rowFields.add(sanitizeDisplayLabel(fk, 24));
          fieldNames.add(fkLow);
          if (!maskedSample && (fkLow.includes("phone") || fkLow.includes("tel") || fkLow.includes("mobile")) && fv) {
            maskedSample = `تلفن: ${maskPhone(fv)}`;
          } else if (!maskedSample && fkLow.includes("email") && fv) {
            maskedSample = `ایمیل: ${maskEmail(fv)}`;
          }
        }
      }
      details.push(`${sanitizeDisplayLabel(db, 42)} (${rows.length} رکورد${rowFields.size ? ` · فیلدها: ${[...rowFields].slice(0, 4).join("، ")}` : ""}${maskedSample ? ` · ${maskedSample}` : ""})`);
    }
    return {
      ...base,
      status: "hit",
      severity: "critical",
      summary: `هشدار بحرانی: این آیدی عددی در ${dbNames.length} دیتابیس نشت/اسکرپ‌شده شناسایی شد.`,
      details,
      exposureTypes: ["phone_id_dump", ...[...fieldNames].some((f) => f.includes("pass")) ? ["credential_combo"] : []],
    };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "خطا در بررسی LeakOSINT." };
  }
}

async function checkOptionalGenericBreachApi(env, query) {
  const rawUrl = String(env?.BREACH_API_URL || "").trim();
  if (!rawUrl) return null;
  const base = {
    key: "breach_api",
    label: "سرویس نشت اختصاصی (Breach API)",
    scope: "deep_corpus",
    exposureTypes: [],
    details: [],
  };
  try {
    const parsed = new URL(assertPublicUrl(rawUrl));
    if (parsed.protocol !== "https:") {
      return { ...base, status: "unavailable", severity: "info", summary: "آدرس Breach API باید HTTPS عمومی باشد." };
    }
    parsed.searchParams.set("check", String(query));
    const apiKey = String(env?.BREACH_API_KEY || "").trim();
    const rawHeader = String(env?.BREACH_API_KEY_HEADER || "X-API-Key").trim();
    const keyHeader = /^[A-Za-z0-9-]{1,64}$/.test(rawHeader) ? rawHeader : "X-API-Key";
    const headers = { Accept: "application/json", ...(apiKey ? { [keyHeader]: apiKey } : {}) };
    const res = await fetchJsonCapped(parsed.toString(), { headers, redirect: "error" });
    if (!res.ok || !res.data || typeof res.data.found !== "boolean") {
      return { ...base, status: "unavailable", severity: "info", summary: "پاسخ Breach API معتبر نبود یا محدودیت نرخ فعال شد." };
    }
    if (!res.data.found) {
      return { ...base, status: "clean", severity: "info", summary: "در سرویس Breach API تطابقی یافت نشد." };
    }
    const sources = (Array.isArray(res.data.sources) ? res.data.sources : []).slice(0, 6).map((s) => {
      if (typeof s === "string") return redactSensitiveText(s, 48);
      return redactSensitiveText(`${s?.name || ""} ${s?.date || ""}`, 48);
    }).filter(Boolean);
    const fields = (Array.isArray(res.data.fields) ? res.data.fields : []).slice(0, 6).map((f) => sanitizeDisplayLabel(f, 24)).filter(Boolean);
    return {
      ...base,
      status: "hit",
      severity: "critical",
      summary: `تطابق در دیتابیس نشت (${sources.length || 1} منبع).`,
      details: [
        sources.length ? `منابع: ${sources.join(" · ")}` : null,
        fields.length ? `فیلدهای افشاشده: ${fields.join("، ")}` : null,
      ].filter(Boolean),
      exposureTypes: ["phone_id_dump"],
    };
  } catch (err) {
    void scrubLogValue(String(err?.message || ""));
    return { ...base, status: "unavailable", severity: "info", summary: "خطا در دسترسی به Breach API." };
  }
}

// 9. Public t.me/<username> Bio Probe (keyless, capped 128 KB HTML, redirect:error)
async function probePublicTmeBio(username) {
  const uname = normalizeUsername(username) || "";
  if (!uname || uname.length < 4) return null;
  try {
    const resp = await fetch(`https://t.me/${encodeURIComponent(uname)}`, {
      method: "GET",
      redirect: "error",
      headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 (compatible; SylvieSecurityAudit/1.0)" },
      signal: AbortSignal.timeout(4000),
    });
    if (!resp || !resp.ok || !resp.body) {
      try { await resp?.body?.cancel(); } catch {}
      return null;
    }
    const reader = resp.body.getReader();
    const chunks = [];
    let total = 0;
    const CAP = 128 * 1024;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        chunks.push(value);
        if (total >= CAP) {
          try { await reader.cancel(); } catch {}
          break;
        }
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    const merged = new Uint8Array(Math.min(total, CAP));
    let off = 0;
    for (const c of chunks) {
      const slice = off + c.byteLength > CAP ? c.subarray(0, CAP - off) : c;
      merged.set(slice, off);
      off += slice.byteLength;
      if (off >= CAP) break;
    }
    const html = new TextDecoder().decode(merged);
    const descMatch = html.match(/<div[^>]+class="[^"]*tgme_page_description[^"]*"[^>]*>([\s\S]*?)<\/div>/i)
      || html.match(/<meta[^>]+property="og:description"[^>]+content="([^"]*)"/i);
    if (!descMatch) return null;
    const rawBio = decodeHtmlEntitiesMinimal(descMatch[1].replace(/<[^>]*>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    if (!rawBio || /^(?:If you have Telegram|You can view and join|Telegram: Contact)/i.test(rawBio)) {
      return null;
    }
    return { bio: rawBio.slice(0, 500) };
  } catch {
    return null;
  }
}

// 10. GitHub Commit Author-Email Exposure (PV only, keyless + optional SYLVIE_GITHUB_OSINT_TOKEN)
async function checkGitHubCommitEmail(env, username) {
  const uname = (normalizeUsername(username) || "").toLowerCase();
  const base = {
    key: "github_commits",
    label: `نشت ایمیل در کامیت‌های عمومی GitHub (@${uname})`,
    scope: "username",
    exposureTypes: [],
    details: [],
  };
  if (!uname || uname.length > 39 || !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(uname)) {
    return {
      lane: { ...base, status: "skipped", severity: "info", summary: "فرمت نام کاربری گیت‌هاب ندارد (خط تیره/حروف مجاز گیت‌هاب)." },
      discoveredEmail: "",
    };
  }
  try {
    const ghToken = String(env?.SYLVIE_GITHUB_OSINT_TOKEN || env?.GITHUB_TOKEN || "").trim();
    const res = await fetchJsonCapped(
      `https://api.github.com/search/commits?q=${encodeURIComponent("author:" + uname)}&per_page=50&sort=author-date`,
      {
        redirect: "error",
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "sylvie-telegram-security-audit",
          ...(ghToken ? { Authorization: `Bearer ${ghToken}` } : {}),
        },
      },
      5500,
    );
    // GitHub qualifier-only author:<user> returns 422 when zero commits match
    if (res.status === 422) {
      return {
        lane: { ...base, status: "clean", severity: "info", summary: `کامیت عمومی مرتبط با @${uname} در گیت‌هاب یافت نشد.` },
        discoveredEmail: "",
      };
    }
    if (!res.ok || !res.data || typeof res.data !== "object") {
      return {
        lane: { ...base, status: "unavailable", severity: "info", summary: "بررسی کامیت‌های گیت‌هاب موقتاً با محدودیت نرخ مواجه شد." },
        discoveredEmail: "",
      };
    }
    const items = Array.isArray(res.data.items) ? res.data.items : [];
    const total = Number(res.data.total_count ?? items.length);
    if (total <= 0 || !items.length) {
      return {
        lane: { ...base, status: "clean", severity: "info", summary: `کامیت عمومی مرتبط با @${uname} در گیت‌هاب یافت نشد.` },
        discoveredEmail: "",
      };
    }
    const realEmails = [];
    const repos = new Set();
    let noreplyCount = 0;
    for (const it of items) {
      const em = validEmailAddress(it?.commit?.author?.email || "");
      if (!em) continue;
      if (em.endsWith("@users.noreply.github.com") || em.endsWith(".noreply.github.com")) {
        noreplyCount += 1;
        continue;
      }
      if (!realEmails.includes(em)) realEmails.push(em);
      const repo = sanitizeDisplayLabel(it?.repository?.full_name || "", 42);
      if (repo) repos.add(repo);
    }
    if (!realEmails.length) {
      return {
        lane: {
          ...base,
          status: "clean",
          severity: "info",
          summary: noreplyCount > 0
            ? "کامیت‌ها فقط با نشانی امن noreply گیت‌هاب ثبت شده‌اند."
            : "ایمیل قابل‌استخراجی در کامیت‌های عمومی این نام کاربری دیده نشد.",
        },
        discoveredEmail: "",
      };
    }
    const maskedList = realEmails.slice(0, 3).map((e) => maskEmail(e));
    return {
      lane: {
        ...base,
        status: "hit",
        severity: "medium",
        summary: `${realEmails.length} نشانی ایمیل واقعی در هدر کامیت‌های عمومی گیت‌هاب دیده شد (تغییر‌پذیری احتمالی توسط نویسنده).`,
        details: [
          `ایمیل‌ها: ${maskedList.join("، ")}`,
          repos.size ? `مخازن: ${[...repos].slice(0, 3).join("، ")}` : null,
        ].filter(Boolean),
        exposureTypes: ["bio_pii_exposure", "identity_graph"],
      },
      discoveredEmail: realEmails[0],
    };
  } catch {
    return {
      lane: { ...base, status: "unavailable", severity: "info", summary: "خطا در بررسی کامیت‌های گیت‌هاب." },
      discoveredEmail: "",
    };
  }
}

// 11. Wayback Machine t.me/<username> Historical Archive Check (PV only, keyless)
async function checkWaybackTmeArchive(username) {
  const uname = normalizeUsername(username) || "";
  const base = {
    key: "wayback_tme",
    label: `آرشیو تاریخی صفحه عمومی (Wayback · t.me/${uname})`,
    scope: "username",
    exposureTypes: [],
    details: [],
  };
  if (!uname || uname.length < 4) {
    return { ...base, status: "skipped", severity: "info", summary: "یوزرنیم برای بررسی آرشیو کافی نبود." };
  }
  try {
    const res = await fetchJsonCapped(
      `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(`t.me/${uname}`)}&output=json&fl=timestamp,statuscode&limit=5&filter=statuscode:200`,
      { headers: { Accept: "application/json" }, redirect: "error" },
      5000,
    );
    if (!res.ok || !Array.isArray(res.data)) {
      return { ...base, status: "unavailable", severity: "info", summary: "آرشیو وب Wayback موقتاً در دسترس نبود." };
    }
    const rows = res.data.slice(1).filter((r) => Array.isArray(r) && String(r[0] || "").length >= 8);
    if (!rows.length) {
      return { ...base, status: "clean", severity: "info", summary: `نسخهٔ بایگانی‌شده‌ای برای t.me/${uname} در Wayback Machine یافت نشد.` };
    }
    const dates = rows.map((r) => {
      const ts = String(r[0]);
      return `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`;
    }).sort();
    return {
      ...base,
      status: "hit",
      severity: "low",
      summary: `${rows.length} نسخهٔ تاریخی از صفحه عمومی t.me/${uname} در Wayback Machine آرشیو شده است (احتمال ماندگاری بیو/نام قدیمی).`,
      details: [`بازهٔ اسنپ‌شات‌ها: ${dates[0]} تا ${dates[dates.length - 1]}`],
      exposureTypes: ["archive_snapshot"],
    };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "خطا در بررسی آرشیو Wayback." };
  }
}

// 12. XposedOrNot Free Keyless Email Breach Analytics (PV only!)
async function checkXposedOrNotEmail(email) {
  const cleanEm = validEmailAddress(email);
  if (!cleanEm) return null;
  const masked = maskEmail(cleanEm);
  const base = {
    key: "xposedornot",
    label: `پایگاه نشت ایمیل XposedOrNot (${masked})`,
    scope: "email",
    exposureTypes: [],
    details: [],
  };
  try {
    const res = await fetchJsonCapped(
      `https://api.xposedornot.com/v1/breach-analytics?email=${encodeURIComponent(cleanEm)}`,
      { headers: { Accept: "application/json" }, redirect: "error" },
    );
    if (res.status === 404) {
      return { ...base, status: "clean", severity: "info", summary: "در دیتابیس نشت XposedOrNot تطابقی ثبت نشده است." };
    }
    if (!res.ok || !res.data || typeof res.data !== "object") {
      return { ...base, status: "unavailable", severity: "info", summary: "سرویس XposedOrNot موقتاً در دسترس نبود." };
    }
    const details = Array.isArray(res.data?.ExposedBreaches?.breaches_details)
      ? res.data.ExposedBreaches.breaches_details
      : [];
    const siteList = String(res.data?.BreachesSummary?.site || "").trim();
    if (!details.length && !siteList) {
      return { ...base, status: "clean", severity: "info", summary: "در دیتابیس نشت XposedOrNot تطابقی ثبت نشده است." };
    }
    const breachNames = details.length
      ? details.map((b) => sanitizeDisplayLabel(b?.breach || "", 32)).filter(Boolean)
      : siteList.split(";").map((s) => sanitizeDisplayLabel(s, 32)).filter(Boolean);
    const pwStrength = Array.isArray(res.data?.BreachMetrics?.passwords_strength)
      ? res.data.BreachMetrics.passwords_strength[0]
      : null;
    const riskObj = Array.isArray(res.data?.BreachMetrics?.risk)
      ? res.data.BreachMetrics.risk[0]
      : null;
    const weakPw = Number(pwStrength?.PlainText || 0) + Number(pwStrength?.EasyToCrack || 0);
    const riskScore = Number(riskObj?.risk_score ?? 0);
    const sev = weakPw > 0 || riskScore >= 80 || breachNames.length >= 6 ? "critical" : "high";
    const dates = details.map((b) => String(b?.xposed_date || "").slice(0, 10)).filter(Boolean).sort();
    return {
      ...base,
      status: "hit",
      severity: sev,
      summary: `ایمیل ${masked} در ${Math.max(breachNames.length, 1)} نشت عمومی شناسایی شد${weakPw > 0 ? " (همراه با ریسک افشای رمز!)" : ""}.`,
      details: [
        breachNames.length ? `منابع: ${breachNames.slice(0, 5).join("، ")}${breachNames.length > 5 ? ` (+${breachNames.length - 5})` : ""}` : null,
        dates.length ? `بازهٔ نشت: ${dates[0]}${dates.length > 1 ? ` تا ${dates[dates.length - 1]}` : ""}` : null,
        riskObj?.risk_label ? `امتیاز ریسک: ${sanitizeDisplayLabel(riskObj.risk_label, 20)} (${riskScore}/100)` : null,
      ].filter(Boolean),
      exposureTypes: weakPw > 0 ? ["email_breach", "credential_combo"] : ["email_breach"],
    };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "خطا در بررسی XposedOrNot." };
  }
}

// 13. LeakCheck Public API (keyless email) + Optional LEAKCHECK_API_KEY v2 (Owner PV)
async function checkLeakCheckEmailOrQuery(env, query, queryType, callerIsOwner, isPrivate) {
  if (!isPrivate) return null;
  const v2Key = callerIsOwner ? String(env?.LEAKCHECK_API_KEY || "").trim() : "";
  const cleanEm = queryType === "email" ? validEmailAddress(query) : "";
  if (!v2Key && !cleanEm) return null;
  const displayTarget = cleanEm ? maskEmail(cleanEm) : redactSensitiveText(query, 24);
  const base = {
    key: "leakcheck",
    label: `پایگاه نشت LeakCheck (${displayTarget})`,
    scope: cleanEm ? "email" : "deep_corpus",
    exposureTypes: [],
    details: [],
  };
  try {
    const res = v2Key
      ? await fetchJsonCapped(`https://leakcheck.io/api/v2/query/${encodeURIComponent(String(query))}`, {
        headers: { Accept: "application/json", "X-API-Key": v2Key },
        redirect: "error",
      })
      : await fetchJsonCapped(`https://leakcheck.io/api/public?check=${encodeURIComponent(cleanEm)}`, {
        headers: { Accept: "application/json" },
        redirect: "error",
      });
    if (!res.ok || !res.data || typeof res.data !== "object") {
      return { ...base, status: "unavailable", severity: "info", summary: "سرویس LeakCheck موقتاً پاسخگو نبود." };
    }
    if (res.data.success === false && /not found/i.test(String(res.data.error || ""))) {
      return { ...base, status: "clean", severity: "info", summary: "در دیتابیس LeakCheck تطابقی یافت نشد." };
    }
    if (res.data.success !== true) {
      return { ...base, status: "unavailable", severity: "info", summary: "سرویس LeakCheck پاسخ نامعتبر برگرداند." };
    }
    const found = Number(res.data.found || 0);
    if (found <= 0) {
      return { ...base, status: "clean", severity: "info", summary: "در دیتابیس LeakCheck تطابقی یافت نشد." };
    }
    const rawRows = Array.isArray(res.data.result) ? res.data.result : [];
    const rawSources = Array.isArray(res.data.sources) ? res.data.sources : [];
    const sources = [];
    const fields = new Set(
      (Array.isArray(res.data.fields) ? res.data.fields : [])
        .map((f) => sanitizeDisplayLabel(f, 20))
        .filter(Boolean),
    );
    for (const s of rawSources.slice(0, 6)) {
      const lbl = sanitizeDisplayLabel(`${s?.name || ""}${s?.date ? ` (${s.date})` : ""}`, 40);
      if (lbl) sources.push(lbl);
    }
    for (const r of rawRows.slice(0, 6)) {
      const sn = r?.source?.name || r?.source || "";
      const sd = r?.source?.breach_date || r?.date || "";
      const lbl = sanitizeDisplayLabel(`${sn}${sd ? ` (${sd})` : ""}`, 40);
      if (lbl && !sources.includes(lbl)) sources.push(lbl);
      if (Array.isArray(r?.fields)) {
        for (const f of r.fields) {
          const cf = sanitizeDisplayLabel(f, 20);
          if (cf) fields.add(cf);
        }
      }
    }
    const hasPw = [...fields].some((f) => /pass|hash|pwd/i.test(f));
    return {
      ...base,
      status: "hit",
      severity: hasPw ? "critical" : "high",
      summary: `در ${found} نشت ثبت‌شده در LeakCheck شناسایی شد.`,
      details: [
        sources.length ? `منابع: ${sources.slice(0, 4).join("، ")}` : null,
        fields.size ? `فیلدها: ${[...fields].slice(0, 5).join("، ")}` : null,
      ].filter(Boolean),
      exposureTypes: [
        ...(cleanEm ? ["email_breach"] : ["phone_id_dump"]),
        ...(hasPw ? ["credential_combo"] : []),
      ],
    };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "خطا در بررسی LeakCheck." };
  }
}

// 14. Optional Owner-Configured HIBP v3 Email Breach Adapter (Owner PV ONLY!)
async function checkOptionalHibpEmail(env, email) {
  const apiKey = String(env?.HIBP_API_KEY || "").trim();
  const cleanEm = validEmailAddress(email);
  if (!apiKey || !cleanEm) return null;
  const masked = maskEmail(cleanEm);
  const base = {
    key: "hibp",
    label: `Have I Been Pwned (${masked})`,
    scope: "deep_corpus",
    exposureTypes: [],
    details: [],
  };
  try {
    const res = await fetchJsonCapped(
      `https://haveibeenpwned.com/api/v3/breachedaccount/${encodeURIComponent(cleanEm)}?truncateResponse=false`,
      {
        redirect: "error",
        headers: {
          Accept: "application/json",
          "hibp-api-key": apiKey,
          "User-Agent": "sylvie-telegram-security-audit",
        },
      },
    );
    if (res.status === 404) {
      return { ...base, status: "clean", severity: "info", summary: "در Have I Been Pwned تطابقی ثبت نشده است." };
    }
    if (!res.ok || !Array.isArray(res.data)) {
      return { ...base, status: "unavailable", severity: "info", summary: "سرویس HIBP موقتاً در دسترس نبود." };
    }
    if (!res.data.length) {
      return { ...base, status: "clean", severity: "info", summary: "در Have I Been Pwned تطابقی ثبت نشده است." };
    }
    const names = res.data.slice(0, 6).map((b) => sanitizeDisplayLabel(b?.Name || b?.Title || "", 32)).filter(Boolean);
    const hasPw = res.data.some((b) => Array.isArray(b?.DataClasses) && b.DataClasses.some((c) => /password/i.test(String(c))));
    return {
      ...base,
      status: "hit",
      severity: hasPw ? "critical" : "high",
      summary: `ایمیل ${masked} در ${res.data.length} نشت ثبت‌شدهٔ HIBP دیده شد.`,
      details: [names.length ? `منابع: ${names.join("، ")}` : null].filter(Boolean),
      exposureTypes: hasPw ? ["email_breach", "credential_combo"] : ["email_breach"],
    };
  } catch {
    return { ...base, status: "unavailable", severity: "info", summary: "خطا در دسترسی به HIBP." };
  }
}

function checkLocalProfileSignals(profile) {
  if (!profile || typeof profile !== "object") return null;
  const bio = String(profile.bio || "").trim();
  const isScam = Boolean(profile.isScam);
  const isFake = Boolean(profile.isFake);

  const bioLeaks = [];
  if (bio) {
    const emails = bio.match(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
    for (const em of emails.slice(0, 2)) bioLeaks.push(`ایمیل عمومی: ${maskEmail(em)}`);
    const phones = bio.match(/(?<![\d/.-])(?:\+?\d[\d\s-]{8,14}\d)(?![\d/.-])/g) || [];
    for (const ph of phones.slice(0, 2)) {
      const d = ph.replace(/\D/g, "");
      if (d.length >= 10 && d.length <= 15 && !/^20\d{6,}$/.test(d)) {
        bioLeaks.push(`شماره تماس عمومی: ${maskPhone(ph)}`);
      }
    }
    if (/(?:seed\s*phrase|private\s*key|recovery\s*phrase|mnemonic)/i.test(bio)) {
      bioLeaks.push("کلیدواژهٔ حساس رمزنگاری/ریکاوری در Bio");
    }
  }

  if (!isScam && !isFake && !bioLeaks.length) return null;
  const types = [];
  const flags = [];
  if (isScam || isFake) {
    types.push("scam_flag");
    if (isScam) flags.push("پرچم رسمی Scam تلگرام");
    if (isFake) flags.push("پرچم رسمی Fake تلگرام");
  }
  if (bioLeaks.length) types.push("bio_pii_exposure");
  return {
    key: "profile_signals",
    label: "حسابرسی پرچم‌ها و بیوی عمومی تلگرام",
    scope: "numeric_id",
    status: "hit",
    severity: (isScam || isFake) ? "critical" : "medium",
    summary: (isScam || isFake)
      ? `هشدار رسمی از سرور تلگرام${bioLeaks.length ? " + افشای اطلاعات تماس در بیو" : ""}.`
      : "اطلاعات تماس یا دادهٔ حساس در بیوی عمومی پروفایل دیده شد.",
    details: [...flags, ...bioLeaks],
    exposureTypes: types,
  };
}

function dcRegionLabel(dcId) {
  const n = Number(dcId);
  if (n === 1 || n === 3) return `DC ${n} (زیرساخت آمریکا)`;
  if (n === 2 || n === 4) return `DC ${n} (زیرساخت اروپا)`;
  if (n === 5) return "DC 5 (زیرساخت آسیا)";
  return Number.isInteger(n) && n > 0 ? `DC ${n}` : "";
}

// ── Dynamic "What Was Exposed" + Incident Response & Security Hardening ─
function buildExposureMeaningLines(hits, ageInfo, hasUsername, privacyBlocked, deepKeysPresent, isPrivate, usernameOnlyMode = false, emailOnlyMode = false) {
  const types = new Set(hits.flatMap((h) => h.exposureTypes || []));
  const lines = [];

  if (hits.length) {
    if (types.has("phone_id_dump")) {
      lines.push("• <b>نشت مستقیم شناسه/دیتابیس تلگرام:</b> احتمال تطابق آیدی عددی با شماره تلفن، نام قدیمی یا سوابق چت‌های اسکرپ‌شده وجود دارد. چون آیدی عددی ثابت است، تغییر یوزرنیم به‌تنهایی این ارتباط را پاک نمی‌کند.");
    }
    if (types.has("email_breach")) {
      lines.push("• <b>نشت ایمیل در سرویس‌های خارجی:</b> نشانی ایمیل مرتبط در بانک‌های افشاشدهٔ وب دیده شده است؛ در صورت مشترک‌بودن ایمیل بازیابی تلگرام یا تکرار پسورد، خطر تصاحب اکانت وجود دارد.");
    }
    if (types.has("bio_pii_exposure")) {
      lines.push("• <b>افشای اطلاعات تماس در بیو یا کامیت عمومی:</b> ایمیل یا شماره تماس به‌صورت عمومی (در Bio یا هدر کامیت GitHub) ثبت شده و برای هر اسکرپر قابل استخراج است.");
    }
    if (types.has("infostealer")) {
      lines.push("• <b>آلودگی Infostealer (روی یوزرنیم):</b> کوکی‌ها، توکن‌های نشست مرورگر، فایل‌های <code>tdata</code> یا رمزهای ذخیره‌شدهٔ دستگاهِ دارندهٔ این یوزرنیم در لاگ بدافزار سرقت اطلاعات دیده شده است (در صورت اشتراک‌داشتن یوزرنیم با تلگرام، ریسک دسترسی به تلگرام وب بسیار بالاست).");
    }
    if (types.has("credential_combo") || types.has("breach_username")) {
      lines.push("• <b>نشت اعتبارسنجی / COMB:</b> نام کاربری یا ایمیل در فهرست‌های قدیمی لو رفتهٔ پسورد دیده شده؛ مهاجمان از این داده‌ها برای <i>Credential Stuffing</i> روی ایمیل ریکاوری یا سرویس‌های مشابه استفاده می‌کنند.");
    }
    if (types.has("scam_flag") || types.has("spam_blocklist")) {
      lines.push("• <b>پرچم ضداسپم/اسکم (CAS/LOLS یا تلگرام):</b> این آیدی عددی در شبکه‌های ضداسپم یا سیستم امنیتی تلگرام گزارش/مسدود شده است (نشانهٔ احتمالی هک‌شدن قبلی، ربات اسپمر یا سوءاستفاده از اکانت).");
    }
    if (types.has("public_leak_index") || types.has("public_web_mention")) {
      lines.push("• <b>ردپای عمومی در وب/پیست‌ها:</b> این آیدی یا لینک مستقیم آن در صفحات عمومی وب یا مخازن ایندکس شده است و امکان ردیابی متقابل را بالا می‌برد.");
    }
    if (types.has("archive_snapshot")) {
      lines.push("• <b>بایگانی تاریخی صفحه عمومی:</b> نسخه‌های قدیمی صفحهٔ <code>t.me</code> در Wayback Machine ذخیره شده و ممکن است بیو یا نام‌های پیشین همچنان قابل بازیابی باشد.");
    }
    if (types.has("identity_graph")) {
      lines.push("• <b>گراف هویت عمومی (Keybase/GitHub):</b> یوزرنیم شما به‌طور مستقیم به حساب‌های دیگر (مثل GitHub/X/دامنه) متصل است و هر کسی با یک جستجوی ساده می‌تواند این آیدی را به هویت واقعی شما گره بزند.");
    }
  } else {
    const scopeDesc = emailOnlyMode
      ? "XposedOrNot و LeakCheck Public"
      : (usernameOnlyMode
        ? "ایندکس عمومی وب، HudsonRock، LeakLens، COMB، Keybase، GitHub و Wayback"
        : "CAS، LOLS، ایندکس عمومی وب" + (hasUsername && isPrivate ? "، HudsonRock، LeakLens، COMB، Keybase، GitHub، Wayback" : ""));
    lines.push(
      privacyBlocked
        ? "• <b>بررسی خارجی مسدود شد:</b> به‌دلیل فعال‌بودن <code>SYLVIE_PRIVACY_MODE</code>، شناسه‌ای به هیچ سرویس بیرونی ارسال نشد و فقط تحلیل ریسک ساختاری/دوره‌ای انجام گرفت."
        : `• <b>در منابع آزاد عمومی تطابقی یافت نشد:</b> در بررسی‌های آزاد (${scopeDesc}) مورد تأییدشده‌ای ثبت نشده بود.`,
    );
    if (ageInfo?.scraperEraRisk) {
      lines.push("• <b>نکتهٔ مهم تاریخی:</b> چون این آیدی در بازهٔ <b>۲۰۱۳ تا اواخر ۲۰۲۱</b> ساخته شده، در دورهٔ موج‌های بزرگ اسکرپ شماره↔آیدی تلگرام فعال بوده است؛ اگر قبلاً شماره یا فورواردتان باز بوده، ممکن است در آرشیوهای بسته ثبت شده باشد.");
    }
    if (!emailOnlyMode) {
      lines.push("• <b>۴ مسیر اصلی نشت آیدی تلگرام:</b> ۱) اسکرپ شماره↔آیدی (۲۰۱۳–۲۰۲۱) ۲) فوروارد پیام به ربات‌ها یا اسکرپ گروه‌های عمومی ۳) سرقت <code>tdata</code>/کوکی توسط Infostealer ۴) ارسال <code>initData</code> به مینی‌اپ‌های ناشناس.");
    }
    if (!deepKeysPresent && !privacyBlocked) {
      lines.push("• <b>هزینهٔ صفر (منابع آزاد):</b> تمام بررسی‌های هسته‌ای رایگان و بدون کلید انجام شدند؛ اتصال به آرشیوهای تخصصی خارجی فقط در صورت تنظیم کلید دلخواه (<code>LEAKOSINT_API_KEY</code>، <code>LEAKCHECK_API_KEY</code>، <code>HIBP_API_KEY</code> یا <code>BREACH_API_KEY</code>) فعال می‌شود.");
    }
  }
  return lines;
}

function buildSecurityActionLines(hits, ageInfo, hasUsername, emailOnlyMode = false) {
  const types = new Set(hits.flatMap((h) => h.exposureTypes || []));
  const immediate = [];
  const permanent = [];

  if (types.has("infostealer")) {
    immediate.push("1️⃣ <b>اول سیستم را پاکسازی کنید، بعد رمزها را عوض کنید:</b> دستگاه‌های خود (ویندوز/اندروید) را اسکن ضدبدافزار کنید؛ تغییر رمز روی سیستم آلوده بی‌فایده است.");
    immediate.push("2️⃣ <b>بستن تمام نشست‌های ناشناس تلگرام:</b> در <code>Settings → Devices → Terminate All Other Sessions</code> بزنید تا سشن‌های وب/دسکتاپ سرقت‌شده قطع شوند.");
  } else if (hits.length && !emailOnlyMode) {
    immediate.push("1️⃣ <b>بازبینی نشست‌های فعال (Devices):</b> <code>Settings → Devices</code> و بخش <code>Logged In with Telegram</code> را چک کرده و دستگاه‌ها یا مینی‌اپ‌های مشکوک را فوراً قطع کنید.");
  }

  if (types.has("bio_pii_exposure")) {
    immediate.push("🧹 <b>حذف شماره/ایمیل از Bio:</b> اطلاعات تماس شخصی را فوراً از بیوی عمومی پروفایل پاک کنید و در گیت‌هاب از نشانی <code>noreply</code> استفاده کنید تا پیوند دائمی هویت ادامه پیدا نکند.");
  }
  if (types.has("credential_combo") || types.has("breach_username") || types.has("email_breach") || types.has("infostealer")) {
    immediate.push("🔐 <b>تغییر رمز Cloud Password و ایمیل ریکاوری:</b> رمز تایید دومرحله‌ای تلگرام و ایمیل بازیابی را فوراً به یک رمز کاملاً یکتا تغییر دهید (تکرار رمز ممنوع).");
  }
  if (types.has("phone_id_dump")) {
    immediate.push("📵 <b>قطع زنجیرهٔ شماره ↔ آیدی:</b> از آن‌جا که آیدی عددی قابل‌تغییر نیست، از این لحظه شماره را برای همه ببندید تا ارتباط جدیدی بین شمارهٔ فعلی و این آیدی ثبت نشود (در صورت حساسیت بالا، انتقال اکانت به شمارهٔ جدید با حریم خصوصی بسته).");
  }
  if (types.has("spam_flag") || types.has("scam_flag")) {
    immediate.push("🧹 <b>رفع پرچم CAS/LOLS:</b> تمام ربات‌های ناشناس و کلاینت‌های غیررسمی را حذف کنید، پسورد دومرحله‌ای بگذارید و در صورت هک قبلی از طریق پشتیبانی رسمی CAS درخواست بازبینی دهید.");
  }

  if (emailOnlyMode) {
    permanent.push("🔑 <b>جداسازی رمزها با Password Manager:</b> هر سایت باید رمز کاملاً منحصربه‌فرد داشته باشد؛ پس از نشت، همهٔ سرویس‌های دارای رمز مشترک را عوض کنید.");
    permanent.push("🛡 <b>ایمیل اختصاصی برای ریکاوری تلگرام:</b> برای تایید دومرحله‌ای تلگرام (Cloud Password) یک ایمیل مجزا با 2FA سخت‌افزاری/اپ احراز هویت بگذارید که در سایت‌های عمومی ثبت نشده باشد.");
    permanent.push("📧 <b>Alias ایمیل:</b> برای ثبت‌نام در سرویس‌های متفرقه از نشانی مستعار (Email Alias) استفاده کنید تا ایمیل اصلی در نشت‌های آینده افشا نشود.");
    return { immediate, permanent };
  }

  // Always-valuable Telegram numeric-ID hardening playbook
  permanent.push("🔒 <b>شماره تلفن (Phone Number):</b> هر دو گزینهٔ <i>Who can see my phone number</i> را روی <b>Nobody</b> و <i>Who can find me by my number</i> را روی <b>My Contacts</b> بگذارید (جلوگیری از اسکرپ شماره↔آیدی).");
  permanent.push("↩️ <b>پیام‌های فورواردشده (Forwarded Messages):</b> روی <b>Nobody</b> بگذارید تا هیچ‌کس نتواند با فوروارد پیام شما به ربات‌ها آیدی عددی‌تان را استخراج کند.");
  permanent.push("📞 <b>تماس‌ها (Calls → Peer-to-Peer):</b> روی <b>Nobody</b> یا <b>My Contacts</b> بگذارید تا آی‌پی شما در تماس لو نرود.");
  permanent.push("🛡 <b>تایید دومرحله‌ای (Two-Step Verification) + Passkey:</b> رمز ابری قوی + ایمیل ریکاوری اختصاصی فعال کنید و برای سیم‌کارت نزد اپراتور <b>پین جلوگیری از SIM-Swap</b> بگذارید.");
  if (hasUsername || types.has("identity_graph")) {
    permanent.push("🎭 <b>جداسازی یوزرنیم (@username):</b> از یک یوزرنیم یکتا استفاده کنید که در گیت‌هاب، X، اینستاگرام یا Keybase تکرار نشده باشد تا آیدی تلگرام به هویت عمومی وصل نشود.");
  }

  return { immediate, permanent };
}

function statusEmoji(status) {
  if (status === "hit") return "🔴";
  if (status === "clean") return "🟢";
  if (status === "skipped") return "➖";
  return "⚪️";
}

function formatRiskBadge(score, hits) {
  if (score === null) return "⚪️ ارزیابی ناقص (منابع بیرونی غیرقابل‌دسترس)";
  const hasCritical = hits.some((h) => h.severity === "critical");
  if (hasCritical || score < 40) return `🔴 ریسک بحرانی (${score}/100)`;
  if (score < 65) return `🟠 ریسک بالا (${score}/100)`;
  if (score < 85) return `🟡 ریسک متوسط (${score}/100)`;
  return `🟢 وضعیت تمیز / کم‌ریسک (${score}/100)`;
}

function packBlockquoteSection(sec, maxBudget) {
  if (sec.length <= maxBudget) return sec;
  const bqOpen = sec.match(/^(.*?\n)<blockquote(\s+expandable)?>([\s\S]*)<\/blockquote>$/);
  if (!bqOpen) return sec;
  const prefix = `${bqOpen[1]}<blockquote${bqOpen[2] || ""}>`;
  const body = bqOpen[3];
  const tail = "\n… <i>(خلاصه شد)</i></blockquote>";
  const budget = maxBudget - prefix.length - tail.length;
  if (budget <= 40) return "";
  const kept = [];
  let acc = 0;
  for (const line of body.split("\n")) {
    const add = (kept.length ? 1 : 0) + line.length;
    if (acc + add > budget) break;
    kept.push(line);
    acc += add;
  }
  return kept.length ? `${prefix}${kept.join("\n")}${tail}` : "";
}

function renderBalancedExposureHtml(sections, maxChars = 3900) {
  const joined = sections.join("\n\n");
  if (joined.length <= maxChars) return joined;
  // Allocate guaranteed budgets so Summary (0), Source Status (1),
  // Meaning (2), and Immediate/Hardening Actions (3) ALL survive when
  // multiple breaches trigger simultaneously.
  const seps = Math.max(0, sections.length - 1) * 2;
  const sec0 = sections[0] || "";
  if (sections.length === 4) {
    const avail = Math.max(600, maxChars - sec0.length - seps);
    const desired = [sections[1].length, sections[2].length, sections[3].length];
    const minGuaranteed = [Math.min(desired[0], 1150), Math.min(desired[1], 800), Math.min(desired[2], 1250)];
    const budgets = [...minGuaranteed];
    let spare = avail - budgets.reduce((a, b) => a + b, 0);
    if (spare < 0) {
      // Scale proportionally inside tight limit while keeping actions >= 900 chars
      const totalMin = budgets.reduce((a, b) => a + b, 0) || 1;
      for (let i = 0; i < 3; i++) budgets[i] = Math.floor((budgets[i] / totalMin) * avail);
    } else if (spare > 0) {
      for (const idx of [2, 0, 1]) {
        const need = Math.max(0, desired[idx] - budgets[idx]);
        const give = Math.min(need, spare);
        budgets[idx] += give;
        spare -= give;
      }
    }
    const packed = [
      sec0,
      packBlockquoteSection(sections[1], budgets[0]),
      packBlockquoteSection(sections[2], budgets[1]),
      packBlockquoteSection(sections[3], budgets[2]),
    ].filter(Boolean);
    const candidate = packed.join("\n\n");
    if (candidate.length <= maxChars) return candidate;
  }
  return truncateTelegramHtmlSafe(joined, maxChars);
}

export async function analyzeIdExposure({
  env,
  targetId = null,
  username = "",
  targetEmail = "",
  targetName = "",
  profile = null,
  isPrivate = false,
  callerIsOwner = false,
  searchWebFn = null,
  forceRefresh = false,
} = {}) {
  const cleanId = validTelegramId(targetId);
  const cleanUname = normalizeUsername(username) || "";
  const cleanEmail = validEmailAddress(targetEmail);
  if (!cleanId && !cleanUname && cleanEmail && !isPrivate) {
    return {
      ok: false,
      action: "pv_required",
      html: "🔒 برای حفظ حریم خصوصی، بررسی نشت ایمیل فقط در <b>پی‌وی (گفتگوی خصوصی)</b> انجام می‌شود تا نشانی ایمیل و سوابق نشت در گروه عمومی نمایش داده نشود.",
      inlineKeyboard: null,
    };
  }
  const usernameOnlyMode = !cleanId && Boolean(cleanUname) && isPrivate;
  const emailOnlyMode = !cleanId && !cleanUname && Boolean(cleanEmail) && isPrivate;
  if (!cleanId && !usernameOnlyMode && !emailOnlyMode) {
    return {
      ok: false,
      action: "invalid",
      html: "⚠️ یک <b>آیدی عددی معتبر تلگرام</b>، <code>@username</code> (در پی‌وی) یا <b>ایمیل</b> (در پی‌وی) بدهید، یا روی پیام فرد موردنظر ریپلای بزنید و بنویسید <code>/idcheck</code>.",
      inlineKeyboard: null,
    };
  }

  // Cooldown guard (from r4venrudy/rudy-breach-checker MIT) for live non-cached runs
  // Deliberate exception to the owner policy that compatibility
  // privacy mode blocks no feature: /idcheck keeps its zero-outbound
  // guarantee under SYLVIE_PRIVACY_MODE=1, because the identifier
  // being audited must never be sent to the very third parties it
  // is being checked against. Only local structural analysis runs.
  const privacyBlocked = isPrivacyMode(env);
  const strictPrivacy = isStrictPrivacyMode(env);
  const cacheIdentity = cleanId || (cleanUname ? `user:${cleanUname}` : `email:${cleanEmail}`);
  const profileSig = profile ? `${profile.isScam ? 1 : 0}${profile.isFake ? 1 : 0}${profile.bio ? profile.bio.length : 0}` : "0";
  const cacheKey = `${cacheIdentity}|${cleanUname}|${profileSig}|${isPrivate ? "pv" : "grp"}|${callerIsOwner ? "o" : "g"}|${privacyBlocked ? "priv" : "live"}`;
  if (!forceRefresh && !strictPrivacy) {
    const cached = exposureCache.get(cacheKey);
    if (cached && Date.now() - cached.at < EXPOSURE_CACHE_TTL_MS) {
      return cached.result;
    }
  }

  // Per-caller short rate-limit when NOT testing or using cached results (4s cooldown)
  if (!forceRefresh && !strictPrivacy) {
    const now = Date.now();
    const last = lookupCooldown.get(cacheKey) || 0;
    if (now - last < 4000 && exposureCache.has(cacheKey)) {
      return exposureCache.get(cacheKey).result;
    }
    if (lookupCooldown.size > 200) lookupCooldown.clear();
    lookupCooldown.set(cacheKey, now);
  }

  const ageInfo = cleanId ? estimateTelegramAccountAge(cleanId) : { valid: false, status: emailOnlyMode ? "email_only" : "username_only" };
  const isPositiveUser = Boolean(cleanId && !cleanId.startsWith("-"));
  const deepKeysPresent = Boolean(
    String(env?.LEAKOSINT_API_KEY || "").trim()
    || String(env?.BREACH_API_URL || "").trim()
    || String(env?.LEAKCHECK_API_KEY || "").trim()
    || String(env?.HIBP_API_KEY || "").trim(),
  );

  let lanes = [];
  let effectiveProfile = profile;
  let profileSignalLane = checkLocalProfileSignals(effectiveProfile);
  if (profileSignalLane) lanes.push(profileSignalLane);

  if (privacyBlocked) {
    lanes.push({
      key: "privacy_mode",
      label: "استعلام‌های بیرونی (وب / ضداسپم / نشت)",
      scope: cleanId ? "numeric_id" : (emailOnlyMode ? "email" : "username"),
      status: "skipped",
      severity: "info",
      summary: "به‌دلیل فعال‌بودن SYLVIE_PRIVACY_MODE=1 هیچ شناسه‌ای به اینترنت ارسال نشد.",
      details: [],
      exposureTypes: [],
    });
  } else if (emailOnlyMode) {
    const tasks = [
      checkXposedOrNotEmail(cleanEmail),
      checkLeakCheckEmailOrQuery(env, cleanEmail, "email", callerIsOwner, true),
    ];
    if (callerIsOwner) {
      if (String(env?.HIBP_API_KEY || "").trim()) tasks.push(checkOptionalHibpEmail(env, cleanEmail));
      if (String(env?.LEAKOSINT_API_KEY || "").trim()) tasks.push(checkOptionalLeakOsint(env, cleanEmail));
      if (String(env?.BREACH_API_URL || "").trim()) tasks.push(checkOptionalGenericBreachApi(env, cleanEmail));
    }
    const settled = await Promise.allSettled(tasks);
    for (const s of settled) {
      if (s.status === "fulfilled" && s.value) lanes.push(s.value);
    }
  } else {
    const tasks = [];
    if (isPositiveUser) {
      tasks.push(checkCasBlocklist(cleanId));
      tasks.push(checkLolsBlocklist(cleanId));
    }
    tasks.push(checkPublicWebIndex(cleanId || "", cleanUname, searchWebFn, env));

    let tmeBioPromise = null;
    if (cleanUname && !effectiveProfile?.bio) {
      tmeBioPromise = probePublicTmeBio(cleanUname);
    }

    let ghCommitPromise = null;
    // Privacy rule: username-level stealer/COMB/Keybase/GitHub/Wayback checks ONLY run in Private Chat!
    if (isPrivate && cleanUname) {
      tasks.push(checkHudsonRockUsername(cleanUname));
      tasks.push(checkLeakLensUsername(cleanUname));
      tasks.push(checkProxyNovaCombUsername(cleanUname));
      tasks.push(checkKeybaseIdentityGraph(cleanUname));
      ghCommitPromise = checkGitHubCommitEmail(env, cleanUname);
      tasks.push(checkWaybackTmeArchive(cleanUname));
    }

    // Security rule: deep breach API keys ONLY run for Owner in Private Chat!
    if (isPrivate && callerIsOwner) {
      const deepQuery = cleanId || cleanUname;
      if (String(env?.LEAKOSINT_API_KEY || "").trim()) {
        tasks.push(checkOptionalLeakOsint(env, deepQuery));
      }
      if (String(env?.BREACH_API_URL || "").trim()) {
        tasks.push(checkOptionalGenericBreachApi(env, deepQuery));
      }
      if (String(env?.LEAKCHECK_API_KEY || "").trim()) {
        tasks.push(checkLeakCheckEmailOrQuery(env, deepQuery, "deep_corpus", true, true));
      }
    }

    const [settled, tmeBioRes, ghCommitRes] = await Promise.all([
      Promise.allSettled(tasks),
      tmeBioPromise || Promise.resolve(null),
      ghCommitPromise || Promise.resolve(null),
    ]);

    if (tmeBioRes?.bio && !effectiveProfile?.bio) {
      effectiveProfile = { ...(effectiveProfile || {}), bio: tmeBioRes.bio };
      const lateBioLane = checkLocalProfileSignals(effectiveProfile);
      if (lateBioLane) {
        if (profileSignalLane) {
          lanes = lanes.map((l) => (l.key === "profile_signals" ? lateBioLane : l));
        } else {
          lanes.unshift(lateBioLane);
        }
        profileSignalLane = lateBioLane;
      }
    }

    for (const s of settled) {
      if (s.status === "fulfilled" && s.value) lanes.push(s.value);
    }
    if (ghCommitRes?.lane) {
      lanes.push(ghCommitRes.lane);
    }

    // Automatic Phase-2 Breach Pivot (PV only) for any email found in Bio or GitHub Commits
    if (isPrivate) {
      const pivotedEmail = extractFirstEmailFromText(effectiveProfile?.bio || "")
        || validEmailAddress(ghCommitRes?.discoveredEmail || "");
      if (pivotedEmail) {
        const pivotTasks = [
          checkXposedOrNotEmail(pivotedEmail),
          checkLeakCheckEmailOrQuery(env, pivotedEmail, "email", callerIsOwner, true),
        ];
        if (callerIsOwner && String(env?.HIBP_API_KEY || "").trim()) {
          pivotTasks.push(checkOptionalHibpEmail(env, pivotedEmail));
        }
        const pivotSettled = await Promise.allSettled(pivotTasks);
        for (const s of pivotSettled) {
          if (s.status === "fulfilled" && s.value) lanes.push(s.value);
        }
      }
    }
  }

  const assessed = lanes.filter((l) => l.status === "hit" || l.status === "clean");
  const hits = lanes.filter((l) => l.status === "hit");
  const sevWeight = { critical: 45, high: 28, medium: 14, low: 6, info: 0 };
  let score = null;
  if (assessed.length > 0) {
    const penalty = hits.reduce((acc, h) => acc + (sevWeight[h.severity] ?? 10), 0);
    score = Math.max(0, 100 - penalty);
  }

  // Render clean structured Telegram HTML report
  const headerName = targetName
    ? ` (${escapeIdentityHtml(sanitizeDisplayLabel(targetName, 40))})`
    : "";
  const unameTag = cleanUname ? `${cleanId ? " · " : ""}@${escapeIdentityHtml(cleanUname)}` : "";
  const idDisplayLine = cleanId
    ? `🔢 <b>شناسه:</b> <code>${escapeIdentityHtml(cleanId)}</code>${headerName}${unameTag}`
    : emailOnlyMode
      ? `📧 <b>هدف (ممیزی ایمیل):</b> <code>${escapeIdentityHtml(maskEmail(cleanEmail))}</code>\n<i>🔒 نشانی ایمیل برای امنیت چت به‌صورت ماسک‌شده نمایش داده شده است.</i>`
      : `👤 <b>هدف (ممیزی سطح یوزرنیم):</b> @${escapeIdentityHtml(cleanUname)}\n<i>⚠️ تلگرام آیدی عددی اکانت‌های شخصی را از روی @username به ربات نمی‌دهد؛ بررسی روی نام کاربری انجام شد (برای بررسی آیدی عددی، پیام کاربر را فوروارد یا از دکمهٔ انتخاب استفاده کنید).</i>`;
  const dcLabel = effectiveProfile?.dcId ? dcRegionLabel(effectiveProfile.dcId) : "";
  const ageLine = ageInfo.valid && !ageInfo.isGroupOrChannel
    ? `🗓 <b>بازهٔ تخمینی ساخت اکانت:</b> <code>${escapeIdentityHtml(ageInfo.estimatedYm)}</code>${ageInfo.estimatedPersian ? ` (${escapeIdentityHtml(ageInfo.estimatedPersian)})` : ""}${dcLabel ? ` · 🌐 ${escapeIdentityHtml(dcLabel)}` : ""}${ageInfo.scraperEraRisk ? " · ⚠️ <i>بازهٔ اسکرپ ۲۰۱۳–۲۰۲۱</i>" : ""}`
    : (ageInfo.isGroupOrChannel ? `💬 <b>نوع شناسه:</b> گروه / کانال تلگرام${dcLabel ? ` · 🌐 ${escapeIdentityHtml(dcLabel)}` : ""}` : "");

  const statusOrder = { hit: 0, clean: 1, unavailable: 2, skipped: 3 };
  const sortedDisplayLanes = [...lanes].sort((a, b) => (statusOrder[a.status] ?? 4) - (statusOrder[b.status] ?? 4));
  const laneLines = sortedDisplayLanes.map((l) => {
    const sub = l.details?.length
      ? `\n   └ <i>${l.details.slice(0, 3).map((d) => escapeIdentityHtml(d)).join(" · ")}</i>`
      : "";
    return `${statusEmoji(l.status)} <b>${escapeIdentityHtml(l.label)}:</b> ${escapeIdentityHtml(l.summary)}${sub}`;
  });

  const meaningLines = buildExposureMeaningLines(
    hits,
    ageInfo,
    Boolean(cleanUname),
    privacyBlocked,
    deepKeysPresent && isPrivate && callerIsOwner,
    isPrivate,
    usernameOnlyMode,
    emailOnlyMode,
  );
  const actions = buildSecurityActionLines(hits, ageInfo, Boolean(cleanUname), emailOnlyMode);

  const reportHeading = cleanId ? "آیدی عددی" : (emailOnlyMode ? "ایمیل" : "حساب کاربری");
  const sections = [];
  sections.push(
    `🛡 <b>ممیزی نشت و امنیت ${reportHeading}</b>\n` +
    `<blockquote>${idDisplayLine}\n` +
    (ageLine ? `${ageLine}\n` : "") +
    `📊 <b>وضعیت کلی:</b> ${formatRiskBadge(score, hits)}\n` +
    `🔎 <b>پوشش منابع:</b> ${assessed.length} منبع بررسی‌شده · ${hits.length} مورد تطابق</blockquote>`,
  );

  sections.push(
    `📡 <b>نتایج بررسی منابع سطح اینترنت</b>\n` +
    `<blockquote>${laneLines.join("\n")}</blockquote>`,
  );

  sections.push(
    `🧬 <b>تحلیل وضعیت و معنای یافته‌ها</b>\n` +
    `<blockquote expandable>${meaningLines.join("\n")}</blockquote>`,
  );

  const actionContent = [
    ...(actions.immediate.length ? [`<b>🚨 اقدام فوری:</b>\n${actions.immediate.join("\n")}`] : []),
    `<b>🛡 تنظیمات ارتقای امنیت اکانت:</b>\n${actions.permanent.join("\n")}`,
  ].join("\n\n");

  sections.push(
    `🔐 <b>اقدامات لازم و چک‌لیست ضدنشت</b>\n` +
    `<blockquote expandable>${actionContent}</blockquote>`,
  );

  const kbRows = [];
  if (cleanId) {
    const shortCopy = cleanId.length <= 20 ? cleanId : cleanId.slice(0, 20);
    kbRows.push([{ text: `📋 کپی آیدی: ${shortCopy}`, copy_text: { text: cleanId } }]);
    kbRows.push([{ text: "🔄 بررسی مجدد", callback_data: `id_leak_id:${cleanId}` }]);
  } else if (usernameOnlyMode) {
    const recCb = `id_leak_user:${cleanUname}`;
    const recRow = [];
    if (new TextEncoder().encode(recCb).length <= 64) {
      recRow.push({ text: "🔄 بررسی مجدد", callback_data: recCb });
    }
    recRow.push({ text: "👤 انتخاب از تلگرام", callback_data: "id_open_picker" });
    kbRows.push(recRow);
  } else if (emailOnlyMode) {
    kbRows.push([{ text: "👤 بررسی آیدی تلگرام از لیست", callback_data: "id_open_picker" }]);
  }
  const inlineKeyboard = kbRows.length ? { inline_keyboard: kbRows } : null;

  const result = {
    ok: true,
    action: hits.length ? "exposed" : (privacyBlocked ? "privacy_offline" : "clear"),
    targetId: cleanId || null,
    username: cleanUname || null,
    email: cleanEmail ? maskEmail(cleanEmail) : null,
    usernameOnlyMode,
    emailOnlyMode,
    ageInfo,
    score,
    hitsCount: hits.length,
    assessedCount: assessed.length,
    lanes,
    html: renderBalancedExposureHtml(sections, 3900),
    inlineKeyboard,
  };

  if (!strictPrivacy && (assessed.length > 0 || privacyBlocked)) {
    if (exposureCache.size >= MAX_CACHE_ENTRIES) exposureCache.clear();
    exposureCache.set(cacheKey, { at: Date.now(), result });
  }
  return result;
}

export function __resetIdExposureCacheForTests() {
  exposureCache.clear();
  lookupCooldown.clear();
}
