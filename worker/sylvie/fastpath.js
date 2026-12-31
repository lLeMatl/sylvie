// Sylvie fastpath — Cloudflare Worker port.
//
// Faithful JavaScript port of the Python reference implementation
// (sylvie/fastpath.py: py_normalize / py_terms / py_cosine) and the
// Rust sylvie-fast crate, which mirror each other exactly:
// Persian/Arabic normalization, term extraction and cosine similarity.
// Keep semantics identical across implementations; in particular,
// length-mismatched cosine vectors score 0.0, never a truncated-prefix
// score.

const TRANS = new Map([
  ["\u064A", "\u06CC"], // ي -> ی
  ["\u0643", "\u06A9"], // ك -> ک
  ["\u0629", "\u0647"], // ة -> ه
  ["\u200C", " "], // ZWNJ -> space
  ["\u0640", ""], // tatweel -> dropped
]);
for (let i = 0; i < 10; i++) {
  TRANS.set(String.fromCharCode(0x06F0 + i), String(i)); // ۰-۹ -> 0-9
}

const STOP = new Set(
  ("the a an of to and or in is are for on with what how does do it this that be " +
    "از به در را که و یا این آن است هست با برای چه چی کجا چطور می").split(" ")
);

const CAMEL = /([a-z0-9])([A-Z])/g;
const MARKS = /[_\u064B-\u0652]/g;
// Python re \w+ is Unicode-aware; approximate with letters/marks/numbers/connectors.
const WORD = /[\p{L}\p{M}\p{N}\p{Pc}]+/gu;

export function normalize(text) {
  let t = String(text ?? "").replace(CAMEL, "$1 $2");
  t = [...t].map((ch) => TRANS.get(ch) ?? ch).join("");
  return t.replace(MARKS, " ").toLowerCase();
}

export function terms(text) {
  const found = normalize(text).match(WORD) || [];
  return found.filter((t) => [...t].length > 1 && !STOP.has(t));
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? dot / denom : 0;
}

// Cycle 122: term-count maps are dictionaries keyed by user text. A plain {}
// inherits Object.prototype, so the word "constructor" (or toString, valueOf,
// hasOwnProperty) read the inherited function, turned the count into a string,
// and corrupted the chunk length and every BM25/cosine score. Build maps with
// no prototype, and read them only through own properties.
const hasOwnKey = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
export function countOf(map, term) {
  return map && hasOwnKey(map, term) ? map[term] : 0;
}
export function termCounts(list) {
  const counts = Object.create(null);
  for (const t of list) counts[t] = (hasOwnKey(counts, t) ? counts[t] : 0) + 1;
  return counts;
}

// Cosine similarity directly over term-count maps. Mathematically
// identical to aligning both maps on a shared vocabulary and calling
// cosine() on the aligned vectors.
export function cosineCounts(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const k in a) {
    na += a[k] * a[k];
    if (hasOwnKey(b, k)) dot += a[k] * b[k];
  }
  for (const k in b) nb += b[k] * b[k];
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? dot / denom : 0;
}
