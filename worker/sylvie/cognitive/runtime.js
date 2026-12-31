// Runtime adapter: connects the cognitive controller to the live Worker turn.
//
// Opt-in: nothing happens unless env.SYLVIE_COGNITION is "1" or "true".
// Every public function is failure-safe (returns null / false on any error),
// so the cognitive layer can never break a chat turn. It only ADDS context
// (recalled past experiences, framed as untrusted data) and records feedback.
// It never replaces the LLM or any existing skill.

import { createCognitiveController, saveCognition, loadCognition, COG_PREFIX } from "./controller.js";
import { hasInjectionMarkers, redactSecrets } from "../knowledge.js";

// The routing categories the readout chooses between. They are advisory labels
// for experience matching and are not used to change the reply path.
export const COG_ACTIONS = ["general", "research", "code", "security"];

const MAX_SCOPES = 32; // bounded per-isolate cache (RAM guard)
const cache = new Map(); // scope -> { controller, last: {text, action} | null, loaded: Promise }

export function cognitionEnabled(env) {
  const v = String(env && env.SYLVIE_COGNITION != null ? env.SYLVIE_COGNITION : "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}

function kvOf(env) {
  return env && env.SYLVIE_KV && typeof env.SYLVIE_KV.get === "function" ? env.SYLVIE_KV : null;
}

function entryFor(env, scope) {
  let e = cache.get(scope);
  if (e) {
    cache.delete(scope);
    cache.set(scope, e); // refresh LRU order
    return e;
  }
  const controller = createCognitiveController({ actions: COG_ACTIONS });
  const kv = kvOf(env);
  e = {
    controller,
    last: null,
    loaded: kv ? loadCognition(kv, scope, controller).catch(() => false) : Promise.resolve(false),
  };
  cache.set(scope, e);
  if (cache.size > MAX_SCOPES) cache.delete(cache.keys().next().value);
  return e;
}

async function persist(env, scope, entry) {
  const kv = kvOf(env);
  if (!kv) return false;
  try {
    await saveCognition(kv, scope, entry.controller);
    return true;
  } catch {
    return false;
  }
}

// Called before the LLM turn. Returns { recalled, action, confidence, uncertain }
// or null. Also remembers the suggestion so a later /cogfeedback can score it.
export async function observeTurn(env, scope, text) {
  if (!cognitionEnabled(env) || !text) return null;
  try {
    const entry = entryFor(env, scope);
    await entry.loaded;
    const t = entry.controller.handleTurn(String(text).slice(0, 2000));
    entry.seq = (entry.seq || 0) + 1;
    entry.last = { id: entry.seq, text: String(text).slice(0, 2000), action: t.action };
    return { turnId: entry.seq, recalled: t.recalled, action: t.action, confidence: t.confidence, uncertain: t.uncertain };
  } catch {
    return null;
  }
}

// Text block for the system prompt. Only past experiences are injected, and the
// caller must frame them as untrusted data.
export function formatRecalled(turn) {
  if (!turn || !turn.recalled || !turn.recalled.length) return "";
  return turn.recalled
    .filter((r) => !hasInjectionMarkers(r.text))
    .map((r) => {
      if (r.action === KNOWLEDGE_ACTION) return `- [دانش یادگرفته‌شده] ${r.text}`;
      return `- [${r.reward > 0 ? "موفق" : "ناموفق"}، ${r.action}] ${r.text}`;
    })
    .join("\n");
}

// Applies user feedback (+1 good / -1 bad) to the last suggestion of this scope.
export async function recordFeedback(env, scope, reward, turnId = null) {
  if (!cognitionEnabled(env)) return { ok: false, reason: "disabled" };
  try {
    const entry = entryFor(env, scope);
    await entry.loaded;
    if (!entry.last) return { ok: false, reason: "no-turn" };
    if (turnId != null && Number(turnId) !== entry.last.id) return { ok: false, reason: "stale" };
    if (hasInjectionMarkers(entry.last.text)) {
      entry.last = null;
      return { ok: false, reason: "quarantined" };
    }
    const r = reward > 0 ? 1 : -1;
    const turnId129 = entry.last.id;
    const res = entry.controller.feedback({ text: entry.last.text, action: entry.last.action, reward: r });
    entry.last = null;
    await persist(env, scope, entry);
    // Cycle 129: turnId lets the caller link feedback to the fly fingerprint of that turn.
    return { ok: true, applied: res.applied, rolledBack: res.rolledBack, replayAccuracy: res.after, turnId: turnId129 };
  } catch {
    return { ok: false, reason: "error" };
  }
}

export async function cogStats(env, scope) {
  if (!cognitionEnabled(env)) return null;
  try {
    const entry = entryFor(env, scope);
    await entry.loaded;
    const ev = entry.controller.selfEvaluate();
    return { replayAccuracy: ev.replayAccuracy, experiences: ev.experiences, weaknesses: ev.weaknesses, health: entry.controller.health() };
  } catch {
    return null;
  }
}

// User-requested rollback of the last applied automatic update (/cogrollback).
// Snapshots are kept in isolate memory only, so after a cold start there is
// nothing to roll back and the caller is told so.
export async function rollbackCognition(env, scope) {
  if (!cognitionEnabled(env)) return { ok: false, reason: "disabled" };
  try {
    const entry = entryFor(env, scope);
    await entry.loaded;
    const r = entry.controller.rollback();
    if (!r.rolledBack) return { ok: false, reason: "no-snapshot" };
    entry.last = null;
    await persist(env, scope, entry);
    return { ok: true, action: r.action, reward: r.reward };
  } catch {
    return { ok: false, reason: "error" };
  }
}

// Knowledge the user taught (/learn, pages, documents, replies) is stored as
// reward-0 notes under this action, so it never counts as success or failure.
export const KNOWLEDGE_ACTION = "knowledge";
const MAX_KNOWLEDGE_SNIPPETS = 3;
const SNIPPET_CHARS = 300;

// Records up to 3 evenly spaced snippets of newly learned text. Snippets with
// injection markers are skipped; secrets are redacted by the experience store.
export async function recordKnowledge(env, scope, text, source = "text") {
  if (!cognitionEnabled(env) || !text) return { recorded: 0 };
  try {
    const entry = entryFor(env, scope);
    await entry.loaded;
    // Secrets are redacted before anything is persisted (same policy as /learn).
    const clean = redactSecrets(String(text)).replace(/\s+/g, " ").trim();
    if (!clean) return { recorded: 0 };
    const n = Math.min(MAX_KNOWLEDGE_SNIPPETS, Math.max(1, Math.ceil(clean.length / SNIPPET_CHARS)));
    let recorded = 0;
    for (let i = 0; i < n; i++) {
      const start = n === 1 ? 0 : Math.floor(((clean.length - SNIPPET_CHARS) * i) / (n - 1));
      const snippet = clean.slice(Math.max(0, start), Math.max(0, start) + SNIPPET_CHARS);
      if (!snippet || hasInjectionMarkers(snippet)) continue;
      entry.controller.experience.record({ text: snippet, action: KNOWLEDGE_ACTION, reward: 0, note: String(source).slice(0, 40) });
      recorded++;
    }
    if (recorded) await persist(env, scope, entry);
    return { recorded };
  } catch {
    return { recorded: 0 };
  }
}

// /forgetknowledge: removes learned-knowledge notes only; experiences stay.
export async function forgetCognitionKnowledge(env, scope) {
  if (!cognitionEnabled(env)) return { removed: 0 };
  try {
    const entry = entryFor(env, scope);
    await entry.loaded;
    const removed = entry.controller.experience.removeWhere((e) => e.action === KNOWLEDGE_ACTION);
    if (removed) await persist(env, scope, entry);
    return { removed };
  } catch {
    return { removed: 0 };
  }
}

// Drops every in-isolate cognitive controller. Called by the user-data wipe
// paths so a wiped controller can never be written back to storage.
export function clearCognitionCache() {
  cache.clear();
}

// /forget for one scope: drops its in-isolate controller AND its stored state.
export async function forgetCognition(env, scope) {
  cache.delete(scope);
  const kv = kvOf(env);
  if (!kv) return false;
  try {
    await kv.delete(COG_PREFIX + scope);
    return true;
  } catch {
    return false;
  }
}

// Test hook.
export function resetCognitionRuntimeForTests() {
  cache.clear();
}
