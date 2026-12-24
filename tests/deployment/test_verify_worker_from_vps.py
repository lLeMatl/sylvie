import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / 'deploy/autodeploy/verify_worker_from_vps.sh'
GOOD = ('vps_health_http=200\nvps_unauthenticated_ready_http=401\n'
        'vps_authenticated_ready_http=200\nvps_relay_getme_http=200\nvps_relay_getme_ok=1\n')


class VerifyWorkerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        key = self.root / 'key'
        subprocess.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', str(key)], check=True)
        algo, public, *_ = key.with_suffix('.pub').read_text().split()
        bindir = self.root / 'bin'
        bindir.mkdir()
        ssh = bindir / 'ssh'
        ssh.write_text('#!/usr/bin/env bash\ncat >/dev/null\ncat "$FAKE_REPORT"\n')
        ssh.chmod(0o755)
        curl = bindir / 'curl'
        curl.write_text('#!/usr/bin/env bash\nwhile [[ $# -gt 0 ]]; do if [[ "$1" == --output ]]; then out=$2; shift 2; else shift; fi; done\ncat >/dev/null\ncat "$FAKE_SUBDOMAIN" > "$out"\n')
        curl.chmod(0o755)
        self.subdomain = self.root / 'subdomain.json'
        self.subdomain.write_text('{"success":true,"result":{"subdomain":"example"}}')
        self.report = self.root / 'report'
        self.report.write_text(GOOD)
        self.env = {**os.environ, 'RUNNER_TEMP': str(self.root), 'PATH': str(bindir) + ':' + os.environ['PATH'],
                    'VPS_HOST': 'vps.example', 'VPS_USER': 'service', 'VPS_SSH_KEY': 'sensitive_key',
                    'VPS_KNOWN_HOSTS': f'vps.example {algo} {public}',
                    'CLOUDFLARE_ACCOUNT_ID': 'a' * 32, 'CLOUDFLARE_API_TOKEN': 't' * 32,
                    'FAKE_SUBDOMAIN': str(self.subdomain), 'FAKE_REPORT': str(self.report)}

    def tearDown(self): self.temp.cleanup()

    def run_gate(self):
        return subprocess.run(['bash', str(SCRIPT)], env=self.env, cwd=ROOT, capture_output=True, text=True)

    def test_fixed_success_and_cleanup(self):
        result = self.run_gate()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn('sensitive_key', result.stdout + result.stderr)
        self.assertEqual(list(self.root.glob('worker-gate.*')), [])

    def test_wrong_status_extra_output_and_untrusted_origin_fail_closed(self):
        for report in (GOOD.replace('ready_http=200', 'ready_http=401'), GOOD + 'secret=oops\n', ''):
            self.report.write_text(report)
            result = self.run_gate()
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn('secret=oops', result.stdout + result.stderr)
        self.report.write_text(GOOD)
        for payload in ('{"success":true,"result":{"subdomain":"evil.example/escape"}}',
                        '{"success":false,"result":{"subdomain":"example"}}', '{}'):
            self.subdomain.write_text(payload)
            self.assertNotEqual(self.run_gate().returncode, 0)


if __name__ == '__main__': unittest.main()
