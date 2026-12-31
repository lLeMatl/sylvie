import assert from "assert";
import { ALL_SKILLS } from "../worker/nano-skills.js";
import { GUARD_SKILLS, GUARD_SLUGS } from "../worker/guard-skills.js";

// Cycle 122: a user writing "$constructor" or "$__proto__" must not match an
// inherited Object.prototype member as a skill. Before the fix the lookup was
// truthy and the prompt got "### Skill: constructor" + "function Object() {...}".
console.log("--- Running skill catalog prototype-key tests ---");

for (const k of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
  assert.strictEqual(GUARD_SKILLS[k], undefined, `GUARD_SKILLS[${k}] must be absent`);
  assert.strictEqual(ALL_SKILLS[k], undefined, `ALL_SKILLS[${k}] must be absent`);
}
assert.ok(GUARD_SLUGS.length > 0, "guard catalog must still have real skills");
for (const slug of GUARD_SLUGS) assert.strictEqual(typeof GUARD_SKILLS[slug], "string", `${slug} must stay a string`);
assert.ok(Object.keys(ALL_SKILLS).length > 0, "bundled catalog must still have real skills");
for (const name of Object.keys(ALL_SKILLS)) assert.strictEqual(typeof ALL_SKILLS[name], "string", `${name} must stay a string`);

console.log("✅ skill catalog prototype-key tests passed");
