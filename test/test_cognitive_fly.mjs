// Cycle 129: Worker-side fly helpers (shadow mode). Pure-function tests, no network.
import assert from "node:assert/strict";
import {
  flyEnabled, buildEncodeJob, buildLearnJob, evalUpdate, flyTurnKey, flyStateKey, FLY_ACTIONS,
  flyDailyCap, flyDayKey, flyBudgetAllows, FLY_DEFAULT_DAILY_CAP, FLY_MAX_DAILY_CAP,
} from "../worker/sylvie/cognitive/fly.js";

// flag gating: needs BOTH cognition and the fly flag
assert.equal(flyEnabled({}), false);
assert.equal(flyEnabled({ SYLVIE_COGNITION: "1" }), false);
assert.equal(flyEnabled({ SYLVIE_COGNITION: "0", SYLVIE_FLY: "1" }), false);
assert.equal(flyEnabled({ SYLVIE_COGNITION: "1", SYLVIE_FLY: "1" }), true);
assert.equal(flyEnabled({ SYLVIE_COGNITION: "1", SYLVIE_FLY: "on" }), true);
assert.equal(flyEnabled({ SYLVIE_COGNITION: "1", SYLVIE_FLY: "0" }), false);

// keys are per scope and per turn
assert.equal(flyTurnKey("acct", 7), "sylvie:fly:turn:acct:7");
assert.notEqual(flyStateKey("a"), flyStateKey("b"));

// the encode job carries the four cognitive actions and the bookkeeping meta
const enc = buildEncodeJob({ text: "x".repeat(5000), scope: "acct", turnId: 3, action: "code", state: null });
assert.equal(enc.kind, "fly");
assert.equal(enc.op, "encode");
assert.equal(enc.text.length, 2000);                     // text is capped before it leaves the Worker
assert.deepEqual(enc.actions, ["general", "research", "code", "security"]);
assert.deepEqual(enc._meta, { kind: "fly", op: "encode", scope: "acct", turnId: 3, action: "code" });
assert.deepEqual(FLY_ACTIONS, enc.actions);

// the learn job carries the fingerprint, the reward as +1/-1, and the predicted label
const learn = buildLearnJob({ fingerprint: { 5: 0.6 }, action: "code", reward: 9, scope: "acct", turnId: 3, predicted: "general" });
assert.equal(learn.op, "learn");
assert.equal(learn.reward, 1);                           // clamped to the sign
assert.equal(learn._meta.predicted, "general");
assert.equal(buildLearnJob({ fingerprint: {}, action: "code", reward: -2, scope: "a", turnId: 1 }).reward, -1);

// evaluation counts only positive feedback (only then is the right action known)
let s = evalUpdate(null, "code", "code", 1);
assert.deepEqual([s.n, s.agree, s.rate], [1, 1, 1]);
s = evalUpdate(s, "general", "code", 1);
assert.deepEqual([s.n, s.agree, s.rate], [2, 1, 0.5]);
s = evalUpdate(s, "code", "code", -1);                   // negative feedback: not counted
assert.deepEqual([s.n, s.agree], [2, 1]);
s = evalUpdate(s, null, "code", 1);                      // no prediction: not counted
assert.deepEqual([s.n, s.agree], [2, 1]);
assert.equal(evalUpdate(undefined, "a", "a", 0).n, 0);

// daily budget: default 20, owner override, clamped, garbage -> default
assert.equal(FLY_DEFAULT_DAILY_CAP, 20);
assert.equal(flyDailyCap({}), 20);
assert.equal(flyDailyCap({ SYLVIE_FLY_DAILY_CAP: "" }), 20);
assert.equal(flyDailyCap({ SYLVIE_FLY_DAILY_CAP: "abc" }), 20);
assert.equal(flyDailyCap({ SYLVIE_FLY_DAILY_CAP: "7.9" }), 7);
assert.equal(flyDailyCap({ SYLVIE_FLY_DAILY_CAP: "0" }), 0);
assert.equal(flyDailyCap({ SYLVIE_FLY_DAILY_CAP: "-5" }), 0);
assert.equal(flyDailyCap({ SYLVIE_FLY_DAILY_CAP: "99999" }), FLY_MAX_DAILY_CAP);
// budget boundary: used < cap allows, used == cap refuses, bad counters refuse
assert.equal(flyBudgetAllows(0, 20), true);
assert.equal(flyBudgetAllows(19, 20), true);
assert.equal(flyBudgetAllows(20, 20), false);
assert.equal(flyBudgetAllows(NaN, 20), false);
assert.equal(flyBudgetAllows(0, 0), false);
// day key is the UTC date, so the budget resets at 00:00 UTC
assert.equal(flyDayKey(Date.UTC(2027, 0, 1, 0, 0, 1)), "sylvie:fly:day:2027-01-01");
assert.equal(flyDayKey(Date.UTC(2026, 11, 31, 23, 59, 59)), "sylvie:fly:day:2026-12-31");

console.log("✓ cognitive fly helpers: flag gating, keys, job shape, evaluation (shadow mode) match!");
process.exit(0);
