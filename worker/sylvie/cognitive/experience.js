// Experience Engine: records feedback outcomes, retrieves similar past tasks,
// extracts term patterns per action and flags weak actions.
// Similarity reuses the audited fastpath term/cosine helpers (no new deps).

import { terms, termCounts, cosineCounts } from "../fastpath.js";
import { redactSecrets } from "../knowledge.js";

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

export function createExperienceStore({ maxEntries = 300 } = {}) {
  let seq = 0;
  let entries = [];

  function record({ text, action, reward, note = "" }) {
    const clean = redactSecrets(String(text || "")).slice(0, 400);
    if (!clean.trim()) throw new Error("experience text is empty");
    if (typeof action !== "string" || !action) throw new Error("experience action is required");
    const entry = {
      id: ++seq,
      ts: Date.now(),
      text: clean,
      tc: termCounts(terms(clean)),
      action,
      reward: clamp(Number(reward) || 0, -1, 1),
      note: redactSecrets(String(note || "")).slice(0, 200),
    };
    entries.push(entry);
    if (entries.length > maxEntries) entries.splice(0, entries.length - maxEntries);
    return entry.id;
  }

  // Removes every entry matching a predicate; returns how many were removed.
  function removeWhere(pred) {
    const before = entries.length;
    entries = entries.filter((e) => !pred(e));
    return before - entries.length;
  }

  function remove(id) {
    const before = entries.length;
    entries = entries.filter((e) => e.id !== id);
    return entries.length !== before;
  }

  function retrieve(text, k = 3) {
    const qc = termCounts(terms(text));
    return entries
      .map((e) => ({ e, sim: cosineCounts(qc, e.tc) }))
      .filter((x) => x.sim > 0)
      .sort((a, b) => b.sim - a.sim || b.e.id - a.e.id)
      .slice(0, k)
      .map(({ e, sim }) => ({ id: e.id, action: e.action, reward: e.reward, text: e.text, sim: Math.round(sim * 1000) / 1000 }));
  }

  // Similarity-weighted mean reward per action (shrunk toward 0 when evidence is thin).
  function priorFor(text, actions) {
    const qc = termCounts(terms(text));
    const num = new Array(actions.length).fill(0);
    const den = new Array(actions.length).fill(0);
    for (const e of entries) {
      const a = actions.indexOf(e.action);
      if (a < 0) continue;
      const sim = cosineCounts(qc, e.tc);
      if (sim <= 0) continue;
      num[a] += sim * e.reward;
      den[a] += sim;
    }
    return num.map((x, i) => x / (den[i] + 1));
  }

  // Terms that separate successful from failed outcomes for one action.
  function patterns(action, k = 5) {
    const score = new Map();
    for (const e of entries) {
      if (e.action !== action || e.reward === 0) continue;
      const sign = e.reward > 0 ? 1 : -1;
      for (const t of Object.keys(e.tc)) score.set(t, (score.get(t) || 0) + sign);
    }
    return [...score.entries()]
      .filter(([, s]) => s !== 0)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, k)
      .map(([term, s]) => ({ term, score: s }));
  }

  // Actions whose recent success rate is below threshold (self-evaluation).
  function weakness({ window = 20, minSamples = 3, threshold = 0.5 } = {}) {
    const recent = entries.slice(-window);
    const byAction = new Map();
    for (const e of recent) {
      if (e.reward === 0) continue;
      const g = byAction.get(e.action) || { n: 0, ok: 0 };
      g.n++;
      if (e.reward > 0) g.ok++;
      byAction.set(e.action, g);
    }
    return [...byAction.entries()]
      .filter(([, g]) => g.n >= minSamples && g.ok / g.n < threshold)
      .map(([action, g]) => ({ action, rate: Math.round((g.ok / g.n) * 1000) / 1000, n: g.n }));
  }

  function recent(n) {
    return entries.slice(-n);
  }

  function size() {
    return entries.length;
  }

  function toJSON() {
    return { seq, entries: entries.map(({ tc, ...rest }) => rest) };
  }

  function fromJSON(obj) {
    if (!obj || !Array.isArray(obj.entries)) throw new Error("invalid experience payload");
    seq = Math.max(0, Number(obj.seq) || 0);
    entries = obj.entries
      .filter((e) => e && typeof e.text === "string" && typeof e.action === "string")
      .slice(-maxEntries)
      .map((e) => ({
        id: Number(e.id) || ++seq,
        ts: Number(e.ts) || 0,
        text: e.text,
        tc: termCounts(terms(e.text)),
        action: e.action,
        reward: clamp(Number(e.reward) || 0, -1, 1),
        note: String(e.note || ""),
      }));
    seq = Math.max(seq, ...entries.map((e) => e.id));
  }

  return { record, remove, removeWhere, retrieve, priorFor, patterns, weakness, recent, size, toJSON, fromJSON };
}
