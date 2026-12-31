// Attention System: salience of the terms in an input, novelty against a
// bounded seen-set, urgency lexicon (fa/en), and task prioritisation.
// Bounded Map (LRU by re-insert) keeps RAM fixed.

import { terms } from "../fastpath.js";

const URGENT = new Set([
  "فوری", "الان", "خطا", "مشکل", "امنیت", "حمله", "هک", "بحرانی",
  "error", "urgent", "crash", "bug", "security", "attack", "exploit", "critical", "now",
]);

export function createAttention({ maxSeen = 5000 } = {}) {
  const seen = new Map();

  function remember(t) {
    if (seen.has(t)) seen.delete(t);
    seen.set(t, 1);
    if (seen.size > maxSeen) seen.delete(seen.keys().next().value);
  }

  // Scores every distinct term: base 1, +1 if never seen, +1.5 if urgent,
  // +0.2 per repetition (capped). Does not mutate the seen-set.
  function score(text) {
    const counts = new Map();
    for (const t of terms(text)) counts.set(t, (counts.get(t) || 0) + 1);
    return [...counts.entries()]
      .map(([term, tf]) => {
        const novel = !seen.has(term);
        const urgent = URGENT.has(term);
        const value = 1 + (novel ? 1 : 0) + (urgent ? 1.5 : 0) + Math.min(tf, 3) * 0.2;
        return { term, score: Math.round(value * 100) / 100, novel, urgent };
      })
      .sort((a, b) => b.score - a.score || (a.term < b.term ? -1 : 1));
  }

  // Score then remember the terms (the call that a real turn would make).
  function observe(text) {
    const out = score(text);
    for (const x of out) remember(x.term);
    return out;
  }

  // Priority = mean of the top-3 term scores for each task (urgent tasks float up).
  function prioritize(tasks) {
    return tasks
      .map((task) => {
        const top = score(task.text).slice(0, 3);
        const priority = top.length ? top.reduce((s, x) => s + x.score, 0) / top.length : 0;
        return { id: task.id, priority: Math.round(priority * 100) / 100 };
      })
      .sort((a, b) => b.priority - a.priority);
  }

  return { score, observe, prioritize, seenSize: () => seen.size };
}
