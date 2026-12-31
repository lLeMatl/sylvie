"""Tests for agent/fly_brain.py (stdlib unittest).

Synthetic tests always run. The real-connectome test runs only when the
environment variable FLY_CONNECTOME_PATH points at connectome.bin(.gz).
"""

import gzip
import os
import struct
import unittest

import fly_brain as fb


def build_binary(n, edges, meta):
    """edges: [(pre, post, w)], meta: [(region, group)] -> bytes in the upstream layout."""
    out = bytearray(struct.pack("<II", n, len(edges)))
    for pre, post, w in edges:
        out += struct.pack("<IIf", pre, post, w)
    for reg, grp in meta:
        out += struct.pack("<BH", reg, grp)
    return bytes(out)


class ParseTests(unittest.TestCase):
    def setUp(self):
        self.edges = [(0, 1, 2.0), (0, 2, -1.0), (2, 1, 0.5)]
        self.meta = [(0, 7), (1, 8), (2, 7)]
        self.raw = build_binary(3, self.edges, self.meta)

    def test_round_trip_csr(self):
        c = fb.parse_connectome(self.raw)
        self.assertEqual((c.n, c.e), (3, 3))
        self.assertEqual(list(c.row_ptr), [0, 2, 2, 3])  # out-degree 2,0,1
        self.assertEqual(list(c.col[0:2]), [1, 2])
        self.assertEqual(list(c.group), [7, 8, 7])
        self.assertEqual(list(c.region), [0, 1, 2])

    def test_weights_normalised_to_scale(self):
        c = fb.parse_connectome(self.raw)
        # max |w| = 2.0 -> 2.0 maps to WEIGHT_SCALE; -1.0 maps to -WEIGHT_SCALE/2.
        self.assertAlmostEqual(c.w[0], fb.WEIGHT_SCALE, places=6)
        self.assertAlmostEqual(c.w[1], -fb.WEIGHT_SCALE / 2, places=6)

    def test_gzip_is_autodetected(self):
        c = fb.parse_connectome(gzip.compress(self.raw))
        self.assertEqual(c.e, 3)

    def test_size_mismatch_rejected(self):
        with self.assertRaises(fb.ConnectomeError):
            fb.parse_connectome(self.raw[:-1])

    def test_out_of_range_index_rejected(self):
        bad = build_binary(2, [(0, 5, 1.0)], [(0, 1), (0, 1)])
        with self.assertRaises(fb.ConnectomeError):
            fb.parse_connectome(bad)

    def test_zero_weights_rejected(self):
        with self.assertRaises(fb.ConnectomeError):
            fb.parse_connectome(build_binary(1, [(0, 0, 0.0)], [(0, 1)]))


class LifTests(unittest.TestCase):
    def chain(self):
        # 0 -> 1 -> 2, single weight after normalisation = WEIGHT_SCALE.
        return fb.parse_connectome(build_binary(3, [(0, 1, 1.0), (1, 2, 1.0)], [(0, 1)] * 3))

    def test_spikes_propagate_with_one_tick_delay(self):
        brain = fb.FlyBrain(self.chain(), threshold=0.1)
        self.assertEqual(brain.step({0: 1.0}), [0])
        self.assertEqual(brain.step(), [1])
        self.assertEqual(brain.step(), [2])

    def test_refractory_period_is_enforced(self):
        c = fb.parse_connectome(build_binary(1, [(0, 0, 1.0)], [(0, 1)]))
        brain = fb.FlyBrain(c, refractory=3)
        spikes = [t for t in range(8) if brain.step({0: 2.0})]
        self.assertEqual(spikes, [0, 4])  # fires, 3 silent ticks, fires again

    def test_leak_decays_subthreshold_potential(self):
        c = fb.parse_connectome(build_binary(1, [(0, 0, 1.0)], [(0, 1)]))
        brain = fb.FlyBrain(c)
        self.assertEqual(brain.step({0: 0.6}), [])
        self.assertAlmostEqual(brain.v[0], 0.6)
        self.assertEqual(brain.step(), [])
        self.assertAlmostEqual(brain.v[0], 0.6 * fb.LEAK, places=6)

    def test_group_counts_accumulate(self):
        brain = fb.FlyBrain(self.chain(), threshold=0.1)
        counts = brain.run(4, {0: 1.0})
        # All three chain neurons are in group 1 and each fires exactly once.
        self.assertEqual(counts, {1: 3})

    def test_idle_network_stays_silent_and_sparse(self):
        brain = fb.FlyBrain(self.chain(), threshold=0.1)
        for _ in range(5):
            self.assertEqual(brain.step(), [])
        self.assertEqual(brain.v, {})
        self.assertEqual(brain.refr, {})


class ReadoutTests(unittest.TestCase):
    P1 = {0: 10, 1: 1}  # pattern 1 drives group 0
    P2 = {0: 1, 1: 10}  # pattern 2 drives group 1

    def make(self, **kw):
        return fb.FlyReadout([0, 1], ["A", "B"], lr=0.5, **kw)

    def test_learns_from_feedback(self):
        r = self.make()
        self.assertEqual(r.choose(r._norm(self.P1)), "A")  # tie-break before learning
        for _ in range(3):
            r.feedback(self.P1, "A", 1.0)
            r.feedback(self.P2, "B", 1.0)
        self.assertEqual(r.choose(r._norm(self.P1)), "A")
        self.assertEqual(r.choose(r._norm(self.P2)), "B")
        self.assertEqual(r._replay_accuracy(), 1.0)

    def test_negative_reward_suppresses_action(self):
        r = self.make()
        r.feedback(self.P1, "A", 1.0)
        before = r.scores(r._norm(self.P1))["A"]
        r.feedback(self.P1, "A", -1.0)
        self.assertLess(r.scores(r._norm(self.P1))["A"], before)

    def test_harmful_update_is_rolled_back(self):
        r = self.make()
        for _ in range(3):
            r.feedback(self.P1, "A", 1.0)
            r.feedback(self.P2, "B", 1.0)
        snap = {a: dict(g) for a, g in r.w.items()}
        n_examples = len(r.examples)
        rec = r.feedback(self.P1, "B", 1.0)  # contradicts the learned mapping
        self.assertTrue(rec["rolled_back"], rec)
        self.assertEqual(r.w, snap)
        self.assertEqual(len(r.examples), n_examples)

    def test_unknown_action_rejected(self):
        with self.assertRaises(ValueError):
            self.make().feedback(self.P1, "Z", 1.0)



class JobTests(unittest.TestCase):
    """The 'fly' agent job. Uses a synthetic connectome written to a temp file."""

    def setUp(self):
        import tempfile
        # Group 0 = neurons 0-4, group 1 = 5-9, group 2 (motor) = 10-15, fed by both.
        edges = []
        for i in range(5):
            edges.append((i, 10 + (i % 3), 1.0))
            edges.append((5 + i, 13 + (i % 3), 1.0))
        meta = [(0, 0)] * 5 + [(0, 1)] * 5 + [(1, 2)] * 6  # 16 neurons: motor = 10..15
        raw = build_binary(16, edges, meta)
        self.tmp = tempfile.NamedTemporaryFile(suffix=".bin", delete=False)
        self.tmp.write(raw)
        self.tmp.close()
        os.environ["FLY_CONNECTOME_PATH"] = self.tmp.name
        fb._state.update({"conn": None, "brain": None, "readout": None, "members": None})

    def tearDown(self):
        os.environ.pop("FLY_CONNECTOME_PATH", None)
        os.unlink(self.tmp.name)
        fb._state.update({"conn": None, "brain": None, "readout": None, "members": None})

    def test_empty_path_disables_job(self):
        os.environ["FLY_CONNECTOME_PATH"] = ""
        r = fb.handle_job({"op": "status"})
        self.assertFalse(r["ok"])
        self.assertIn("disabled", r["error"])

    def test_missing_file_is_clean_error(self):
        os.environ["FLY_CONNECTOME_PATH"] = "/nonexistent/connectome.bin.gz"
        fb._state.update({"conn": None, "brain": None, "readout": None, "members": None})
        r = fb.handle_job({"op": "status"})
        self.assertFalse(r["ok"])
        self.assertIn("unavailable", r["error"])

    def test_unset_resolves_to_bundled_file(self):
        os.environ.pop("FLY_CONNECTOME_PATH", None)
        self.assertEqual(fb.connectome_path(), fb.DEFAULT_CONNECTOME)
        self.assertTrue(os.path.isfile(fb.DEFAULT_CONNECTOME), fb.DEFAULT_CONNECTOME)

    def test_status_reports_sizes(self):
        r = fb.handle_job({"op": "status"})
        self.assertTrue(r["ok"], r)
        self.assertEqual((r["output"]["n"], r["output"]["e"]), (16, 10))

    def test_stimulate_returns_counts_and_choice(self):
        r = fb.handle_job({"op": "stimulate", "group": 0, "count": 5, "ticks": 6})
        self.assertTrue(r["ok"], r)
        self.assertIn(r["output"]["choice"], ("left", "right"))
        self.assertGreater(sum(r["output"]["counts"].values()), 0)

    def test_feedback_updates_readout(self):
        r = fb.handle_job({"op": "feedback", "group": 0, "count": 5, "ticks": 6,
                           "action": "left", "reward": 1.0})
        self.assertTrue(r["ok"], r)
        self.assertTrue(r["output"]["feedback"]["applied"])
        self.assertEqual(fb._state["readout"].history[-1]["applied"], True)

    def test_bad_input_is_an_error_not_a_crash(self):
        self.assertFalse(fb.handle_job({"op": "stimulate", "group": 99})["ok"])
        self.assertFalse(fb.handle_job({"op": "feedback", "group": 0, "action": "up", "reward": 1})["ok"])
        self.assertFalse(fb.handle_job({"op": "nope"})["ok"])

    def test_ticks_are_capped(self):
        r = fb.handle_job({"op": "stimulate", "group": 0, "count": 5, "ticks": 10**6})
        self.assertTrue(r["ok"])
        self.assertEqual(fb._state["brain"].ticks, fb.MAX_TICKS)


class RegressionTests(unittest.TestCase):
    """Pin two upstream-port fixes so they cannot silently regress."""

    def _conn(self):
        # 3 neurons. One unrelated synapse 1->2 (the parser rejects an empty graph);
        # it cannot reach neuron 0, so neuron 0 dynamics are isolated.
        return fb.parse_connectome(build_binary(3, [(1, 2, 1.0)], [(0, 0), (0, 0), (0, 0)]))

    def test_refractory_counter_decays_without_input(self):
        # Fixed bug: refractory-only neurons were never visited, so their
        # counter never decayed and they could never fire again.
        brain = fb.FlyBrain(self._conn())
        self.assertIn(0, brain.step({0: 1.5}))      # spike at t0
        self.assertEqual(brain.refr.get(0), brain.refractory_ticks)
        for _ in range(brain.refractory_ticks + 1):  # no input at all
            brain.step(None)
        self.assertNotIn(0, brain.refr)              # counter reached zero and expired
        self.assertIn(0, brain.step({0: 1.5}))       # eligible to fire again

    def test_sustained_stimulus_integrates_across_ticks(self):
        # Fixed bug: run() applied the stimulus only on tick 0. A 0.4 current
        # is sub-threshold once but crosses threshold (1.0) when sustained.
        brain = fb.FlyBrain(self._conn())
        counts = brain.run(5, {0: 0.4})
        self.assertGreaterEqual(counts.get(0, 0), 1, counts)

class DispatchTests(unittest.TestCase):
    """The 'fly' kind is wired into sylvie_agent.JOB_HANDLERS (same result shape)."""

    def test_fly_kind_is_registered_and_returns_shape(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "sylvie_agent_fly_dispatch", os.path.join(os.path.dirname(os.path.abspath(__file__)), "sylvie_agent.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        self.assertIn("fly", mod.JOB_HANDLERS)
        os.environ.pop("FLY_CONNECTOME_PATH", None)  # use the bundled file
        fb._state.update({"conn": None, "brain": None, "readout": None, "members": None})
        r = mod.JOB_HANDLERS["fly"]({"kind": "fly", "op": "status"})
        self.assertEqual(set(r), {"ok", "error", "output", "truncated"})
        self.assertTrue(r["ok"], r)
        self.assertEqual(r["output"]["n"], 139255)


@unittest.skipUnless(os.path.isfile(fb.connectome_path() or "/nonexistent"),
                     "real connectome not present (bundled file or FLY_CONNECTOME_PATH)")
class RealConnectomeTests(unittest.TestCase):
    """Real FlyWire data. Asserts the measured behaviour recorded in agent/fly_data/README.md."""

    @classmethod
    def setUpClass(cls):
        with open(fb.connectome_path(), "rb") as fh:
            cls.conn = fb.parse_connectome(fh.read())
        cls.members = fb.group_members(cls.conn)
        cls.big = max(cls.members, key=lambda g: len(cls.members[g]))

    def test_sizes_match_header(self):
        self.assertEqual(self.conn.n, 139255)
        self.assertEqual(self.conn.e, 2698236)

    def test_upstream_intensity_on_population_propagates(self):
        # Upstream STIM_INTENSITY = 0.15, sustained, on a whole population.
        idx = self.members[self.big]
        counts = fb.FlyBrain(self.conn).run(10, {i: 0.15 for i in idx})
        self.assertGreaterEqual(len(counts), 2, counts)  # reaches other groups

    def test_small_subset_does_not_propagate(self):
        # 50 neurons are too few for the normalised weights (median |w| ~5e-4).
        # This is the stimulus-scale property, not a port error.
        idx = self.members[self.big][:50]
        counts = fb.FlyBrain(self.conn).run(10, {i: 0.15 for i in idx})
        self.assertEqual(set(counts), {self.big}, counts)


class TextEncodingTests(unittest.TestCase):
    """Cycle 129: text -> stimulus -> spike fingerprint, and the stateless learned readout."""

    def setUp(self):
        # Group 0 = 40 neurons, group 1 = 20 (input = group 0), group 2 = 10 (motor-like).
        edges = [(i, 60 + (i % 10), 1.0) for i in range(40)] + [(40 + i, 60 + (i % 10), 1.0) for i in range(20)]
        meta = [(0, 0)] * 40 + [(0, 1)] * 20 + [(1, 2)] * 10
        self.raw = build_binary(70, edges, meta)
        self.conn = fb.parse_connectome(self.raw)
        self.members = fb.group_members(self.conn)

    def test_input_group_is_largest_and_deterministic(self):
        self.assertEqual(fb.input_group(self.members), 0)
        with self.assertRaises(fb.ConnectomeError):
            fb.input_group({})

    def test_stimulus_is_deterministic_and_inside_group(self):
        idx = self.members[0]
        a = fb.text_stimulus("سلام دنیا مغز مگس", idx)
        self.assertEqual(a, fb.text_stimulus("سلام دنیا مغز مگس", idx))
        self.assertTrue(set(a) <= set(idx))
        self.assertGreater(len(a), 0)

    def test_similar_texts_share_neurons_and_different_texts_differ(self):
        idx = self.members[0]
        base = set(fb.text_stimulus("pattern recognition code", idx))
        self.assertEqual(base, set(fb.text_stimulus("code recognition pattern", idx)))  # order-free
        other = set(fb.text_stimulus("cooking pasta tonight", idx))
        self.assertLess(len(base & other), len(base))

    def test_empty_text_gives_no_stimulus(self):
        self.assertEqual(fb.text_stimulus("", self.members[0]), {})
        self.assertEqual(fb.text_stimulus("!!! ...", self.members[0]), {})

    def test_stimulus_is_capped(self):
        long = " ".join("w%d" % i for i in range(500))
        self.assertLessEqual(len(fb.text_stimulus(long, self.members[0])), fb.MAX_STIM)

    def test_fingerprint_is_unit_norm_and_empty_safe(self):
        fp = fb.spike_fingerprint({3: 2, 90: 1})
        self.assertAlmostEqual(sum(v * v for v in fp.values()), 1.0, places=4)
        self.assertEqual(fb.spike_fingerprint({}), {})
        self.assertEqual(fb.cosine({}, fp), 0.0)

    def test_fingerprint_identical_for_same_pattern_and_separates_patterns(self):
        a = fb.spike_fingerprint({5: 1, 9: 2, 77: 1})
        b = fb.spike_fingerprint({77: 1, 5: 1, 9: 2})
        c = fb.spike_fingerprint({100: 1, 200: 1, 300: 1})
        self.assertAlmostEqual(fb.cosine(a, b), 1.0, places=5)
        self.assertLess(fb.cosine(a, c), 0.5)

    def test_actions_validation(self):
        with self.assertRaises(ValueError):
            fb._actions_of({"actions": "code"})
        with self.assertRaises(ValueError):
            fb._actions_of({"actions": [1, 2]})
        self.assertEqual(fb._actions_of({}), ["left", "right"])
        self.assertEqual(fb._actions_of({"actions": ["a", "a", "b"]}), ["a", "b"])

    def test_fp_state_round_trip_and_malformed_fallback(self):
        acts = ["general", "code"]
        st, _ = fb.fp_learn(fb.fp_readout_init(acts), {"5": 0.6, "9": 0.8}, "code", 1.0, acts)
        st2 = fb.fp_readout_from_state(st, acts)
        self.assertAlmostEqual(st2["w"]["code"]["5"], st["w"]["code"]["5"], places=9)
        self.assertEqual(len(st2["examples"]), 1)
        bad = fb.fp_readout_from_state({"w": "garbage", "examples": [[1, 2]]}, acts)
        self.assertEqual(bad["w"], {"general": {}, "code": {}})
        self.assertEqual(bad["examples"], [])

    def test_learning_moves_the_rewarded_action_only(self):
        acts = ["general", "code"]
        fp = {"5": 0.6, "9": 0.8}
        st, rec = fb.fp_learn(fb.fp_readout_init(acts), fp, "code", 1.0, acts)
        self.assertTrue(rec["applied"])
        self.assertGreater(st["w"]["code"]["5"], 0)
        self.assertEqual(st["w"]["general"], {})  # not credited
        self.assertEqual(fb.fp_choose(st, fp, acts), "code")

    def test_rollback_when_replay_accuracy_drops(self):
        acts = ["general", "code"]
        fp = {"1": 1.0}
        st = fb.fp_readout_init(acts)
        for _ in range(3):
            st, rec = fb.fp_learn(st, fp, "code", 1.0, acts)
            self.assertTrue(rec["applied"])
        before_w = {a: dict(row) for a, row in st["w"].items()}
        # A large positive "general" update on the same vector makes the three earlier
        # "code" examples misclassified, so replay accuracy drops and the step is rolled back.
        st2, rec = fb.fp_learn(st, fp, "general", 1.0, acts, lr=50.0, max_drop=0.0)
        self.assertTrue(rec["rolled_back"], rec)
        self.assertFalse(rec["applied"])
        self.assertEqual(st2["w"], before_w)
        self.assertEqual(len(st2["examples"]), 3)
        with self.assertRaises(ValueError):
            fb.fp_learn(fb.fp_readout_init(acts), fp, "security", 1.0, acts)

    def _job_env(self):
        import tempfile
        tmp = tempfile.NamedTemporaryFile(suffix=".bin", delete=False)
        tmp.write(self.raw)
        tmp.close()
        os.environ["FLY_CONNECTOME_PATH"] = tmp.name
        fb._state.update({"conn": None, "brain": None, "readout": None, "members": None})
        self._tmp = tmp.name

    def tearDown(self):
        os.environ.pop("FLY_CONNECTOME_PATH", None)
        if getattr(self, "_tmp", None):
            os.unlink(self._tmp)
        fb._state.update({"conn": None, "brain": None, "readout": None, "members": None})

    def test_encode_job_is_deterministic_and_reports_spikes(self):
        self._job_env()
        acts = ["general", "code"]
        r = fb.handle_job({"op": "encode", "text": "کد امنیت را بررسی کن", "actions": acts})
        self.assertTrue(r["ok"], r)
        out = r["output"]
        self.assertEqual(out["group"], 0)
        self.assertGreater(out["stimNeurons"], 0)
        self.assertGreater(out["spikes"], 0)
        self.assertIn(out["predicted"], acts)
        r2 = fb.handle_job({"op": "encode", "text": "کد امنیت را بررسی کن", "actions": acts})
        self.assertEqual(out["fingerprint"], r2["output"]["fingerprint"])

    def test_learn_job_then_encode_predicts_learned_action(self):
        self._job_env()
        acts = ["general", "code"]
        text = "stack trace debug"
        fp = fb.handle_job({"op": "encode", "text": text, "actions": acts})["output"]["fingerprint"]
        state = None
        for _ in range(5):
            res = fb.handle_job({"op": "learn", "state": state, "fingerprint": fp,
                                 "action": "code", "reward": 1.0, "actions": acts})
            self.assertTrue(res["ok"], res)
            state = res["output"]["state"]
        after = fb.handle_job({"op": "encode", "text": text, "actions": acts, "state": state})
        self.assertEqual(after["output"]["predicted"], "code")

    def test_learn_job_rejects_unknown_action(self):
        self._job_env()
        bad = fb.handle_job({"op": "learn", "state": None, "fingerprint": {"1": 1.0},
                             "action": "security", "reward": 1.0, "actions": ["general", "code"]})
        self.assertFalse(bad["ok"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
