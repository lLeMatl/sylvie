import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/prepare_known_hosts.sh'


class HostKeyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.key = self.root / 'test-key'
        subprocess.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', str(self.key)], check=True)
        public = self.key.with_suffix('.pub').read_text().split()
        self.entry = 'vps.example ' + public[0] + ' ' + public[1] + '\n'
        self.scanned = self.root / 'scanned'
        self.scanned.write_text(self.entry)
        self.pin = subprocess.check_output(['ssh-keygen', '-lf', str(self.key.with_suffix('.pub')), '-E', 'sha256'], text=True).split()[1]
        bin_dir = self.root / 'bin'
        bin_dir.mkdir()
        scan = bin_dir / 'ssh-keyscan'
        scan.write_text('#!/usr/bin/env bash\ntouch "$SCAN_FLAG"\ncat "$SCAN_FILE"\n')
        scan.chmod(0o755)
        self.flag = self.root / 'was-scanned'
        self.env = {**os.environ, 'PATH': str(bin_dir) + ':' + os.environ['PATH'], 'SCAN_FILE': str(self.scanned), 'SCAN_FLAG': str(self.flag), 'RUNNER_TEMP': str(self.root)}
        self.known = self.root / 'known_hosts'

    def tearDown(self): self.tmp.cleanup()

    def run_script(self):
        return subprocess.run(['bash', str(SCRIPT), 'vps.example', str(self.known)], env=self.env, capture_output=True, text=True)

    def test_independently_pinned_fingerprint_accepts_matching_scanned_key(self):
        self.known.write_text(self.pin + '\n')
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.known.read_text(), self.entry)

    def test_mismatch_rejects_scanned_key_without_overwriting_pin(self):
        wrong = self.pin[:-1] + ('A' if self.pin[-1] != 'A' else 'B')
        self.known.write_text(wrong + '\n')
        result = self.run_script()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.known.read_text(), wrong + '\n')

    def test_full_known_hosts_entry_does_not_scan(self):
        self.known.write_text(self.entry)
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.flag.exists())
        self.assertEqual(self.known.read_text(), self.entry)

    def test_scan_for_different_host_is_rejected(self):
        self.known.write_text(self.pin + '\n')
        self.scanned.write_text(self.entry.replace('vps.example ', 'other.example ', 1))
        self.assertNotEqual(self.run_script().returncode, 0)
        self.assertEqual(self.known.read_text(), self.pin + '\n')


if __name__ == '__main__': unittest.main()
