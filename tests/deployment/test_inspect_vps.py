import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/inspect.sh'


class InspectTests(unittest.TestCase):
    def test_read_only_metadata_redacts_bot_token(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home, bin_dir, workdir = root / 'home', root / 'bin', root / 'repo' / 'hermes-agent'
            for p in (home / '.hermes', bin_dir, workdir):
                p.mkdir(parents=True)
            token = '123456:example_fake_token'
            chat_id = '314159265'
            (home / '.hermes' / '.env').write_text('TELEGRAM_BOT_TOKEN=' + token + '\nTELEGRAM_HOME_CHANNEL=' + chat_id + '\nTELEGRAM_ALLOWED_USERS=' + chat_id + '\n')
            systemctl = bin_dir / 'systemctl'
            systemctl.write_text('''#!/usr/bin/env bash
scope=system
if [[ $1 == --user ]]; then scope=user; shift; fi
if [[ $1 == list-unit-files ]]; then echo 'hermes-gateway.service disabled enabled'; exit; fi
if [[ $1 == is-active ]]; then [[ $3 == hermes-vps.service || ( $scope == user && $3 == hermes-gateway.service ) ]]; exit; fi
if [[ $1 == show && $4 == User ]]; then echo hermes; exit; fi
if [[ $1 == show && $4 == WorkingDirectory ]]; then echo "$TEST_WORKDIR"; exit; fi
if [[ $1 == show && $4 == FragmentPath ]]; then echo "$HOME/.config/systemd/user/hermes-gateway.service"; exit; fi
if [[ $1 == show && $4 == MainPID ]]; then echo "${TEST_PID:-0}"; exit; fi
exit 1
''')
            git = bin_dir / 'git'
            git.write_text('''#!/usr/bin/env bash
shift 2
case "$1 $2" in
 'rev-parse --show-toplevel') dirname "$TEST_WORKDIR" ;;
 'rev-parse HEAD') printf 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\\n' ;;
 'symbolic-ref --quiet') echo main ;;
 'remote get-url') echo https://github.com/lLeMatl/sylvie.git ;;
 'status --porcelain') : ;;
 *) exit 1 ;;
esac
''')
            for p in (systemctl, git):
                p.chmod(0o755)
            env = {**os.environ, 'HOME': str(home), 'PATH': str(bin_dir) + ':' + os.environ['PATH'], 'TEST_WORKDIR': str(workdir)}
            executable = home / 'hermes'
            executable.touch()
            process = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)', str(executable), 'gateway', token], cwd=workdir)
            env['TEST_PID'] = str(process.pid)
            try:
                run = subprocess.run(['bash', str(SCRIPT)], env=env, capture_output=True, text=True, check=True)
            finally:
                process.terminate()
                process.wait(timeout=5)
            self.assertIn('hermes_vps_active=yes', run.stdout)
            self.assertIn('hermes_gateway_active=no', run.stdout)
            self.assertIn('hermes_vps_expected_origin=yes', run.stdout)
            self.assertIn('hermes_vps_checkout_clean=yes', run.stdout)
            self.assertIn('unit_system_count=1', run.stdout)
            self.assertIn('unit_system_0=hermes-gateway.service', run.stdout)
            self.assertIn('unit_user_0_active=yes', run.stdout)
            self.assertIn('unit_user_0_candidate_0=' + str(executable), run.stdout)
            self.assertIn('gateway_process_0_cwd=' + str(workdir), run.stdout)
            self.assertIn('default_home_telegram_token=present', run.stdout)
            self.assertIn('default_home_private_test_target=present', run.stdout)
            self.assertNotIn(token, run.stdout + run.stderr)
            self.assertNotIn(chat_id, run.stdout + run.stderr)
            (home / '.hermes' / '.env').write_text('TELEGRAM_BOT_TOKEN=0:relay\n')
            run = subprocess.run(['bash', str(SCRIPT)], env=env, capture_output=True, text=True, check=True)
            self.assertIn('default_home_telegram_token=placeholder', run.stdout)


if __name__ == '__main__':
    unittest.main()
