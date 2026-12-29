/**
 * Self-heal & self-learning engine — Cycle 78.
 *
 * A MAPE-K autonomic loop (Monitor · Analyze · Plan · Execute over
 * Knowledge) sized for a Cloudflare Worker + KV:
 *
 *  - Monitor:   every WARN/ERROR log event and every diag code is
 *               fingerprinted (Sentry-style grouping: normalize the
 *               message, hash it) into a persistent ledger.
 *  - Analyze:   when a signature repeats (threshold), Sylvie probes
 *               herself — provider circuits, KV health, quarantine
 *               counters, recent diag codes — and classifies the
 *               failure family.
 *  - Plan:      a small catalog of SAFE, reversible remediations is
 *               scored by a tabular bandit (epsilon-greedy over
 *               per-action tried/worked counters learned from
 *               outcomes). Timeout multipliers are learned per
 *               provider (gradient-style: grow on timeout failures,
 *               bounded [0.7, 2.0]).
 *  - Execute:   the chosen action runs unattended (kill-switch:
 *               SYLVIE_SELF_HEAL=off), is rate-limited, and is
 *               recorded as a lesson. 15 minutes later the outcome
 *               is judged: signature stopped growing => worked.
 *  - Escalate:  signatures that survive 2 remediations are drafted
 *               automatically into the owner's proposal queue with
 *               the full diagnosis — code changes are never applied
 *               blind: runtime self-repair is autonomous, bundle
 *               changes stay one-tap reviewable.
 *
 * Storage: the ledger lives in KV gzipped (native CompressionStream)
 * when that is smaller than plain JSON, error samples are truncated
 * and signature texts are stored once (dictionary-style), so the
 * whole knowledge base stays a few KB.
 */
import { getCircuitStatus, resetAllCircuits } from "./router.js";
import { getDiagSnapshot, clearDiagErrors, readQuarantineCount } from "./memory.js";
import { isStrictPrivacyMode } from "./security.js";

const LEDGER_KEY = "sylvie:selfheal:ledger:v1";
const MAX_SIGS = 140;
const MAX_LESSONS = 40;
const DIAGNOSE_MIN_COUNT = 3;
const DIAGNOSE_SIG_GAP_MS = 10 * 60000;
const GLOBAL_ACTION_GAP_MS = 5 * 60000;
const OUTCOME_WINDOW_MS = 15 * 60000;
const FLUSH_MIN_GAP_MS = 30000;

let envRef = null;
let strictPrivacyActive = false;
let hooks = {};
let memLedger = null;
let dirty = false;
let dirtyCount = 0;
let lastFlushAt = 0;
let lastPackedBytes = 0;
let lastPlainBytes = 0;

export function bindSelfHeal78(env, hooksIn = {}) {
  strictPrivacyActive = isStrictPrivacyMode(env);
  if (strictPrivacyActive) {
    // Drop the old ledger and escalation hook before any strict request.
    // A background flush from compatibility mode must not survive the
    // transition into quarantine. Keep the strict flag after reset so
    // later log events cannot re-enable learning with a null envRef.
    resetSelfHealForTest78();
    strictPrivacyActive = true;
    envRef = env;
    return;
  }
  if (env) envRef = env;
  if (hooksIn && Object.keys(hooksIn).length) hooks = { ...hooks, ...hooksIn };
}

export function selfHealEnabled78(env) {
  if (strictPrivacyActive || isStrictPrivacyMode(env || envRef)) return false;
  const src = env || envRef || {};
  return String(src.SYLVIE_SELF_HEAL || "").trim().toLowerCase() !== "off";
}

function fnv1a36(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

export function classifyFamily78(text) {
  const t = String(text || "").toLowerCase();
  if (/kv_corrupt|corrupt/.test(t)) return "kv_corrupt";
  if (/proxy|mtproxy/.test(t)) return "proxy_error";
  if (/screenshot|chromium|browser produced|dump-dom|headless/.test(t)) return "browser_error";
  if (/timeout|timed out|deadline|abort/.test(t)) return "provider_timeout";
  if (/429|rate.?limit|too many/.test(t)) return "provider_ratelimit";
  if (/\b5\d\d\b|bad gateway|service unavailable|internal server/.test(t)) return "provider_5xx";
  if (/parse|unexpected token|syntaxerror|invalid json/.test(t)) return "parse_error";
  if (/agent|websocket|ws_send/.test(t)) return "agent_error";
  if (/tts|piper|speech synth/.test(t)) return "tts_error";
  if (/whisper|stt|transcri/.test(t)) return "stt_error";
  if (/vision|image/.test(t)) return "vision_error";
  if (/telegram|sendmessage|editmessage|getfile/.test(t)) return "telegram_error";
  return "unknown";
}

export function fingerprintError78(raw) {
  const text = String(raw || "unknown").slice(0, 600);
  const family = classifyFamily78(text);
  const normalized = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " url ")
    .replace(/[0-9a-f]{8,}/gi, " # ")
    .replace(/\d+(\.\d+)?/g, "#")
    .replace(/"[^"]*"|'[^']*'/g, " q ")
    .replace(/[\s_]+/g, " ")
    .trim()
    .slice(0, 160);
  return { id: `${family}:${fnv1a36(family + "|" + normalized)}`, family, sample: normalized };
}

function emptyLedger() {
  return { v: 1, sigs: {}, actions: {}, learned: {}, lessons: [], lastActionAt: 0, totalActions: 0 };
}

function bytesToB64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function packValue78(str) {
  const plainBytes = new TextEncoder().encode(str).length;
  try {
    if (typeof CompressionStream !== "undefined" && plainBytes > 256) {
      const cs = new CompressionStream("gzip");
      const buf = await new Response(new Blob([str]).stream().pipeThrough(cs)).arrayBuffer();
      const packed = bytesToB64(new Uint8Array(buf));
      if (packed.length + 4 < plainBytes) return { stored: `gz1:${packed}`, plainBytes, packedBytes: packed.length + 4 };
    }
  } catch {}
  return { stored: `j1:${str}`, plainBytes, packedBytes: plainBytes + 3 };
}

export async function unpackValue78(stored) {
  const s = String(stored || "");
  if (s.startsWith("gz1:")) {
    try {
      const ds = new DecompressionStream("gzip");
      const buf = await new Response(new Blob([b64ToBytes(s.slice(4))]).stream().pipeThrough(ds)).arrayBuffer();
      return new TextDecoder().decode(buf);
    } catch { return ""; }
  }
  return s.startsWith("j1:") ? s.slice(3) : s;
}

export async function loadLedger78(env) {
  if (strictPrivacyActive || isStrictPrivacyMode(env || envRef)) {
    memLedger = emptyLedger();
    dirty = false;
    return memLedger;
  }
  if (memLedger) return memLedger;
  const kv = env?.SYLVIE_KV || envRef?.SYLVIE_KV;
  if (!kv) { memLedger = emptyLedger(); return memLedger; }
  try {
    const raw = await kv.get(LEDGER_KEY);
    if (raw) {
      const text = await unpackValue78(raw);
      const parsed = JSON.parse(text);
      if (parsed && parsed.v === 1 && parsed.sigs) { memLedger = { ...emptyLedger(), ...parsed }; return memLedger; }
    }
  } catch {}
  memLedger = emptyLedger();
  return memLedger;
}

function evaluateOutcomes78(ledger, now) {
  // Cycle 78: learned timeout multipliers decay back toward 1 when
  // the provider has been healthy (no timeout signature in the last
  // hour) — the learner converges instead of ratcheting forever.
  for (const [pid, entry] of Object.entries(ledger.learned || {})) {
    const recentTimeout = Object.values(ledger.sigs || {}).some(
      (sg) => sg.providerId === pid && String(sg.family).startsWith("provider_") && now - sg.last < 3600000
    );
    if (recentTimeout) continue;
    const decayed = +(1 + ((entry.mult || 1) - 1) * 0.98).toFixed(3);
    if (Math.abs(decayed - 1) < 0.01) delete ledger.learned[pid];
    else ledger.learned[pid] = { mult: decayed, at: entry.at || now };
  }
  for (const sig of Object.values(ledger.sigs || {})) {
    const p = sig.pending;
    if (!p || now - p.at < OUTCOME_WINDOW_MS) continue;
    const worked = sig.count === p.countAt;
    const act = ledger.actions[p.action] || (ledger.actions[p.action] = { tried: 0, worked: 0 });
    if (worked) act.worked += 1;
    sig.eff = worked ? "fixed" : "persisted";
    delete sig.pending;
  }
}

export async function flushLedger78(force = false) {
  if (strictPrivacyActive || isStrictPrivacyMode(envRef)) {
    memLedger = emptyLedger();
    dirty = false;
    dirtyCount = 0;
    return false;
  }
  const kv = envRef?.SYLVIE_KV;
  if (!kv || !memLedger || !dirty) return false;
  const now = Date.now();
  if (!force && now - lastFlushAt < FLUSH_MIN_GAP_MS && dirtyCount < 10) return false;
  try {
    evaluateOutcomes78(memLedger, now);
    const json = JSON.stringify(memLedger);
    const packed = await packValue78(json);
    await kv.put(LEDGER_KEY, packed.stored);
    lastFlushAt = now;
    lastPackedBytes = packed.packedBytes;
    lastPlainBytes = packed.plainBytes;
    dirty = false;
    dirtyCount = 0;
    return true;
  } catch { return false; }
}

function maybeScheduleFlush78() {
  if (strictPrivacyActive || !envRef?.SYLVIE_KV) return;
  const now = Date.now();
  if (dirty && (now - lastFlushAt >= FLUSH_MIN_GAP_MS || dirtyCount >= 10)) {
    void flushLedger78().catch(() => {});
  }
}

export function noteFailure78(raw, meta = {}) {
  if (strictPrivacyActive || isStrictPrivacyMode(envRef)) return null;
  try {
    if (!memLedger) memLedger = emptyLedger();
    const fp = fingerprintError78(raw);
    const now = Date.now();
    let sig = memLedger.sigs[fp.id];
    if (!sig) {
      sig = { n: fp.id, family: fp.family, count: 0, first: now, last: now, sample: fp.sample.slice(0, 80), actions: [], lastDiagAt: 0, lastActionAt: 0, providerId: meta.providerId || null };
      memLedger.sigs[fp.id] = sig;
      const ids = Object.keys(memLedger.sigs);
      if (ids.length > MAX_SIGS) {
        ids.map((id) => memLedger.sigs[id]).sort((a, b) => a.last - b.last).slice(0, ids.length - MAX_SIGS)
          .forEach((old) => delete memLedger.sigs[old.n]);
      }
    }
    sig.count += 1;
    sig.last = now;
    if (meta.providerId && !sig.providerId) sig.providerId = meta.providerId;
    dirty = true;
    dirtyCount += 1;
    maybeScheduleFlush78();
    if (sig.count >= DIAGNOSE_MIN_COUNT && now - (sig.lastDiagAt || 0) >= DIAGNOSE_SIG_GAP_MS && selfHealEnabled78()) {
      sig.lastDiagAt = now;
      const env = envRef;
      if (env) void diagnoseAndHeal78(env, sig.n).catch(() => {});
    }
    return fp.id;
  } catch { return null; }
}

async function collectProbes78(env) {
  const probes = { ts: Date.now() };
  try { probes.circuitsOpen = Object.entries(getCircuitStatus()).filter(([, v]) => v.open).map(([k]) => k); } catch { probes.circuitsOpen = []; }
  try { probes.kv = Boolean(env?.SYLVIE_KV); } catch { probes.kv = false; }
  try { probes.quarantined = await readQuarantineCount(env).catch(() => null); } catch { probes.quarantined = null; }
  try { probes.recentDiag = getDiagSnapshot(env).recentErrors.slice(0, 5).map((e) => e.code); } catch { probes.recentDiag = []; }
  return probes;
}

function applicableActions78(sig) {
  const fam = sig.family;
  const list = [];
  if (["provider_timeout", "provider_5xx", "provider_ratelimit"].includes(fam)) {
    if (sig.providerId) list.push("learn_timeout");
    list.push("reset_circuits");
  } else if (fam === "kv_corrupt") {
    list.push("quarantine_hygiene", "clear_diag");
  } else if (fam === "parse_error" || fam === "proxy_error") {
    list.push("purge_proxy_cache", "clear_diag");
  } else if (fam === "agent_error") {
    list.push("clear_diag", "reset_circuits");
  } else if (fam === "browser_error") {
    // Worker-side remediation is limited (the fix lives in the
    // agent's launch env); clear poisoned diag state and let the
    // escalation path draft the code-level fix for the owner.
    list.push("clear_diag");
  } else {
    list.push("clear_diag", "reset_circuits");
  }
  return list;
}

function pickAction78(ledger, sig, candidates) {
  const untried = candidates.filter((a) => !sig.actions.includes(a));
  const pool = untried.length ? untried : candidates;
  if (Math.random() < 0.2 && pool.length > 1) return pool[Math.floor(Math.random() * pool.length)];
  let best = pool[0], bestScore = -1;
  for (const name of pool) {
    const st = ledger.actions[name] || { tried: 0, worked: 0 };
    const score = (st.worked + 1) / (st.tried + 2);
    if (score > bestScore) { bestScore = score; best = name; }
  }
  return best;
}

async function applyAction78(env, action, sig, ledger) {
  if (strictPrivacyActive || isStrictPrivacyMode(env || envRef)) return { ok: false, detail: "strict privacy mode" };
  if (action === "reset_circuits") {
    const before = Object.values(getCircuitStatus()).filter((v) => v.open).length;
    resetAllCircuits();
    return { ok: true, detail: `circuits reset (was ${before} open)` };
  }
  if (action === "learn_timeout") {
    const pid = sig.providerId;
    if (!pid) return { ok: false, detail: "no providerId on signature" };
    const cur = ledger.learned[pid]?.mult || 1;
    const mult = Math.min(2, Math.max(0.7, +(cur * 1.25).toFixed(3)));
    ledger.learned[pid] = { mult, at: Date.now() };
    return { ok: true, detail: `${pid} timeout multiplier ${cur} -> ${mult}` };
  }
  if (action === "purge_proxy_cache") {
    const kv = env?.SYLVIE_KV;
    if (!kv?.delete) return { ok: false, detail: "no KV" };
    await kv.delete("sylvie:mtproxy:cache:v4").catch(() => {});
    return { ok: true, detail: "mtproxy cache v4 purged" };
  }
  if (action === "quarantine_hygiene") {
    const kv = env?.SYLVIE_KV;
    if (!kv?.list || !kv?.delete) return { ok: false, detail: "KV list unavailable" };
    const listed = await kv.list({ prefix: "sylvie:quarantine:", limit: 200 }).catch(() => null);
    const keys = listed?.keys?.map((k) => k.name) || [];
    if (keys.length <= 100) return { ok: true, detail: `quarantine ${keys.length} keys (within cap)` };
    const drop = keys.slice(0, keys.length - 100);
    for (const name of drop) await kv.delete(name).catch(() => {});
    return { ok: true, detail: `quarantine pruned ${drop.length} oldest fingerprints` };
  }
  if (action === "clear_diag") {
    try {
      const codes = getDiagSnapshot(env).recentErrors.map((e) => e.code).filter((c) => String(c).includes(sig.family) || sig.sample.split(" ").some((w) => w.length > 3 && String(c).includes(w)));
      clearDiagErrors(codes);
      return { ok: true, detail: `cleared ${codes.length} diag entries` };
    } catch (e) { return { ok: false, detail: String(e?.message || e).slice(0, 80) }; }
  }
  return { ok: false, detail: "unknown action" };
}

export async function diagnoseAndHeal78(env, sigId, opts = {}) {
  if (strictPrivacyActive || isStrictPrivacyMode(env || envRef)) return { skipped: "strict-privacy" };
  if (!selfHealEnabled78(env)) return { skipped: "off" };
  const kv = env?.SYLVIE_KV;
  if (!kv) return { skipped: "no-kv" };
  bindSelfHeal78(env);
  const ledger = await loadLedger78(env);
  evaluateOutcomes78(ledger, Date.now());
  const sig = ledger.sigs[sigId];
  if (!sig) return { skipped: "no-sig" };
  const now = Date.now();
  if (!opts.force) {
    if (now - (ledger.lastActionAt || 0) < GLOBAL_ACTION_GAP_MS) return { skipped: "global-gap" };
    if (now - (sig.lastActionAt || 0) < 24 * 3600 * 1000 && sig.lastActionAt) return { skipped: "sig-daily-cap" };
  }
  const probes = await collectProbes78(env);
  const candidates = applicableActions78(sig);
  const action = pickAction78(ledger, sig, candidates);
  const result = await applyAction78(env, action, sig, ledger).catch((e) => ({ ok: false, detail: String(e?.message || e).slice(0, 120) }));
  const actStat = ledger.actions[action] || (ledger.actions[action] = { tried: 0, worked: 0 });
  actStat.tried += 1;
  if (!sig.actions.includes(action)) sig.actions.push(action);
  sig.tries = (sig.tries || 0) + 1;
  sig.lastActionAt = now;
  sig.lastDiagAt = now;
  sig.pending = { action, at: now, countAt: sig.count };
  ledger.lastActionAt = now;
  ledger.totalActions += 1;
  ledger.lessons.push({ ts: now, sig: sigId, family: sig.family, action, ok: result.ok, detail: String(result.detail || "").slice(0, 120) });
  while (ledger.lessons.length > MAX_LESSONS) ledger.lessons.shift();
  dirty = true;
  // Escalation: signature survived >=2 distinct remediations and is still growing.
  let escalated = false;
  if (sig.count >= 8 && (sig.actions.length >= 2 || (sig.tries || 0) >= 2) && now - (sig.escalatedAt || 0) >= 24 * 3600 * 1000) {
    sig.escalatedAt = now;
    escalated = true;
    try {
      if (!strictPrivacyActive) hooks.onEscalate?.({
        __env: env,
        sigId, family: sig.family, count: sig.count, sample: sig.sample,
        actions: [...sig.actions],
        probes,
        text: `🧠 خودتشخیصی سیلوی: الگوی خطای «${sig.family}» پس از ${sig.actions.length} اقدام خودترمیمی (${sig.actions.join("، ")}) هنوز ${sig.count} بار تکرار شده است. نمونه: ${sig.sample} · مدارهای باز: ${probes.circuitsOpen?.join("، ") || "هیچ"} · قرنطینه KV: ${probes.quarantined ?? "؟"}. نیازمند بررسی کد است — جزئیات با /selfheal.`,
      });
    } catch {}
  }
  await flushLedger78(true).catch(() => {});
  return { ok: result.ok, action, detail: result.detail, sigId, family: sig.family, escalated, probes };
}

export function learnedTimeoutMult78(providerId) {
  if (strictPrivacyActive || isStrictPrivacyMode(envRef)) return 1;
  const m = memLedger?.learned?.[providerId]?.mult;
  return typeof m === "number" && m >= 0.7 && m <= 2 ? m : 1;
}

export function getSelfHealSnapshot78(env = null) {
  if (strictPrivacyActive || isStrictPrivacyMode(env || envRef)) return {
    enabled: false, sigCount: 0, top: [], learned: {}, actions: {}, lessons: [],
    totalActions: 0, lastActionAt: 0, packedBytes: 0, plainBytes: 0,
  };
  const ledger = memLedger || emptyLedger();
  const sigs = Object.values(ledger.sigs).sort((a, b) => b.count - a.count).slice(0, 8)
    .map((s) => ({ id: s.n, family: s.family, count: s.count, actions: [...(s.actions || [])], eff: s.eff || null, pending: Boolean(s.pending), providerId: s.providerId || null }));
  return {
    enabled: selfHealEnabled78(),
    sigCount: Object.keys(ledger.sigs).length,
    top: sigs,
    learned: ledger.learned || {},
    actions: ledger.actions || {},
    lessons: (ledger.lessons || []).slice(-5).reverse(),
    totalActions: ledger.totalActions || 0,
    lastActionAt: ledger.lastActionAt || 0,
    packedBytes: lastPackedBytes,
    plainBytes: lastPlainBytes,
  };
}

export function resetSelfHealForTest78() {
  memLedger = null;
  dirty = false;
  dirtyCount = 0;
  lastFlushAt = 0;
  lastPackedBytes = 0;
  lastPlainBytes = 0;
  envRef = null;
  hooks = {};
  strictPrivacyActive = false;
}
