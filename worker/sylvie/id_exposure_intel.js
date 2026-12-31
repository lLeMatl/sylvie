// Cycle 110 — Evidence-graph intelligence, canonical breach deduplication,
// password-shape analysis, OpenPGP VKS parsing, pivot filtering, and
// short-TTL hashed caching for Sylvie's /idcheck exposure auditor.
//
// Adapts MIT / Apache-2.0 algorithms from:
// - alpkeskin/mosint (MIT): passwordPattern, OpenPGP RFC 9580 tag-13 UID decode,
//   verified vs possible edges, local email trait verification, 24h cache hygiene
// - KatrielMoses/MailAccess (MIT): canonical breach normalization & deduplication,
//   infostealer-floor (>=76) & hash-weakness credential risk scoring
// - kaifcodec/user-scanner (MIT): pivot filtering (_RESERVED), anchor corroboration
// - Ho3einX/osint-telegram (MIT): Noisy-OR corroboration & cross-platform guardrails

import { isPrivacyMode } from "./security.js";

const UTF8_ENCODER = new TextEncoder();
const CACHE_KEY_PREFIX = "sylvie:idexp:v2:";
const BREACH_CATALOG_KV_KEY = "sylvie:idexp:xon_catalog:v1";
const DEFAULT_RESULT_CACHE_TTL_MS = 15 * 60 * 1000;
const CATALOG_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ISOLATE_CACHE = 240;

const isolateResultCache = new Map(); // cacheKey -> { expiresAt, value }
let isolateBreachCatalog = null; // { expiresAt, map }

export function __resetExposureIntelCachesForTests() {
  isolateResultCache.clear();
  isolateBreachCatalog = null;
}

// ── Hashing utilities (Web Crypto API, Worker + Node 22 compatible) ──
export async function sha256Hex(input) {
  const bytes = UTF8_ENCODER.encode(String(input ?? ""));
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha1Hex(input) {
  const bytes = UTF8_ENCODER.encode(String(input ?? ""));
  const buf = await crypto.subtle.digest("SHA-1", bytes);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

// ── Zero-retention password shape descriptor (adapted from mosint/mask.go) ──
// Reads raw leaked password ONLY to summarize length & character classes, then drops it.
export function describePasswordShape(rawPw) {
  const pw = String(rawPw ?? "");
  if (!pw) return { label: "خالی (empty)", weak: true, length: 0 };
  let lower = false;
  let upper = false;
  let digit = false;
  let symbol = false;
  let n = 0;
  for (const ch of pw) {
    n++;
    if (ch >= "a" && ch <= "z") lower = true;
    else if (ch >= "A" && ch <= "Z") upper = true;
    else if (ch >= "0" && ch <= "9") digit = true;
    else symbol = true;
  }
  const classes = [];
  if (lower) classes.push("lower");
  if (upper) classes.push("upper");
  if (digit) classes.push("digit");
  if (symbol) classes.push("symbol");
  const weak = n <= 8 || classes.length <= 1;
  return {
    label: `${n} کاراکتر (${classes.join("+") || "none"})`,
    weak,
    length: n,
  };
}

// ── Local email hygiene & traits (zero network egress, adapted from mosint/verify.go) ──
const FREE_EMAIL_PROVIDERS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "rocketmail.com",
  "outlook.com", "hotmail.com", "live.com", "msn.com",
  "icloud.com", "me.com", "mac.com", "aol.com",
  "proton.me", "protonmail.com", "protonmail.ch", "pm.me",
  "gmx.com", "gmx.de", "gmx.net", "web.de", "mail.com",
  "yandex.com", "yandex.ru", "ya.ru", "mail.ru", "inbox.ru", "bk.ru", "list.ru",
  "zoho.com", "tutanota.com", "tuta.io", "tuta.com", "fastmail.com", "hey.com",
  "qq.com", "163.com", "126.com", "chmail.ir", "iran.ir",
]);

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "guerrillamail.org",
  "sharklasers.com", "grr.la", "10minutemail.com", "10minutemail.net",
  "temp-mail.org", "tempmail.com", "tempmail.plus", "yopmail.com", "yopmail.fr",
  "trashmail.com", "trashmail.net", "getnada.com", "dispostable.com",
  "maildrop.cc", "throwawaymail.com", "fakeinbox.com", "mintemail.com",
  "mohmal.com", "emailondeck.com", "tempail.com", "burnermail.io",
  "mailnesia.com", "mailcatch.com", "inboxkitten.com", "dropmail.me",
  "internxt.com", "tmail.ws", "moakt.com", "crazymailing.com",
]);

const ROLE_LOCAL_PARTS = new Set([
  "admin", "administrator", "info", "support", "contact", "sales",
  "security", "abuse", "postmaster", "hostmaster", "webmaster",
  "noreply", "no-reply", "donotreply", "do-not-reply", "mailer-daemon",
  "hello", "team", "office", "billing", "help", "hr", "jobs",
  "careers", "marketing", "press", "media", "legal", "privacy", "root",
]);

export function classifyEmailTraits(email) {
  const raw = String(email || "").trim().toLowerCase();
  const at = raw.lastIndexOf("@");
  if (at <= 0) return null;
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  const plusIdx = local.indexOf("+");
  const baseLocal = plusIdx > 0 ? local.slice(0, plusIdx) : local;
  const hasPlusAlias = plusIdx > 0;
  const baseEmail = hasPlusAlias ? `${baseLocal}@${domain}` : raw;
  return {
    email: raw,
    local,
    baseLocal,
    baseEmail,
    domain,
    hasPlusAlias,
    isFreeProvider: FREE_EMAIL_PROVIDERS.has(domain),
    isDisposable: DISPOSABLE_EMAIL_DOMAINS.has(domain),
    isRoleAccount: ROLE_LOCAL_PARTS.has(baseLocal),
  };
}

// ── Canonical breach aliases & deduplication (adapted from MailAccess) ──
const BREACH_ALIAS_LIST = [
  { id: "collection1", name: "Collection #1", aliases: ["collection1", "collection 1", "collection#1"] },
  { id: "antipublic", name: "Anti Public Combo List", aliases: ["antipublic", "anti public", "antipubliccombolist"] },
  { id: "exploitin", name: "Exploit.In", aliases: ["exploitin", "exploit.in"] },
  { id: "onlinerspambot", name: "Onliner Spambot", aliases: ["onlinerspambot", "onliner"] },
  { id: "verificationsio", name: "Verifications.io", aliases: ["verificationsio", "verifications.io"] },
  { id: "pdl", name: "Data Enrichment Exposure (PDL)", aliases: ["pdl", "peopledatalabs"] },
  { id: "rivercitymedia", name: "River City Media", aliases: ["rivercitymedia", "rivercitymediaonline.com"] },
  { id: "telegramcombolists", name: "Telegram Combolists", aliases: ["telegramcombolists", "telegram combo", "telegramcombolist"] },
  { id: "synthient", name: "Synthient Credential Stuffing", aliases: ["synthient", "synthientcredentialstuffingthreatdata"] },
  { id: "nazapi", name: "Naz.API Stealer Corpus", aliases: ["nazapi", "naz.api"] },
  { id: "linkedin", name: "LinkedIn", aliases: ["linkedin", "linkedin.com"] },
  { id: "adobe", name: "Adobe", aliases: ["adobe", "adobe.com"] },
  { id: "dropbox", name: "Dropbox", aliases: ["dropbox", "dropbox.com"] },
  { id: "canva", name: "Canva", aliases: ["canva", "canva.com"] },
  { id: "facebook", name: "Facebook", aliases: ["facebook", "facebook.com"] },
  { id: "twitter", name: "Twitter / X", aliases: ["twitter", "twitter.com", "x"] },
  { id: "deezer", name: "Deezer", aliases: ["deezer", "deezer.com"] },
  { id: "trello", name: "Trello", aliases: ["trello", "trello.com"] },
  { id: "wattpad", name: "Wattpad", aliases: ["wattpad", "wattpad.com"] },
  { id: "zynga", name: "Zynga", aliases: ["zynga", "zynga.com"] },
  { id: "myfitnesspal", name: "MyFitnessPal", aliases: ["myfitnesspal", "myfitnesspal.com"] },
  { id: "myspace", name: "MySpace", aliases: ["myspace", "myspace.com"] },
  { id: "dailymotion", name: "Dailymotion", aliases: ["dailymotion", "dailymotion.com"] },
  { id: "tumblr", name: "Tumblr", aliases: ["tumblr", "tumblr.com"] },
  { id: "lastfm", name: "Last.fm", aliases: ["lastfm", "last.fm"] },
  { id: "gravatar", name: "Gravatar", aliases: ["gravatar", "gravatar.com"] },
  { id: "shein", name: "Shein", aliases: ["shein", "shein.com"] },
  { id: "apollo", name: "Apollo.io", aliases: ["apollo", "apollo.io"] },
  { id: "dubsmash", name: "Dubsmash", aliases: ["dubsmash"] },
  { id: "000webhost", name: "000webhost", aliases: ["000webhost"] },
  { id: "patreon", name: "Patreon", aliases: ["patreon", "patreon.com"] },
  { id: "imgur", name: "Imgur", aliases: ["imgur", "imgur.com"] },
  { id: "vk", name: "VK", aliases: ["vk", "vk.com", "vkontakte"] },
  { id: "kickstarter", name: "Kickstarter", aliases: ["kickstarter", "kickstarter.com"] },
  { id: "blankmediagames", name: "Town of Salem / BMG", aliases: ["blankmediagames", "townofsalem"] },
  { id: "comb", name: "COMB (Compilation of Many Breaches)", aliases: ["comb", "proxynovacomb", "compilationofmanybreaches"] },
];

const ALIAS_LOOKUP = new Map();
for (const item of BREACH_ALIAS_LIST) {
  ALIAS_LOOKUP.set(item.id, item);
  for (const a of item.aliases) {
    ALIAS_LOOKUP.set(a.toLowerCase().replace(/[^a-z0-9]/g, ""), item);
  }
}

const NOISE_YEAR_RE = /(?:[\s._-]*\(?((?:19|20)\d{2})\)?)+$/i;
const NOISE_SUFFIX_RE = /(?:[\s._-]*(?:data\s+)?(?:breaches?|breach|leaks?|leak|dumped|dump|incidents?|compromise|exposure|collections?|lists?|logs?|threat(?:\s+data)?|dataset|combolists?))+$/i;

export function stripBreachNoise(rawName) {
  // Cycle 120 (ReDoS triage): NOISE_YEAR_RE is quadratic on long runs of
  // separators (measured: 8 KB 39 ms, 32 KB 580 ms). Breach names are short,
  // so a hard cap changes no real result and bounds the regex cost.
  let cur = String(rawName || "").slice(0, 256).trim();
  for (let i = 0; i < 6; i++) {
    const nextY = cur.replace(NOISE_YEAR_RE, "").replace(/[\s._\-()[\]]+$/g, "");
    if (nextY && nextY !== cur) { cur = nextY; continue; }
    const nextS = cur.replace(NOISE_SUFFIX_RE, "").replace(/[\s._\-()[\]]+$/g, "");
    if (nextS && nextS !== cur) { cur = nextS; continue; }
    break;
  }
  return cur.trim();
}

export function canonicalizeBreachName(rawName) {
  const original = String(rawName || "").trim();
  if (!original) return { canonicalId: "unknown", canonicalName: "Unknown" };
  const stripped = stripBreachNoise(original);
  const keys = [
    original.toLowerCase().replace(/[^a-z0-9]/g, ""),
    stripped.toLowerCase().replace(/[^a-z0-9]/g, ""),
  ].filter(Boolean);
  for (const k of keys) {
    const hit = ALIAS_LOOKUP.get(k);
    if (hit) return { canonicalId: hit.id, canonicalName: hit.name };
  }
  const cid = keys[1] || keys[0] || original.toLowerCase();
  return { canonicalId: cid, canonicalName: stripped || original };
}

const RISK_SEVERITY = {
  plaintext: 4,
  easytocrack: 3,
  weakhash: 3,
  unknown: 2,
  hardtocrack: 1,
  stronghash: 1,
  "": 0,
};

function normalizePassRisk(raw) {
  const s = String(raw || "").trim().toLowerCase().replace(/[^a-z]/g, "");
  if (!s) return "";
  if (s.includes("plain")) return "PlainText";
  if (s.includes("easy") || s.includes("md5") || s.includes("sha1") || s.includes("weak") || s.includes("unsalted")) return "EasyToCrack";
  if (s.includes("hard") || s.includes("bcrypt") || s.includes("argon") || s.includes("scrypt") || s.includes("strong")) return "StrongHash";
  return String(raw || "").trim();
}

export function dedupeBreachEntries(entries, catalogMap = null) {
  const merged = new Map();
  for (const entry of entries || []) {
    if (!entry || !entry.name) continue;
    const { canonicalId, canonicalName } = canonicalizeBreachName(entry.name);
    const cat = catalogMap?.get(canonicalId) || catalogMap?.get(String(entry.name).toLowerCase()) || null;
    const prev = merged.get(canonicalId);
    const dateVal = String(entry.date || cat?.breachedDate || "").slice(0, 10);
    const passRisk = normalizePassRisk(entry.passwordRisk || cat?.passwordRisk || "");
    const records = Math.max(Number(entry.records || 0), Number(cat?.exposedRecords || 0));
    const fields = new Set([
      ...(Array.isArray(entry.dataClasses) ? entry.dataClasses : []),
      ...(Array.isArray(cat?.exposedData) ? cat.exposedData : []),
    ].map((f) => String(f || "").trim()).filter(Boolean));

    if (!prev) {
      merged.set(canonicalId, {
        canonicalId,
        canonicalName,
        date: dateVal,
        sources: entry.source ? [entry.source] : [],
        dataClasses: Array.from(fields),
        passwordRisk: passRisk,
        records,
        domain: entry.domain || cat?.domain || "",
        industry: entry.industry || cat?.industry || "",
        corroborated: false,
      });
    } else {
      if (entry.source && !prev.sources.includes(entry.source)) {
        prev.sources.push(entry.source);
      }
      if (!prev.date || (dateVal && dateVal > prev.date)) {
        prev.date = dateVal || prev.date;
      }
      const prevRank = RISK_SEVERITY[prev.passwordRisk.toLowerCase().replace(/[^a-z]/g, "")] || 0;
      const nextRank = RISK_SEVERITY[passRisk.toLowerCase().replace(/[^a-z]/g, "")] || 0;
      if (nextRank > prevRank) prev.passwordRisk = passRisk;
      prev.records = Math.max(prev.records, records);
      for (const f of fields) {
        if (!prev.dataClasses.includes(f)) prev.dataClasses.push(f);
      }
      prev.corroborated = prev.sources.length >= 2;
    }
  }
  return Array.from(merged.values()).sort((a, b) => {
    if (a.corroborated !== b.corroborated) return a.corroborated ? -1 : 1;
    if ((b.date || "") !== (a.date || "")) return (b.date || "").localeCompare(a.date || "");
    return a.canonicalName.localeCompare(b.canonicalName);
  });
}

// ── Pure JS OpenPGP RFC 9580 tag-13 User ID parser (adapted from mosint/pgp.go) ──
function parsePacketHeader(bytes, offset) {
  if (offset >= bytes.length) return null;
  const b0 = bytes[offset];
  if ((b0 & 0x80) === 0) return null;
  if ((b0 & 0x40) !== 0) {
    const tag = b0 & 0x3f;
    if (offset + 1 >= bytes.length) return null;
    const o = bytes[offset + 1];
    if (o < 192) return { tag, length: o, headerLen: 2 };
    if (o < 224) {
      if (offset + 2 >= bytes.length) return null;
      return { tag, length: ((o - 192) << 8) + bytes[offset + 2] + 192, headerLen: 3 };
    }
    if (o === 255) {
      if (offset + 5 >= bytes.length) return null;
      const len = ((bytes[offset + 2] << 24) >>> 0) + (bytes[offset + 3] << 16) + (bytes[offset + 4] << 8) + bytes[offset + 5];
      return { tag, length: len, headerLen: 6 };
    }
    return null;
  }
  const tag = (b0 >> 2) & 0x0f;
  const ltype = b0 & 3;
  if (ltype === 0 && offset + 1 < bytes.length) return { tag, length: bytes[offset + 1], headerLen: 2 };
  if (ltype === 1 && offset + 2 < bytes.length) return { tag, length: (bytes[offset + 1] << 8) | bytes[offset + 2], headerLen: 3 };
  if (ltype === 2 && offset + 4 < bytes.length) {
    const len = ((bytes[offset + 1] << 24) >>> 0) + (bytes[offset + 2] << 16) + (bytes[offset + 3] << 8) + bytes[offset + 4];
    return { tag, length: len, headerLen: 5 };
  }
  return null;
}

export function parseOpenPgpArmoredKey(armoredText, queryEmail = "") {
  const raw = String(armoredText || "");
  if (!raw.includes("BEGIN PGP PUBLIC KEY BLOCK")) return null;
  const lines = raw.split(/\r?\n/);
  let inBlock = false;
  let inHeaders = false;
  let fingerprint = "";
  const b64Parts = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith("-----BEGIN PGP PUBLIC KEY BLOCK")) {
      inBlock = true;
      inHeaders = true;
      continue;
    }
    if (line.startsWith("-----END")) {
      inBlock = false;
      continue;
    }
    if (!inBlock) continue;
    if (inHeaders) {
      if (line === "") {
        inHeaders = false;
      } else if (line.startsWith("Comment: ") && !fingerprint) {
        const c = line.slice(9).trim();
        if (!c.includes("<")) fingerprint = c.replace(/\s+/g, "");
      }
      continue;
    }
    if (line.startsWith("=")) continue; // CRC24
    b64Parts.push(line);
  }
  if (!b64Parts.length) return null;
  let bytes;
  try {
    const bin = atob(b64Parts.join(""));
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    return null;
  }
  const uids = [];
  const names = [];
  const emails = [];
  const qLower = String(queryEmail || "").trim().toLowerCase();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let offset = 0;
  let guard = 0;
  while (offset < bytes.length && guard < 128) {
    guard++;
    const hdr = parsePacketHeader(bytes, offset);
    if (!hdr || hdr.length <= 0 || offset + hdr.headerLen + hdr.length > bytes.length) break;
    if (hdr.tag === 13) {
      const uidStr = decoder.decode(bytes.subarray(offset + hdr.headerLen, offset + hdr.headerLen + hdr.length)).trim();
      if (uidStr) {
        uids.push(uidStr);
        const m = uidStr.match(/^([^<]*?)\s*<([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>\s*$/);
        if (m) {
          const n = m[1].replace(/["']/g, "").trim();
          const addr = m[2].toLowerCase();
          if (n && !names.includes(n)) names.push(n);
          if (addr && addr !== qLower && !emails.includes(addr)) emails.push(addr);
        } else if (/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(uidStr)) {
          const addr = uidStr.toLowerCase();
          if (addr !== qLower && !emails.includes(addr)) emails.push(addr);
        }
      }
    }
    offset += hdr.headerLen + hdr.length;
  }
  return {
    fingerprint: fingerprint || "unknown",
    uids,
    names,
    secondaryEmails: emails,
  };
}

// ── Pivot URL parser & reserved word guard (adapted from user-scanner/pivots.py) ──
const RESERVED_SEGMENTS = new Set([
  "about", "account", "accounts", "admin", "all", "api", "assets", "auth",
  "best", "blog", "categories", "category", "channel", "channels", "contact",
  "cookies", "dashboard", "developer", "developers", "discover", "docs",
  "download", "downloads", "embed", "en", "event", "events", "explore",
  "faq", "feed", "feeds", "features", "forum", "forums", "group", "groups",
  "help", "home", "i", "images", "img", "inbox", "index", "intent", "jobs",
  "join", "learn", "legal", "login", "logout", "mail", "media", "messages",
  "new", "news", "notifications", "oauth", "orgs", "p", "page", "pages",
  "playlist", "popular", "press", "pricing", "privacy", "products", "profile",
  "public", "register", "results", "rss", "search", "secure", "settings",
  "share", "shop", "signin", "signup", "sitemap", "static", "store",
  "support", "tag", "tags", "terms", "top", "topic", "topics", "tos",
  "trending", "us", "user", "users", "video", "videos", "watch", "web", "www",
]);

const HANDLE_RE = /^[A-Za-z][A-Za-z0-9._-]{1,63}$/;

export function extractPivotPlatformHandle(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || "").trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  if (!parts.length) return null;

  const clean = (s) => decodeURIComponent(String(s || "")).replace(/^@+/, "").trim();
  const isValidHandle = (h) => Boolean(h && HANDLE_RE.test(h) && !RESERVED_SEGMENTS.has(h.toLowerCase()));

  if (host === "github.com" || host === "gitlab.com" || host === "codeberg.org" || host === "keybase.io" || host === "dev.to" || host === "medium.com" || host === "x.com" || host === "twitter.com" || host === "instagram.com" || host === "tiktok.com") {
    const cand = clean(parts[0]);
    if (isValidHandle(cand)) {
      const rawPlat = host.split(".")[0];
      const platform = rawPlat === "dev" ? "devto" : rawPlat === "twitter" ? "x" : rawPlat;
      return { platform, handle: cand, url: `https://${host}/${cand}` };
    }
  }
  if (host === "reddit.com" && parts.length >= 2 && (parts[0] === "user" || parts[0] === "u")) {
    const cand = clean(parts[1]);
    if (isValidHandle(cand)) return { platform: "reddit", handle: cand, url: `https://reddit.com/user/${cand}` };
  }
  if (host === "hub.docker.com" && parts.length >= 2 && parts[0] === "u") {
    const cand = clean(parts[1]);
    if (isValidHandle(cand)) return { platform: "dockerhub", handle: cand, url: `https://hub.docker.com/u/${cand}` };
  }
  if ((host === "npmjs.com" || host === "www.npmjs.com") && parts[0].startsWith("~")) {
    const cand = clean(parts[0].slice(1));
    if (isValidHandle(cand)) return { platform: "npm", handle: cand, url: `https://www.npmjs.com/~${cand}` };
  }
  if (host === "pypi.org" && parts.length >= 2 && parts[0] === "user") {
    const cand = clean(parts[1]);
    if (isValidHandle(cand)) return { platform: "pypi", handle: cand, url: `https://pypi.org/user/${cand}` };
  }
  if (host === "bsky.app" && parts.length >= 2 && parts[0] === "profile") {
    const rawH = clean(parts[1]);
    const cand = rawH.endsWith(".bsky.social") ? rawH.slice(0, -12) : rawH;
    if (isValidHandle(cand)) return { platform: "bluesky", handle: cand, url: `https://bsky.app/profile/${rawH}` };
  }
  if (parts.length === 1 && parts[0].startsWith("@")) {
    const cand = clean(parts[0]);
    if (isValidHandle(cand)) return { platform: host === "lichess.org" ? "lichess" : "fediverse", handle: cand, url: `https://${host}/@${cand}` };
  }
  if (host === "t.me" && parts[0] !== "s" && !parts[0].startsWith("+")) {
    const cand = clean(parts[0]);
    if (isValidHandle(cand)) return { platform: "telegram", handle: cand, url: `https://t.me/${cand}` };
  }
  return null;
}

// ── Noisy-OR evidence combination & cross-platform corroboration ──
export function combineNoisyOr(confidences, ceiling = 0.95) {
  let rem = 1.0;
  for (const c of confidences || []) {
    const clamped = Math.max(0, Math.min(1, Number(c) || 0));
    rem *= 1 - clamped;
  }
  return Math.round(Math.min(ceiling, 1 - rem) * 1000) / 1000;
}

export function corroborateCrossPlatformProfiles(profiles, anchors) {
  const anchorNames = new Set((anchors?.names || []).map((n) => String(n).toLowerCase().trim()).filter((n) => n.length >= 3));
  const anchorLinks = new Set((anchors?.urls || []).map((u) => String(u).toLowerCase().replace(/\/+$/, "")));
  const anchorHandles = new Set((anchors?.handles || []).map((h) => String(h).toLowerCase()));

  return (profiles || []).map((p) => {
    const signals = [];
    if (p.verifiedByOAuthOrProof) signals.push({ label: "اثبات متقابل/OAuth", weight: 0.9 });
    if (p.linkedFromPrimaryBio) signals.push({ label: "لینک مستقیم در بیو/پروفایل", weight: 0.72 });
    const normName = String(p.displayName || "").toLowerCase().trim();
    if (normName && normName.length >= 3 && anchorNames.has(normName)) {
      signals.push({ label: "تطابق نام نمایشی", weight: 0.55 });
    }
    for (const outUrl of p.outboundLinks || []) {
      const nu = String(outUrl).toLowerCase().replace(/\/+$/, "");
      if (anchorLinks.has(nu) || (p.handle && anchorHandles.has(p.handle.toLowerCase()) && nu.includes("t.me/"))) {
        signals.push({ label: "بک‌لینک تاییدکننده", weight: 0.8 });
        break;
      }
    }
    if (signals.length === 0) signals.push({ label: "همنامی سطحی", weight: 0.35 });

    const score = combineNoisyOr(signals.map((s) => s.weight), p.verifiedByOAuthOrProof ? 0.96 : 0.85);
    let tier = "candidate";
    if (p.verifiedByOAuthOrProof || (signals.length >= 2 && score >= 0.85)) {
      tier = "confirmed";
    } else if (signals.some((s) => s.weight >= 0.7) || (signals.length >= 2 && score >= 0.65)) {
      tier = "probable";
    }
    return {
      ...p,
      corroborationScore: score,
      corroborationTier: tier,
      corroborationReasons: signals.map((s) => s.label),
    };
  });
}

// ── Professional risk model (adapted from MailAccess credential_risk.py) ──
export function assessProfessionalExposureRisk({
  hasInfostealer = false,
  stealerCount = 0,
  dedupedBreaches = [],
  combHits = 0,
  combHasWeakShape = false,
  pasteCount = 0,
  surfaceHitCount = 0,
  hasBioEmailOrPhone = false,
  hasCommitEmail = false,
  hasWaybackHistory = false,
  emailTraits = null,
  domainMissingDmarcOrSpf = false,
  hasPwnedPasswordHit = false,
  checks = [],
}) {
  let score = 0;
  const drivers = [];

  if (hasInfostealer) {
    score += 42 + Math.min(18, Math.max(0, stealerCount - 1) * 6);
    drivers.push("ردپا در لاگ Infostealer (خطر سرقت سشن و کوکی)");
  }
  if (combHits > 0) {
    score += combHasWeakShape ? 28 : 22;
    drivers.push(combHasWeakShape ? "مشاهده در COMB با الگوی رمز ضعیف" : "مشاهده در کمبولیست COMB");
  }
  if (hasPwnedPasswordHit) {
    score += 72;
    drivers.push("هش رمز در فهرست رمزهای افشاشده HIBP یافت شد");
  }
  if (dedupedBreaches.length > 0) {
    const countPts = Math.min(20, 8 + dedupedBreaches.length * 3);
    score += countPts;
    const hasPlainOrEasy = dedupedBreaches.some((b) => b.passwordRisk === "PlainText" || b.passwordRisk === "EasyToCrack");
    if (hasPlainOrEasy) {
      score += 12;
      drivers.push("نشت شامل رمز متنی (PlainText) یا هش ضعیف");
    }
    const nowYear = new Date().getUTCFullYear();
    const hasRecent = dedupedBreaches.some((b) => {
      const y = Number.parseInt(String(b.date || "").slice(0, 4), 10);
      return Number.isFinite(y) && nowYear - y <= 3;
    });
    if (hasRecent) {
      score += 10;
      drivers.push("نشت اخیر (۳ سال گذشته)");
    }
  }
  if (pasteCount > 0) {
    score += Math.min(12, 6 + pasteCount * 2);
    drivers.push(`مشاهده در ${pasteCount} سند Paste عمومی`);
  }
  if (hasCommitEmail) {
    score += 14;
    drivers.push("افشای ایمیل کامیت واقعی در تاریخچه GitHub");
  }
  if (hasBioEmailOrPhone) {
    score += 12;
    drivers.push("افشای ایمیل/شماره تماس مستقیم در بیو عمومی");
  }
  if (surfaceHitCount > 0) {
    score += Math.min(18, 6 + surfaceHitCount * 4);
    drivers.push(`ردپا در ${surfaceHitCount} منبع سطح وب / ایندکس`);
  }
  if (hasWaybackHistory) {
    score += 6;
    drivers.push("آرشیو تاریخی در Wayback Machine");
  }
  if (domainMissingDmarcOrSpf) {
    score += 6;
    drivers.push("نقص رکورد DMARC/SPF دامنه ایمیل (ریسک جعل/فیشینگ)");
  }
  if (emailTraits?.isDisposable) {
    score += 4;
    drivers.push("دامنه یک‌بارمصرف (Disposable)");
  }

  // Infostealer floor invariant (MailAccess): infostealer exposure is ALWAYS critical >= 76
  if (hasInfostealer && score < 76) {
    score = 76;
  }
  score = Math.min(100, Math.max(0, Math.round(score)));

  const hitCount = (checks || []).filter((c) => c.status === "hit").length;
  const cleanCount = (checks || []).filter((c) => c.status === "clean").length;
  const unavailCount = (checks || []).filter((c) => c.status === "unavailable").length;

  // Epistemic coverage sufficiency: must have >=1 usable non-profile or >=2 clean lanes
  const credentialEvidenceAvailable = (checks || []).some(
    (c) => (c.status === "hit" || c.status === "clean")
      && (c.category === "breach" || c.category === "stealer" || c.category === "surface"),
  );
  const insufficientEvidence = hitCount === 0 && (cleanCount === 0 || !credentialEvidenceAvailable);

  let verdictTier = "clean";
  let verdictLabel = "پاک در منابع بررسی‌شده";
  if (insufficientEvidence) {
    verdictTier = "incomplete";
    verdictLabel = "پوشش ناکامل (منابع اصلی نشت در دسترس نبودند)";
  } else if (score >= 55 || hasInfostealer || hasPwnedPasswordHit) {
    verdictTier = "critical";
    verdictLabel = "ریسک بحرانی — اقدام فوری لازم است";
  } else if (score >= 25) {
    verdictTier = "high";
    verdictLabel = "ریسک بالا — ردپای حساس پیدا شد";
  } else if (score > 0 || hitCount > 0) {
    verdictTier = "low";
    verdictLabel = "ردپای عمومی / احتیاط";
  }

  return {
    riskScore: score,
    verdictTier,
    verdictLabel,
    drivers,
    insufficientEvidence,
    hitCount,
    cleanCount,
    unavailCount,
  };
}

// ── Short-TTL hashed KV/Isolate caching (privacy-mode aware) ──
export async function getCachedExposureResult(env, namespaceTag, rawKey, ttlMs = DEFAULT_RESULT_CACHE_TTL_MS) {
  if (isPrivacyMode(env)) return null;
  const hash = await sha256Hex(`${namespaceTag}|${rawKey}`);
  const now = Date.now();
  const mem = isolateResultCache.get(hash);
  if (mem && mem.expiresAt > now) {
    return mem.value;
  }
  if (mem) isolateResultCache.delete(hash);

  const kv = env?.SYLVIE_KV;
  if (kv && typeof kv.get === "function") {
    try {
      const raw = await kv.get(`${CACHE_KEY_PREFIX}${hash}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Number(parsed.expiresAt) > now && parsed.value !== undefined) {
          setIsolateEntry(hash, parsed.value, Number(parsed.expiresAt));
          return parsed.value;
        }
      }
    } catch {
      // Ignore KV cache decode failure silently; upstream fetch will proceed cleanly.
    }
  }
  return null;
}

export async function setCachedExposureResult(env, namespaceTag, rawKey, value, ttlMs = DEFAULT_RESULT_CACHE_TTL_MS) {
  if (isPrivacyMode(env)) return;
  const hash = await sha256Hex(`${namespaceTag}|${rawKey}`);
  const expiresAt = Date.now() + Math.max(60_000, ttlMs);
  setIsolateEntry(hash, value, expiresAt);

  const kv = env?.SYLVIE_KV;
  if (kv && typeof kv.put === "function") {
    try {
      const ttlSec = Math.max(60, Math.round((expiresAt - Date.now()) / 1000));
      await kv.put(`${CACHE_KEY_PREFIX}${hash}`, JSON.stringify({ expiresAt, value }), { expirationTtl: ttlSec });
    } catch {
      // Best-effort KV cache write.
    }
  }
}

function setIsolateEntry(hash, value, expiresAt) {
  if (isolateResultCache.size >= MAX_ISOLATE_CACHE) {
    const oldestKey = isolateResultCache.keys().next().value;
    if (oldestKey) isolateResultCache.delete(oldestKey);
  }
  isolateResultCache.set(hash, { expiresAt, value });
}

// ── 24h XposedOrNot public breach catalog loader (enriches breach descriptions & dates) ──
export async function getXonBreachCatalog(env, fetchFn) {
  if (isPrivacyMode(env)) return null;
  const now = Date.now();
  if (isolateBreachCatalog && isolateBreachCatalog.expiresAt > now) {
    return isolateBreachCatalog.map;
  }
  const kv = env?.SYLVIE_KV;
  if (kv && typeof kv.get === "function") {
    try {
      const cached = await kv.get(BREACH_CATALOG_KV_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && Number(parsed.expiresAt) > now && Array.isArray(parsed.items)) {
          const map = catalogItemsToMap(parsed.items);
          isolateBreachCatalog = { expiresAt: Number(parsed.expiresAt), map };
          return map;
        }
      }
    } catch {
      // ignore
    }
  }
  if (typeof fetchFn !== "function") return null;
  try {
    const res = await fetchFn("https://api.xposedornot.com/v1/breaches", {
      headers: { Accept: "application/json" },
      timeoutMs: 4000,
    });
    if (!res.ok || !res.json || !Array.isArray(res.json.exposedBreaches)) return null;
    const compact = res.json.exposedBreaches.slice(0, 1200).map((b) => ({
      id: String(b.breachID || "").trim(),
      date: String(b.breachedDate || "").slice(0, 10),
      domain: String(b.domain || "").trim(),
      industry: String(b.industry || "").trim(),
      risk: String(b.passwordRisk || "").trim(),
      records: Number(b.exposedRecords || 0),
      data: Array.isArray(b.exposedData) ? b.exposedData.slice(0, 12) : [],
    })).filter((b) => b.id);
    const map = catalogItemsToMap(compact);
    const expiresAt = now + CATALOG_CACHE_TTL_MS;
    isolateBreachCatalog = { expiresAt, map };
    if (kv && typeof kv.put === "function") {
      await kv.put(BREACH_CATALOG_KV_KEY, JSON.stringify({ expiresAt, items: compact }), {
        expirationTtl: Math.round(CATALOG_CACHE_TTL_MS / 1000),
      }).catch(() => {});
    }
    return map;
  } catch {
    return null;
  }
}

function catalogItemsToMap(items) {
  const map = new Map();
  for (const b of items || []) {
    const entry = {
      breachedDate: b.date || "",
      domain: b.domain || "",
      industry: b.industry || "",
      passwordRisk: b.risk || "",
      exposedRecords: Number(b.records || 0),
      exposedData: Array.isArray(b.data) ? b.data : [],
    };
    const { canonicalId } = canonicalizeBreachName(b.id);
    map.set(b.id.toLowerCase(), entry);
    map.set(canonicalId, entry);
  }
  return map;
}
