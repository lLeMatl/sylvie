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
  This is a small, same-vocabulary benchmark. It does not prove general generalization.
- Resident weight memory 16,295 bytes; compressed persisted state ≈ 2.3 KB for the test workload.
- Feedback loops are O(experience window × trial) per update: trials are 12 ticks over 387 neurons.

## Not yet (honest list)

- **Not wired into `worker/index.js` live turn flow.** The modules are tested in isolation; the
  Telegram/AI turn pipeline does not yet call `handleTurn` or `feedback`.
- No per-chat controller cache or scheduled persistence yet (`saveCognition` must be called by a caller).
- No learning from user files (`/learn` ingest) into the experience store.
- No continuous/background learning or pattern generalization beyond term-level patterns.
- Full FlyWire connectome: **not used** (dataset license and size; see THIRD_PARTY_NOTICES).
- The three reference repos were analysed; only their design constants and the LIF scheme were
  re-implemented. No code was copied from them.

## Tests

`npm test` (in `worker/`) runs `test/test_cognitive.mjs` after the existing suites.
