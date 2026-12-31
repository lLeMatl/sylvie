# Cognitive Architecture (Cycle 113)

Status legend: **Implemented+tested** = code exists and `test/test_cognitive.mjs` exercises it.
**Not yet** = not implemented in this cycle.

## Scope

A small, deterministic cognitive layer that runs **next to** the existing LLM
path. It never calls, replaces, or removes a model, skill, or existing module.
It produces a suggested action with confidence, recalled experiences, and
salience terms.

## Modules (`worker/sylvie/cognitive/`)

| Module | Role | Status |
|---|---|---|
| `neural-core.js` | Sparse LIF network in CSR typed arrays: leak 0.95, threshold 1.0, refractory 3, one-tick synaptic delay, drive readout, causal reward-modulated `reinforce`, exact `snapshot`/`restore` | Implemented+tested |
| `layout.js` | Deterministic topology: sensory (256, FNV-1a term hashing) → hidden (128, fan-in 4) → action readout; `signature` guards loads | Implemented+tested |
| `decision.js` | Trial runner + action choice = synaptic drive + `alpha` × experience prior; `uncertain` flag below `minConfidence` | Implemented+tested |
| `learning.js` | Feedback = replayed trial + reward-modulated update of the chosen action's readout only; replay-accuracy guard auto-rolls back harmful updates (and the experience it added); manual `rollback()` (5 snapshots) | Implemented+tested |
| `experience.js` | Bounded store (300), secret redaction (`redactSecrets`), similarity retrieval (`fastpath` cosine), per-action success/failure term patterns, weakness detection | Implemented+tested |
| `attention.js` | Term salience: novelty vs bounded seen-set, fa/en urgency lexicon, task prioritisation | Implemented+tested |
| `controller.js` | Wires the above; `handleTurn`, `feedback`, `rollback`, `selfEvaluate`; `saveCognition`/`loadCognition` persist gz1-compressed state under `sylvie:cog:` | Implemented+tested |

## Learning loop

1. `handleTurn(text)` → action suggestion + confidence + recall + salience.
2. The caller (or a user) supplies feedback: `feedback({text, action, reward})`, `reward ∈ [-1, 1]`.
3. The engine records the experience, replays the trial, applies `lr × reward` only to the
   synapses into that action, and compares replay accuracy (positive past outcomes, readout only).
   If accuracy drops, the update and its experience are reverted automatically.
4. `selfEvaluate()` reports replay accuracy, weak actions, and term patterns.

No LLM weights are updated. Only the small readout (`~1.4k` synapses, ~16 KB in memory) changes.

## Measured results (`test/test_cognitive.mjs`)

- Held-out Persian/English routing task (6 unseen phrasings, 3 actions), 5 seeds, 6 epochs of
  feedback: mean accuracy **0.33 → 1.00**. Per seed: 0→1, 0.83→1, 0.5→1, 0.33→1, 0→1.
  **Correction (Cycle 116):** these 6 phrasings reuse training keywords (پایتون, ssh, brute force, …), so this
  measures keyword transfer, not generalization.
- Disjoint held-out set (6 phrasings sharing NO content word with training), same seeds: mean accuracy
  **0.30 → 0.40**; training reaches 1.00. The learner memorizes training items and transfers mainly through
  shared vocabulary. Generalization is limited. Guarded in `test/test_cognitive.mjs` (must stay below 0.6).
  Improving it needs a real semantic layer (not implemented here).
- Resident weight memory 16,295 bytes; compressed persisted state ≈ 2.3 KB for the test workload.
- Feedback loops are O(experience window × trial) per update: trials are 12 ticks over 387 neurons.

## Live wiring (Cycle 113, opt-in)

- Flag: `SYLVIE_COGNITION` (`worker/wrangler.toml` `[vars]`). It shipped default `"0"` (off, zero behavior change);
  the owner decision in Cycle 125 (main PR #348) set it to `"1"`, so the layer is live in production — set `"0"` to disable.
  Implementation: `worker/sylvie/cognitive/runtime.js`.
- Each turn (`worker/index.js`, preflight next to memory recall): `observeTurn` scores the message,
  and similar past experiences are injected as `PAST_EXPERIENCE` framed **as untrusted data**
  (not instructions). Failures are silent and never break the turn.
- One-tap feedback (Cycle 113d): after a substantive private-chat reply (≥ 120 characters) the bot sends
  `🧠 این پاسخ به کارتان آمد؟` with 👍/👎 buttons. Each button carries the turn id (`cog_fb_good:<id>`).
  A press for an older turn is refused as stale, so it can never score a newer answer. Short replies get no buttons.
- Commands:
  - `/cogrollback` reverts the last applied automatic update in this isolate. Snapshots are not persisted,
    so after a cold start it reports that nothing is available.
  - `/cogfeedback good` / `/cogfeedback bad` scores the last suggestion. Feedback triggers replay,
    the reward-modulated update, and the automatic rollback guard. Persisted via `SYLVIE_KV` when bound.
  - `/cogstats` shows experience count, replay accuracy, weak actions, and weight memory.
- Scope: keyed by the same `acct75`/`acctKey` used by long-term memory. Per-isolate cache is LRU-bounded at 32 scopes.
- Without `SYLVIE_KV`, state lives in isolate memory only and is lost on cold start (same as memory).

## Learning from files and `/learn` (Cycle 115, opt-in)
- When `SYLVIE_COGNITION=1`, text ingested through `/learn`, a reply that is taught, a website, or a document is
  also written to the experience store as **knowledge notes** (`action: "knowledge"`, `reward: 0`). Each ingest keeps
  at most 3 snippets of 300 characters. Secrets are redacted (`redactSecrets`, applied before storage and again by the
  experience store), and snippets with injection markers are refused.
- Knowledge notes are recalled into the prompt under the label `[دانش یادگرفته‌شده]`, and the prompt frames them as
  untrusted reference data. They never count toward success or weakness statistics and never enter the replay set.
- `/forgetknowledge` → confirm removes the knowledge notes only (`removeWhere`); experiences and weights are kept.
- Tests: `test/test_cognitive.mjs` (bounds, injection refusal, redaction, stats isolation, forget) and
  `test/test_cognitive_e2e.mjs` (`/learn` → recalled in the next prompt → forgotten). Mutation check: removing the
  `/learn` hook makes the recall assertion fail.

## Tests

- `test/test_cognitive.mjs`: modules, learning, rollback, persistence, purge, runtime adapter.
- `test/test_cognitive_handler.mjs`: real Worker entry, `/cogstats` and `/cogfeedback` ON/OFF.
- `test/test_cognitive_e2e.mjs`: full chat turn through the real Worker and a stubbed provider. It also covers
  one-tap buttons (fresh press recorded, stale press refused, short replies silent), the keyboard passing the
  vendored Bot API validator, and `/cogrollback` (ON / OFF).
  Checks OFF (prompt unchanged, nothing stored), ON (feedback changes the next prompt, framed as
  untrusted data), and `/forget` (storage and in-isolate state erased; no leak afterwards).
  A mutation check was run: removing the `/forget` erase makes this test fail.

## Security audit (Cycle 113, targeted)

Findings and fixes:
1. **Fixed — privacy leak.** The user-data wipe and `/forget` cleared memory caches but not the cognitive
   controller cache. A wiped controller could be written back on the next feedback. Now
   `clearCognitionCache()` runs in the wipe path, and `/forget` also calls `forgetCognition()`
   (in-isolate and stored state).
2. **Fixed — prompt injection.** Recalled experiences entered the prompt without an injection-marker check.
   Now text matching `hasInjectionMarkers` is never learned (`reason: quarantined`) and never injected.
3. **Open — dev tooling.** `npm audit` reports 0 vulnerabilities for production dependencies. It reports
   3 high in the devDependency `wrangler` (`miniflare` → `ws` DoS advisories). The only fix is a breaking
   major downgrade to wrangler 3, which the deploy workflow does not use. Not applied without owner approval.
4. Checked: no new dependencies; no `eval`/`new Function`/`innerHTML` in the new code; experience text is
   secret-redacted before storage; state is gzip-packed; command output escapes user-derived labels.

## Not yet (honest list)

- **The feedback loop is user-driven only** (typed commands or the buttons). The LLM reply is not scored automatically.
- No implicit feedback is inferred from follow-up messages (not implemented; false signals would be worse than none).
- UX review (steps 20–21) was text-level only: the new messages were checked for clarity, Persian digits,
  and honest wording (two were fixed). No rendered-screen or touch review was possible in this sandbox.
  Fixed after review: buttons were shown on every reply (now only for replies ≥ 120 characters), and the
  stats label used internal jargon. The button flow was not checked on a real phone.
- The suggested action does not change the reply path. It only adds recalled experiences to context.
- No learning from user files (`/learn`) into the experience store (`/learn` stores knowledge only).
- No background or scheduled learning; no generalization beyond term-level patterns.
- Full FlyWire connectome: **not used** (dataset license and size; see THIRD_PARTY_NOTICES).
- Only the design constants and the LIF scheme were re-implemented from the reference repos. No code was copied.
- Not yet measured inside Cloudflare Workers (only local Node numbers below).
- Not yet measured against a real provider or a live Telegram chat.

## Local performance (Node 22, this sandbox, not Workers)

- Decision: **0.067 ms** per turn (2000 turns, 387 neurons, 12 ticks).
- Feedback with replay + guard: **0.77 ms** per update.
- Readout weight memory: **17.3 KB**; heap in use during the benchmark ≈ 5.5 MB for the whole process.
