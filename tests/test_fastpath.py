"""Rust fast path contract: the Python fallback is the reference implementation.

If rust/sylvie-fast has been compiled (SYLVIE_FAST_LIB or a conventional build path),
the same expectations must hold for the Rust backend too — the tests run against
whatever BACKEND is active.
"""
import unittest

from sylvie import fastpath
from sylvie.memory.manager import terms as memory_terms


class FastPathTests(unittest.TestCase):
    def test_normalize_matches_reference(self):
        cases = {
            "كتابُة": "کتاب ه",
            "۱۲۳": "123",
            "سلامـ": "سلام",
            "روی\u200cخط": "روی خط",
            "HelloWorld_x": "hello world x",
            "GETUser2ID": "getuser2 id",
            "سلام": "سلام",
        }
        for raw, expected in cases.items():
            self.assertEqual(fastpath.normalize(raw), expected, msg=raw)

    def test_terms_match_reference(self):
        self.assertEqual(fastpath.terms("the Quick-brown_fox ۱۲ از تو"),
                         ["quick", "brown", "fox", "12", "تو"])
        self.assertEqual(fastpath.terms("a of the"), [])
        self.assertEqual(fastpath.terms("PaymentService timeout=30s"),
                         ["payment", "service", "timeout", "30s"])

    def test_cosine_match_reference(self):
        self.assertAlmostEqual(fastpath.cosine([1.0, 2.0], [2.0, 4.0]), 1.0)
        self.assertAlmostEqual(fastpath.cosine([1.0, 0.0], [0.0, 1.0]), 0.0)
        self.assertAlmostEqual(fastpath.cosine([], []), 0.0)
        # Length mismatch scores 0.0 on BOTH backends (the Python fallback used to
        # truncate via zip and return a prefix score, diverging from Rust).
        self.assertEqual(fastpath.cosine([1.0, 0.0], [1.0]), 0.0)
        self.assertEqual(fastpath.cosine([1.0, 2.0], [1.0, 2.0, 3.0]), 0.0)

    def test_memory_manager_uses_fastpath(self):
        self.assertEqual(memory_terms("سلام دنیا SSOUser"), fastpath.terms("سلام دنیا SSOUser"))

    def test_backend_is_declared(self):
        self.assertIn(fastpath.BACKEND, ("python", "rust"))


if __name__ == "__main__":
    unittest.main()
