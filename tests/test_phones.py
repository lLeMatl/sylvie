"""Phone book encryption, E.164 normalization, and verification codes."""
import os
import unittest

from sylvie.accounts import vault
from sylvie.accounts.phones import PhoneBook, PhoneError

from .helpers import make_app


class PhoneBookTests(unittest.TestCase):
    def setUp(self):
        os.environ["SYLVIE_VAULT_KEY"] = "test-vault-secret-key-at-least-24-bytes!"
        self.app = make_app(self)
        self.phones = self.app.phones

    def tearDown(self):
        os.environ.pop("SYLVIE_VAULT_KEY", None)

    def test_vault_encrypt_decrypt_and_tamper(self):
        token = vault.encrypt("hello world")
        self.assertTrue(token.startswith("v1."))
        self.assertEqual(vault.decrypt(token), "hello world")
        parts = token.split(".")
        tampered = ".".join(parts[:3] + ["AAAA"] + parts[4:])
        with self.assertRaises(vault.VaultError):
            vault.decrypt(tampered)

    def test_add_masks_and_prevents_duplicates(self):
        rec = self.phones.add("oncall", "+49 170 1234567")
        self.assertEqual(rec["number"], "+491701234567")
        listed = self.phones.list(reveal=False)
        self.assertEqual(listed[0]["number"], "******4567")
        revealed = self.phones.list(reveal=True)
        self.assertEqual(revealed[0]["number"], "+491701234567")
        with self.assertRaises(PhoneError):
            self.phones.add("dupe", "+491701234567")

    def test_invalid_number_rejected(self):
        with self.assertRaises(PhoneError):
            self.phones.add("bad", "not-a-number")

    def test_verification_code_flow(self):
        rec = self.phones.add("owner", "+14155552671")
        pid = rec["id"]
        start = self.phones.start_verification(pid)
        code = start["code"]
        self.assertEqual(len(code), 6)
        # wrong code fails
        self.assertFalse(self.phones.confirm_verification(pid, "000000"))
        # start fresh code since previous code got consumed on failure or key deleted
        start = self.phones.start_verification(pid)
        self.assertTrue(self.phones.confirm_verification(pid, start["code"]))
        item = [p for p in self.phones.list() if p["id"] == pid][0]
        self.assertTrue(item["verified"])


if __name__ == "__main__":
    unittest.main()
