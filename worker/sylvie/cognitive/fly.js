// Cycle 129: fly-network fingerprints for deep turns (Worker side).
//
// The connectome runs on the VPS (agent/fly_brain.py). The Worker only:
//   1. enqueues an "encode" job for important turns (tier "deep"),
//   2. stores the returned fingerprint against the turn id in KV,
//   3. on user feedback, enqueues a "learn" job with the stored fingerprint and
//      the current readout state, then stores the new state and keeps the old one
//      as the rollback snapshot.
// SHADOW MODE: the readout's prediction is recorded and compared with feedback
// (see evalUpdate). It never changes the reply. Nothing here is user-visible.
//
// Pure helpers. No I/O here, so the logic is testable without the runtime.

import { cognitionEnabled, COG_ACTIONS } from "./runtime.js";

export const FLY_ACTIONS = COG_ACTIONS.slice();
export const FLY_TURN_TTL_SEC = 14 * 24 * 3600;
const MAX_TEXT = 2000;

export function flyEnabled(env) {
  if (!cognitionEnabled(env)) return false;
  const v = String(env && env.SYLVIE_FLY != null ? env.SYLVIE_FLY : "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}

// Daily budget for fly jobs. Each encode costs several KV puts (queue, pending,
// turn record, counter) and each learn a few more, so the number of fly jobs per
// UTC day is capped. The cap is the only thing keeping the feature from
// exhausting the shared KV put quota again (see CHANGELOG, 2026-12-31).
export const FLY_DEFAULT_DAILY_CAP = 20;
export const FLY_MAX_DAILY_CAP = 500;
export function flyDailyCap(env) {
  const raw = env && env.SYLVIE_FLY_DAILY_CAP != null ? String(env.SYLVIE_FLY_DAILY_CAP).trim() : "";
  if (raw === "") return FLY_DEFAULT_DAILY_CAP;
  const n = Number(raw);
  if (!Number.isFinite(n)) return FLY_DEFAULT_DAILY_CAP;
  return Math.max(0, Math.min(FLY_MAX_DAILY_CAP, Math.floor(n)));
}
export function flyDayKey(nowMs) {
  return `sylvie:fly:day:${new Date(nowMs).toISOString().slice(0, 10)}`;
}
export function flyBudgetAllows(used, cap) {
  return Number.isFinite(used) && used >= 0 && used < cap;
}
export const flyTurnKey = (scope, turnId) => `sylvie:fly:turn:${scope}:${turnId}`;
export const flyStateKey = (scope) => `sylvie:fly:state:${scope}`;
export const flyPrevKey = (scope) => `sylvie:fly:prev:${scope}`;
export const flyEvalKey = (scope) => `sylvie:fly:eval:${scope}`;

export function buildEncodeJob({ text, state = null, scope, turnId, action = "" }) {
  return {
    kind: "fly",
    op: "encode",
    text: String(text || "").slice(0, MAX_TEXT),
    actions: FLY_ACTIONS,
    state: state || null,
    _meta: { kind: "fly", op: "encode", scope: String(scope), turnId: Number(turnId), action: String(action || "") },
  };
}

export function buildLearnJob({ state = null, fingerprint, action, reward, scope, turnId, predicted = null }) {
  return {
    kind: "fly",
    op: "learn",
    state: state || null,
    fingerprint: fingerprint || {},
    action: String(action || ""),
    reward: reward > 0 ? 1 : -1,
    actions: FLY_ACTIONS,
    _meta: { kind: "fly", op: "learn", scope: String(scope), turnId: Number(turnId), action: String(action || ""), predicted: predicted || null, reward: reward > 0 ? 1 : -1 },
  };
}

// Running evaluation over feedback-verified turns. Only positive feedback names
// the right action, so only those turns count toward agreement.
export function evalUpdate(stats, predicted, action, reward) {
  const s = { n: 0, agree: 0, ...(stats && typeof stats === "object" ? stats : {}) };
  if (!(reward > 0) || !predicted || !action) return s;
  s.n += 1;
  if (predicted === action) s.agree += 1;
  s.rate = s.n ? Math.round((s.agree / s.n) * 1000) / 1000 : 0;
  return s;
}
