// Decision Engine: maps a task onto the spiking core and reads out an action.
//
// Readout = spike count of each action neuron during a fixed trial.
// Final score = readout + alpha * experience prior (similar past outcomes).
// Low margin -> `uncertain: true` so the caller can stay cautious.

import { terms } from "../fastpath.js";
import { cheapHash32 } from "./layout.js";

export function stimulusIndices(text, sensorySize) {
  const seen = new Set();
  for (const t of terms(text)) seen.add(cheapHash32(t) % sensorySize);
  return [...seen];
}

export function runTrial(core, layout, text, { ticks = 8, intensity = 0.5 } = {}) {
  const idx = stimulusIndices(text, layout.sensorySize);
  core.beginTrial();
  for (let t = 0; t < ticks; t++) {
    core.stimulate(idx, intensity);
    core.step();
  }
  return idx.length;
}

export function createDecisionEngine({ core, layout, actions, experience, ticks = 8, intensity = 0.5, alpha = 0.5, minConfidence = 0.2 }) {
  function choose(text, { usePrior = true } = {}) {
    runTrial(core, layout, text, { ticks, intensity });
    // Graded readout: synaptic drive into each action neuron during the trial.
    const readout = actions.map((_, a) => core.drive[layout.actionStart + a] / ticks);
    const prior = usePrior && experience ? experience.priorFor(text, actions) : actions.map(() => 0);
    const scores = readout.map((r, a) => r + alpha * prior[a]);
    let best = 0;
    for (let a = 1; a < scores.length; a++) if (scores[a] > scores[best]) best = a;
    const sorted = [...scores].sort((x, y) => y - x);
    const top = sorted[0];
    const second = sorted.length > 1 ? sorted[1] : 0;
    const confidence = top > 0 ? Math.max(0, Math.min(1, (top - second) / (Math.abs(top) + Math.abs(second) + 1e-9))) : 0;
    return {
      index: best,
      action: actions[best],
      confidence: Math.round(confidence * 1000) / 1000,
      uncertain: confidence < minConfidence,
      scores: scores.map((s) => Math.round(s * 1000) / 1000),
      readout,
      prior: prior.map((p) => Math.round(p * 1000) / 1000),
    };
  }
  return { choose };
}
