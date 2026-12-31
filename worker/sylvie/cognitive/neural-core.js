// Sparse leaky integrate-and-fire (LIF) core for Sylvie's cognitive layer.
//
// Scheme and default constants (leak 0.95, threshold 1.0, refractory 3 ticks,
// one-tick synaptic delay, weight clamping) follow the LIF simulator in
// snedea/flybrain (js/sim-worker.js, MIT, Copyright (c) 2017 Seth Miller).
// This file is an independent re-implementation for Sylvie: it is NOT a copy
// of that file. See THIRD_PARTY_NOTICES.md (cognitive core entry).
//
// Pure, deterministic, no dependencies. Connectivity is stored in CSR form
// (typed arrays) so RAM is ~ (edges * 8 bytes) + (neurons * 13 bytes).

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

export function createNeuralCore({
  size,
  edges,
  leak = 0.95,
  threshold = 1.0,
  refractory = 3,
  weightMin = -1,
  weightMax = 2,
}) {
  if (!Number.isInteger(size) || size <= 0) throw new Error("neural core size must be a positive integer");
  if (!Array.isArray(edges)) throw new Error("edges must be an array of [pre, post, weight]");
  const n = size;
  const m = edges.length;

  const start = new Uint32Array(n + 1);
  for (const [pre, post] of edges) {
    if (!(pre >= 0 && pre < n && post >= 0 && post < n)) throw new Error(`edge out of range: ${pre}->${post}`);
    start[pre + 1]++;
  }
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const cursor = start.slice(0, n);
  const post = new Uint32Array(m);
  const w = new Float32Array(m);
  for (const [pre, p, weight] of edges) {
    const pos = cursor[pre]++;
    post[pos] = p;
    w[pos] = clamp(Number(weight) || 0, weightMin, weightMax);
  }

  const v = new Float32Array(n);
  const refr = new Uint8Array(n);
  const inp = new Float32Array(n);
  const ext = new Float32Array(n);
  const counts = new Uint32Array(n);
  // Accumulated synaptic drive received per neuron in this trial (graded readout).
  const drive = new Float32Array(n);
  const firstFire = new Int32Array(n);
  let firedPrev = [];
  let tick = 0;

  // Start a new trial: clears membrane state and spike trace, keeps weights.
  function beginTrial() {
    v.fill(0);
    refr.fill(0);
    ext.fill(0);
    counts.fill(0);
    drive.fill(0);
    firstFire.fill(-1);
    firedPrev = [];
    tick = 0;
  }

  // External current for the next step(). Applied once, then cleared.
  function stimulate(indices, intensity) {
    for (const i of indices) if (i >= 0 && i < n) ext[i] += intensity;
  }

  // One tick. Spikes emitted at tick t reach their targets at tick t+1.
  function step() {
    inp.fill(0);
    for (const j of firedPrev) {
      for (let p = start[j], e = start[j + 1]; p < e; p++) inp[post[p]] += w[p];
    }
    for (let i = 0; i < n; i++) drive[i] += inp[i];
    const fired = [];
    for (let i = 0; i < n; i++) {
      if (refr[i] > 0) {
        refr[i]--;
        continue;
      }
      const u = v[i] * leak + inp[i] + ext[i];
      if (u >= threshold) {
        v[i] = 0;
        refr[i] = refractory;
        fired.push(i);
        counts[i]++;
        if (firstFire[i] < 0) firstFire[i] = tick;
      } else {
        v[i] = u;
      }
    }
    ext.fill(0);
    firedPrev = fired;
    tick++;
    return fired;
  }

  // Reward-modulated update of edges that point INTO targetMask neurons.
  // Eligibility: pre fired in this trial and post fired strictly later
  // (the synaptic delay makes post-before-pre pairs non-causal).
  // Returns the number of edges whose weight actually changed.
  function reinforce({ reward, lr, targetMask = null }) {
    const r = clamp(Number(reward) || 0, -1, 1) * lr;
    let changed = 0;
    for (let pre = 0; pre < n; pre++) {
      const tp = firstFire[pre];
      if (tp < 0) continue;
      for (let p = start[pre], e = start[pre + 1]; p < e; p++) {
        const q = post[p];
        if (targetMask && !targetMask[q]) continue;
        const tq = firstFire[q];
        if (tq < 0 || tq <= tp) continue;
        const nw = clamp(w[p] + r, weightMin, weightMax);
        if (nw !== w[p]) {
          w[p] = nw;
          changed++;
        }
      }
    }
    return changed;
  }

  return {
    size: n,
    edgeCount: m,
    beginTrial,
    stimulate,
    step,
    reinforce,
    get counts() { return counts; },
    get drive() { return drive; },
    get tick() { return tick; },
    snapshot() { return Float32Array.from(w); },
    restore(arr) {
      if (!arr || arr.length !== m) throw new Error("snapshot does not match this topology");
      w.set(arr);
    },
    weights() { return Array.from(w, (x) => Math.round(x * 10000) / 10000); },
    stats() {
      let sum = 0;
      for (let p = 0; p < m; p++) sum += Math.abs(w[p]);
      return { neurons: n, edges: m, meanAbsWeight: m ? sum / m : 0, bytes: m * 8 + n * 13 };
    },
  };
}
