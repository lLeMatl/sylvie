"""Fruit-fly connectome simulator for the Sylvie VPS agent (stdlib only).

What this module does (all of it implemented and covered by agent/test_fly_brain.py):

* parse_connectome(): reads the binary connectome written by snedea/flybrain
  (data/connectome.bin.gz, FlyWire FAFB v783). Layout, little-endian:
      uint32 N, uint32 E,
      E records of (uint32 pre, uint32 post, float32 weight)  [12 bytes each],
      N records of (uint8 region, uint16 group)               [3 bytes each].
  Weights are normalised by max |w| and scaled by WEIGHT_SCALE, as in the
  upstream simulator. The graph is kept in CSR form with array('I'/'f').

* FlyBrain: a sparse leaky integrate-and-fire (LIF) simulation with the
  upstream defaults (leak 0.95, threshold 1.0, refractory 3 ticks, one-tick
  synaptic delay). Only neurons that were touched recently are updated, so the
  per-tick cost follows activity, not N.

* FlyReadout: a learned linear map from per-group spike counts to action
  scores. Feedback is a reward-modulated update (only the rewarded action is
  credited), it is verified by replaying recent positive examples, and it is
  rolled back when replay accuracy drops. This is the same credit/verify/
  rollback scheme as the Worker learning engine.

Licence: the simulation scheme and constants follow snedea/flybrain (MIT,
Copyright (c) 2017 Seth Miller). The code here is an independent Python
implementation. The connectome DATA is FlyWire (CC BY-NC 4.0) and is NOT
bundled in git; see agent/fly_data/README.md for the download and attribution.
"""

from __future__ import annotations

import gzip
import struct
from array import array
from collections import deque

WEIGHT_SCALE = 0.15
LEAK = 0.95
THRESHOLD = 1.0
REFRACTORY = 3
EPS = 1e-6

_HDR = struct.Struct("<II")
_EDGE = struct.Struct("<IIf")
_META = struct.Struct("<BH")


class ConnectomeError(ValueError):
    pass


class Connectome:
    """Immutable CSR connectome. Fields: n, e, row_ptr, col, w, region, group."""

    __slots__ = ("n", "e", "row_ptr", "col", "w", "region", "group")

    def __init__(self, n, e, row_ptr, col, w, region, group):
        self.n = n
        self.e = e
        self.row_ptr = row_ptr
        self.col = col
        self.w = w
        self.region = region
        self.group = group


def parse_connectome(raw: bytes, *, gz: bool | None = None) -> Connectome:
    """Parse the binary connectome. `raw` may be gzip-compressed (auto-detected)."""
    if gz is None:
        gz = raw[:2] == b"\x1f\x8b"
    buf = gzip.decompress(raw) if gz else raw
    if len(buf) < _HDR.size:
        raise ConnectomeError("truncated header")
    n, e = _HDR.unpack_from(buf, 0)
    expected = _HDR.size + e * _EDGE.size + n * _META.size
    if len(buf) != expected:
        raise ConnectomeError(f"size mismatch: have {len(buf)}, expected {expected} for N={n} E={e}")
    edges_off = _HDR.size
    meta_off = edges_off + e * _EDGE.size

    # Pass 1: out-degree -> row pointers. Pass 2: fill col/weights (no per-edge
    # Python objects; iter_unpack yields tuples lazily).
    counts = array("I", bytes(4 * (n + 1)))
    view = memoryview(buf)[edges_off:meta_off]
    max_abs = 0.0
    for pre, _post, w in _EDGE.iter_unpack(view):
        if pre >= n:
            raise ConnectomeError(f"pre index {pre} out of range")
        counts[pre + 1] += 1
        aw = -w if w < 0 else w
        if aw > max_abs:
            max_abs = aw
    if max_abs <= 0.0:
        raise ConnectomeError("no non-zero weights")
    row_ptr = array("I", bytes(4 * (n + 1)))
    acc = 0
    for i in range(n + 1):
        acc += counts[i]
        row_ptr[i] = acc
    # Fill in source order: a cursor per row.
    cursor = array("I", row_ptr)
    col = array("I", bytes(4 * e))
    w_out = array("f", bytes(4 * e))
    scale = WEIGHT_SCALE / max_abs
    for pre, post, w in _EDGE.iter_unpack(view):
        if post >= n:
            raise ConnectomeError(f"post index {post} out of range")
        k = cursor[pre]
        col[k] = post
        w_out[k] = w * scale
        cursor[pre] = k + 1

    region = bytearray(n)
    group = array("H", bytes(2 * n))
    mview = memoryview(buf)[meta_off:]
    for i, (reg, grp) in enumerate(_META.iter_unpack(mview)):
        region[i] = reg
        group[i] = grp
    return Connectome(n, e, row_ptr, col, w_out, region, group)


def group_members(conn: Connectome) -> dict[int, list[int]]:
    out: dict[int, list[int]] = {}
    for i, g in enumerate(conn.group):
        out.setdefault(g, []).append(i)
    return out


class FlyBrain:
    """Sparse LIF simulation over a Connectome. Deterministic (no randomness)."""

    def __init__(self, conn: Connectome, *, leak=LEAK, threshold=THRESHOLD, refractory=REFRACTORY):
        self.conn = conn
        self.leak = leak
        self.threshold = threshold
        self.refractory_ticks = refractory
        self.reset()

    def reset(self):
        self.v: dict[int, float] = {}
        self.refr: dict[int, int] = {}
        self.spiked_prev: list[int] = []
        self.group_counts: dict[int, int] = {}
        self.ticks = 0

    def step(self, stim: dict[int, float] | None = None) -> list[int]:
        """Advance one tick. `stim` maps neuron index -> external current.
        Spikes emitted at tick t reach their targets at tick t+1 (synaptic delay).
        Returns the neurons that spiked in this tick."""
        conn = self.conn
        inp: dict[int, float] = {}
        rp, col, w = conn.row_ptr, conn.col, conn.w
        for j in self.spiked_prev:
            for k in range(rp[j], rp[j + 1]):
                t = col[k]
                inp[t] = inp.get(t, 0.0) + w[k]
        if stim:
            for t, cur in stim.items():
                inp[t] = inp.get(t, 0.0) + cur
        # Only neurons that receive input or still carry potential are updated.
        # Refractory neurons must be visited too, or their counter never decays.
        targets = set(inp) | set(self.v) | set(self.refr)
        spiked: list[int] = []
        new_v: dict[int, float] = {}
        for i in targets:
            r = self.refr.get(i, 0)
            if r > 0:
                self.refr[i] = r - 1
                continue  # refractory: potential is held at zero
            vi = self.v.get(i, 0.0) * self.leak + inp.get(i, 0.0)
            if vi >= self.threshold:
                spiked.append(i)
                self.refr[i] = self.refractory_ticks
                self.group_counts[conn.group[i]] = self.group_counts.get(conn.group[i], 0) + 1
            elif abs(vi) > EPS:
                new_v[i] = vi
        # Expire refractory entries that reached zero (keeps the dict small).
        for i in [i for i, r in self.refr.items() if r == 0]:
            del self.refr[i]
        self.v = new_v
        self.spiked_prev = spiked
        self.ticks += 1
        return spiked

    def run(self, ticks: int, stim: dict[int, float] | None = None) -> dict[int, int]:
        """Run `ticks` steps. The stimulus is SUSTAINED: applied on every tick, as in
        upstream step 1.5 (sustained external stimulation). Returns per-group spike counts."""
        self.group_counts = {}
        for _ in range(ticks):
            self.step(stim)
        return dict(self.group_counts)


class FlyReadout:
    """Linear readout from group spike counts to action scores, with verified
    reward-modulated updates and rollback."""

    def __init__(self, groups: list[int], actions: list[str], *, lr: float = 0.1,
                 replay: int = 40, max_drop: float = 0.0):
        self.groups = list(groups)
        self.actions = list(actions)
        self.lr = lr
        self.max_drop = max_drop
        self.w = {a: {g: 0.0 for g in self.groups} for a in self.actions}
        self.examples: deque = deque(maxlen=replay)  # (features, action, reward)
        self.history: list[dict] = []

    @staticmethod
    def _norm(counts: dict[int, int]) -> dict[int, float]:
        tot = float(sum(counts.values())) or 1.0
        return {g: c / tot for g, c in counts.items()}

    def scores(self, feats: dict[int, float]) -> dict[str, float]:
        return {a: sum(self.w[a][g] * feats.get(g, 0.0) for g in self.groups) for a in self.actions}

    def choose(self, feats: dict[int, float]) -> str:
        sc = self.scores(feats)
        return max(self.actions, key=lambda a: (sc[a], -self.actions.index(a)))

    def _replay_accuracy(self) -> float | None:
        pos = [(f, a) for f, a, r in self.examples if r > 0]
        if not pos:
            return None
        ok = sum(1 for f, a in pos if self.choose(f) == a)
        return ok / len(pos)

    def feedback(self, counts: dict[int, int], action: str, reward: float) -> dict:
        if action not in self.w:
            raise ValueError(f"unknown action: {action}")
        r = max(-1.0, min(1.0, float(reward)))
        feats = self._norm(counts)
        before = self._replay_accuracy()
        snap = {a: dict(g) for a, g in self.w.items()}
        self.examples.append((feats, action, r))
        # Reward-modulated Hebbian step, credited only to the rewarded action.
        for g in self.groups:
            self.w[action][g] += self.lr * r * feats.get(g, 0.0)
        after = self._replay_accuracy()
        if before is not None and after is not None and after < before - self.max_drop:
            self.w = snap
            self.examples.pop()
            rec = {"applied": False, "rolled_back": True, "before": before, "after": after}
        else:
            rec = {"applied": True, "rolled_back": False, "before": before, "after": after}
        self.history.append(rec)
        return rec


# ---------------------------------------------------------------------------
# Agent job handler ("fly"). Same {ok, error, output, truncated} shape as the
# other JOB_HANDLERS. The connectome is loaded lazily, once per process, from
# FLY_CONNECTOME_PATH. If it is not configured the job fails with a clear error.
# ---------------------------------------------------------------------------
import os as _os

MAX_TICKS = 60
_state = {"conn": None, "brain": None, "readout": None, "members": None}


def _result(ok, output=None, error=None):
    return {"ok": ok, "error": error, "output": output if output is not None else "", "truncated": False}


DEFAULT_CONNECTOME = _os.path.join(_os.path.dirname(_os.path.abspath(__file__)),
                                   "fly_data", "connectome.bin.gz")


def connectome_path():
    """FLY_CONNECTOME_PATH if set (empty string = disabled), else the bundled file."""
    env = _os.environ.get("FLY_CONNECTOME_PATH")
    if env is None:
        return DEFAULT_CONNECTOME
    return env.strip()


def _load():
    if _state["conn"] is None:
        path = connectome_path()
        if not path:
            raise ConnectomeError("fly connectome disabled (FLY_CONNECTOME_PATH is empty)")
        try:
            with open(path, "rb") as fh:
                raw = fh.read()
        except OSError as exc:
            raise ConnectomeError("fly connectome unavailable: %s" % exc.strerror)
        conn = parse_connectome(raw)
        del raw
        _state["conn"] = conn
        _state["brain"] = FlyBrain(conn)
        _state["members"] = group_members(conn)
        _state["readout"] = FlyReadout(sorted(_state["members"]), ["left", "right"])
    return _state["conn"], _state["brain"], _state["readout"], _state["members"]


def _stim_for(members, group, count):
    idx = members.get(group)
    if idx is None:
        raise ValueError("unknown group: %s" % group)
    return {i: 1.0 for i in idx[: max(1, min(int(count), len(idx)))]}


def handle_job(job):
    """job: {"op": "stimulate"|"feedback"|"reset"|"status", ...}
    stimulate: {"group": int, "count": int, "ticks": int}  -> group spike counts + choice
    feedback:  {"action": "left"|"right", "reward": float, "group": int, "count": int, "ticks": int}
    reset:     clears the simulation state (not the learned readout)
    status:    sizes and learning history length."""
    try:
        conn, brain, readout, members = _load()
    except ConnectomeError as exc:
        return _result(False, error=str(exc))
    op = (job or {}).get("op")
    try:
        if op == "status":
            return _result(True, output={"n": conn.n, "e": conn.e, "groups": len(members),
                                         "feedback_events": len(readout.history)})
        if op == "reset":
            brain.reset()
            return _result(True, output={"reset": True})
        if op in ("stimulate", "feedback"):
            ticks = max(1, min(int(job.get("ticks") or 20), MAX_TICKS))
            brain.reset()
            counts = brain.run(ticks, _stim_for(members, int(job.get("group", -1)), job.get("count") or 50))
            feats = readout._norm(counts)
            if op == "stimulate":
                return _result(True, output={"counts": counts, "choice": readout.choose(feats)})
            action = job.get("action")
            rec = readout.feedback(counts, action, job.get("reward", 0.0))
            return _result(True, output={"counts": counts, "feedback": rec})
        return _result(False, error="unknown fly op: %s" % op)
    except (ValueError, TypeError) as exc:
        return _result(False, error=str(exc))
