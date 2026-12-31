// Cognitive Controller: the single entry point that wires the spiking core,
// Decision, Learning, Experience and Attention engines together.
//
// It runs ALONGSIDE the LLM: it never calls or replaces a model. It returns a
// suggested action plus confidence/recall/salience that the caller may use.
// Persistence is compressed (gz1) under the user-data prefix "sylvie:cog:",
// so the existing purge/epoch policy in userdata.js erases it too.

import { buildLayout } from "./layout.js";
import { createNeuralCore } from "./neural-core.js";
import { createExperienceStore } from "./experience.js";
import { createDecisionEngine } from "./decision.js";
import { createLearningEngine } from "./learning.js";
import { createAttention } from "./attention.js";
import { packUserData, unpackUserData } from "../userdata.js";

export const COG_PREFIX = "sylvie:cog:";

export function createCognitiveController({
  actions,
  seed = 1337,
  sensorySize = 256,
  hiddenSize = 128,
  fanIn = 4,
  ticks = 12,
  intensity = 1.0,
  alpha = 0.5,
  lr = 0.1,
  maxDrop = 0,
} = {}) {
  const layout = buildLayout({ seed, sensorySize, hiddenSize, fanIn, actions });
  const core = createNeuralCore({ size: layout.size, edges: layout.edges });
  const experience = createExperienceStore();
  const decision = createDecisionEngine({ core, layout, actions, experience, ticks, intensity, alpha });
  const learning = createLearningEngine({ core, layout, decision, experience, actions, ticks, intensity, lr, maxDrop });
  const attention = createAttention();

  function handleTurn(text) {
    const salience = attention.observe(text).slice(0, 5);
    const recalled = experience.retrieve(text, 3);
    const d = decision.choose(text, { usePrior: true });
    return { ...d, salience, recalled };
  }

  function feedback({ text, action, reward }) {
    return learning.feedback({ text, action, reward });
  }

  function selfEvaluate() {
    return {
      replayAccuracy: learning.replayAccuracy(),
      weaknesses: experience.weakness(),
      patterns: Object.fromEntries(actions.map((a) => [a, experience.patterns(a)])),
      experiences: experience.size(),
    };
  }

  function serialize() {
    return {
      v: 1,
      signature: layout.signature,
      weights: core.weights(),
      experience: experience.toJSON(),
    };
  }

  function restore(state) {
    if (!state || state.v !== 1 || state.signature !== layout.signature) {
      throw new Error("cognitive state does not match this layout");
    }
    if (!Array.isArray(state.weights) || state.weights.length !== core.edgeCount) {
      throw new Error("cognitive weights length mismatch");
    }
    core.restore(Float32Array.from(state.weights));
    experience.fromJSON(state.experience);
  }

  function health() {
    return { ...core.stats(), experiences: experience.size(), snapshots: learning.snapshotCount(), seen: attention.seenSize() };
  }

  return { layout, core, experience, decision, learning, attention, handleTurn, feedback, rollback: () => learning.rollback(), selfEvaluate, serialize, restore, health };
}

// KV-shaped persistence (works with the raw KV binding and the DO adapter).
export async function saveCognition(kv, scope, controller) {
  const packed = await packUserData(controller.serialize());
  if (!packed) throw new Error("compression unavailable; refusing to store cognitive state uncompressed");
  await kv.put(COG_PREFIX + scope, packed);
  return packed.length;
}

export async function loadCognition(kv, scope, controller) {
  const raw = await kv.get(COG_PREFIX + scope);
  if (raw == null) return false;
  const state = await unpackUserData(raw);
  if (!state) return false;
  controller.restore(state);
  return true;
}
