// Topology for the cognitive core: sensory -> hidden (fixed sparse random
// projection, fan-in per sensory neuron) -> action readout (learnable).
// Neuron index ranges: [0, S) sensory, [S, S+H) hidden, [S+H, S+H+A) actions.
// Deterministic from `seed`, so a stored weight vector always maps back onto
// the same synapses; `signature` guards against loading into a different layout.

import { mulberry32 } from "./neural-core.js";

export function cheapHash32(str) {
  // FNV-1a 32-bit
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function buildLayout({ seed = 1337, sensorySize = 256, hiddenSize = 128, fanIn = 4, actions }) {
  if (!Array.isArray(actions) || actions.length < 2) throw new Error("at least two actions are required");
  if (fanIn > hiddenSize) throw new Error("fanIn cannot exceed hiddenSize");
  const rng = mulberry32(seed);
  const hiddenStart = sensorySize;
  const actionStart = sensorySize + hiddenSize;
  const size = actionStart + actions.length;
  const edges = [];
  for (let s = 0; s < sensorySize; s++) {
    const picked = new Set();
    while (picked.size < fanIn) picked.add(Math.floor(rng() * hiddenSize));
    for (const h of picked) edges.push([s, hiddenStart + h, 1.2]);
  }
  for (let h = 0; h < hiddenSize; h++) {
    for (let a = 0; a < actions.length; a++) {
      edges.push([hiddenStart + h, actionStart + a, Math.round((0.4 + 0.6 * rng()) * 10000) / 10000]);
    }
  }
  const actionMask = new Uint8Array(size);
  for (let a = 0; a < actions.length; a++) actionMask[actionStart + a] = 1;
  const signature = `${seed}|${sensorySize}|${hiddenSize}|${fanIn}|${actions.join(",")}`;
  return { edges, size, sensorySize, hiddenSize, actionStart, actionMask, signature };
}
