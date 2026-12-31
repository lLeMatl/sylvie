// Learning Engine: turns feedback into a reward-modulated update of the
// readout synapses, then verifies the update on recent experience and rolls
// it back automatically if replay accuracy drops.
//
// Credit assignment: feedback is replayed as a fresh trial on the task text,
// so the update uses the same spike trace the decision would have produced.
// No LLM weights are touched; only the small cognitive readout changes.

import { runTrial } from "./decision.js";

export function createLearningEngine({
  core,
  layout,
  decision,
  experience,
  actions,
  ticks = 8,
  intensity = 0.5,
  lr = 0.05,
  maxSnapshots = 5,
  replayWindow = 40,
  maxDrop = 0,
}) {
  const snapshots = [];

  // Accuracy of the readout alone (no prior) on past positive outcomes.
  function replayAccuracy() {
    const pos = experience.recent(replayWindow).filter((r) => r.reward > 0);
    if (!pos.length) return null;
    let ok = 0;
    for (const r of pos) {
      if (decision.choose(r.text, { usePrior: false }).action === r.action) ok++;
    }
    return Math.round((ok / pos.length) * 1000) / 1000;
  }

  function feedback({ text, action, reward }) {
    const index = actions.indexOf(action);
    if (index < 0) throw new Error(`unknown action: ${action}`);
    const r = Math.max(-1, Math.min(1, Number(reward) || 0));
    const before = replayAccuracy();
    const snap = core.snapshot();
    const id = experience.record({ text, action, reward: r });
    runTrial(core, layout, text, { ticks, intensity });
    // Credit goes ONLY to the action that received the feedback.
    const mask = new Uint8Array(layout.size);
    mask[layout.actionStart + index] = 1;
    const changed = core.reinforce({ reward: r, lr, targetMask: mask });
    const after = replayAccuracy();
    if (before !== null && after !== null && after < before - maxDrop) {
      core.restore(snap);
      experience.remove(id);
      return { applied: false, rolledBack: true, changed, before, after, id: null };
    }
    snapshots.push({ snap, id, action, reward: r, before, after });
    if (snapshots.length > maxSnapshots) snapshots.shift();
    return { applied: true, rolledBack: false, changed, before, after, id };
  }

  // Manual rollback of the most recent applied update (weights + its experience).
  function rollback() {
    const last = snapshots.pop();
    if (!last) return { rolledBack: false, reason: "no-snapshot" };
    core.restore(last.snap);
    experience.remove(last.id);
    return { rolledBack: true, id: last.id, action: last.action, reward: last.reward };
  }

  return { feedback, rollback, replayAccuracy, snapshotCount: () => snapshots.length };
}
