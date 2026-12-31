import assert from "assert";
import { termCounts, cosineCounts, countOf } from "../worker/sylvie/fastpath.js";
import { createKnowledgeStore } from "../worker/sylvie/knowledge.js";

// Cycle 122: dictionaries keyed by user text must not read inherited
// Object.prototype members. Before the fix, a document containing "constructor"
// got a string as its length and every BM25/cosine score went to NaN.
console.log("--- Running prototype-key term-count tests ---");

const cA = termCounts(["constructor", "class", "builds", "objects"]);
assert.strictEqual(Object.values(cA).reduce((a, b) => a + b, 0), 4, "counts must stay numeric");
assert.strictEqual(countOf(cA, "toString"), 0, "inherited toString must read as absent");
assert.strictEqual(countOf(cA, "constructor"), 1, "own constructor count must be read");
const q = termCounts(["constructor"]);
assert.ok(Math.abs(cosineCounts(q, cA) - 0.5) < 1e-9, "cosine must be the numeric value, not NaN/0");
assert.ok(!Number.isNaN(cosineCounts(termCounts(["valueOf"]), cA)), "inherited valueOf must not poison cosine");
console.log("✓ term counts and cosine are numeric for prototype names!");

// End-to-end: recall ranks the relevant document first, even when the other
// document contains prototype-named words.
const store = createKnowledgeStore({});
await store.ingest("proto-test", { text: "class Widget { constructor(name) { this.name = name; } toString() { return this.name; } valueOf() { return 1; } }", source: "code.js", title: "code" });
await store.ingest("proto-test", { text: "Apples and oranges grow in orchards. Orchards need sunlight and careful pruning every spring.", source: "garden.txt", title: "garden" });
const hits = await store.recall("proto-test", "orchards pruning", 2);
assert.ok(hits.length >= 1, "recall must return a hit");
assert.ok(String(hits[0].source || hits[0].title || JSON.stringify(hits[0])).includes("garden"), "the orchard document must rank first: " + JSON.stringify(hits[0]).slice(0, 160));
const scores = hits.map((h) => h.score);
assert.ok(scores.every((x) => x === undefined || Number.isFinite(x)), "scores must be finite: " + JSON.stringify(scores));
console.log("✓ recall ranks the relevant document first with prototype-named words in the corpus!");

console.log("✓ prototype-key term counts verified (Cycle 122)!");
