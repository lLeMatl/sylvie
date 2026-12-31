import assert from "assert";
import { readFile } from "node:fs/promises";
import { parseAndAnalyzeUrl } from "../worker/skills.js";

// Cycle 126: detect-object-injection triage outcome. A full
// eslint-plugin-security scan flags 414 computed-member sites; the
// write sites were reviewed one by one. The user-controlled copy
// loops (URL query keys, log fields, header maps) now skip
// "__proto__" keys explicitly, and the plan-shorthand kind lookup
// reads own keys only. Values were strings (never pollutable), so
// this locks the property + the guard lines against regression.

console.log("--- Running object-injection hardening tests (Cycle 126) ---");

const res = parseAndAnalyzeUrl("https://example.com/p?a=1&__proto__=polluted&constructor=x");
assert.strictEqual(res.success, true, "URL analysis must succeed");
assert.strictEqual(res.queryParams.a, "1", "normal query param kept");
assert.ok(!Object.prototype.hasOwnProperty.call(res.queryParams, "__proto__"), "__proto__ query key must be dropped");
assert.strictEqual({}.polluted, undefined, "Object.prototype must stay clean");
assert.strictEqual(Object.prototype.polluted, undefined, "Object.prototype must stay clean (direct)");

const src = async (rel) => readFile(new URL(`../${rel}`, import.meta.url), "utf8");
assert.ok((await src("worker/index.js")).includes('if (k === "__proto__") continue;'), "logEvent copy must skip __proto__ keys");
assert.ok((await src("worker/index.js")).includes("hasOwnProperty.call(fieldByKind, kind)"), "plan-shorthand lookup must read own keys only");
assert.ok((await src("worker/sylvie/id_exposure.js")).includes('if (k === "__proto__") continue;'), "auth-header cleaner must skip __proto__ keys");
assert.ok((await src("worker/sylvie/netguard.js")).includes('if (k === "__proto__") continue;'), "sensitive-header cleaner must skip __proto__ keys");
assert.ok((await src("worker/skills.js")).includes('if (key === "__proto__") return;'), "URL param copy must skip __proto__ keys");

console.log("✓ object-injection copy loops hardened; prototype stays clean (Cycle 126)!");
