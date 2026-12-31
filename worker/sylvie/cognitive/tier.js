// Cycle 129: turn tiering for the cognitive layer.
//
// Only turns that matter get the deep (fly-network) pass. Greetings, thanks and
// very short messages stay on the fast path, so reply latency does not grow for
// them. The classifier is a pure function: no I/O, no randomness.
//
// Tiers:
//   "skip" - trivial turn (greeting, thanks, one-word ack); no cognitive work.
//   "fast" - ordinary turn; existing cognitive recall only (unchanged behavior).
//   "deep" - important turn: long, analytical, a decision, or a correction.

const TRIVIAL_EXACT = new Set([
  "سلام", "سلام!", "سلام.", "درود", "خوبی", "خوبی؟", "مرسی", "ممنون", "ممنونم", "مرسی!", "ممنون!",
  "ok", "okay", "ok!", "thanks", "thx", "hi", "hello", "hey", "بله", "نه", "باشه", "اوکی", "چشم",
]);

// Markers that signal analysis, a decision, or a correction request.
const DEEP_MARKERS = [
  "تحلیل", "تصمیم", "مقایسه", "برنامه", "ارزیابی", "بررسی", "چرا", "اشتباه", "درست", "پیشنهاد",
  "analy", "compare", "decide", "decision", "plan", "debug", "why", "review", "evaluate", "trade-off",
];

export const DEEP_MIN_CHARS = 180;
export const TRIVIAL_MAX_CHARS = 12;

function normalize(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

// classifyTurn(text, opts) -> "skip" | "fast" | "deep"
// opts.feedback: true when the user is giving feedback on the previous turn.
// opts.explicitDeep: true when the user asked for deep thinking explicitly.
export function classifyTurn(text, opts = {}) {
  const t = normalize(text);
  if (opts.explicitDeep) return "deep";
  if (!t) return "skip";
  if (t.startsWith("/")) return "skip"; // commands are handled before the AI path
  if (opts.feedback) return "deep";     // corrections are how learning happens
  const lower = t.toLowerCase();
  const words = t.split(" ").length;
  // Very short acknowledgements only: a short request ("یه جوک بگو") is still a request.
  if (TRIVIAL_EXACT.has(lower) || (t.length <= TRIVIAL_MAX_CHARS && words <= 2 && !/[?؟]/.test(t) && !DEEP_MARKERS.some((m) => lower.includes(m)))) {
    return "skip";
  }
  if (t.length >= DEEP_MIN_CHARS) return "deep";
  if (DEEP_MARKERS.some((m) => lower.includes(m))) return "deep";
  return "fast";
}
