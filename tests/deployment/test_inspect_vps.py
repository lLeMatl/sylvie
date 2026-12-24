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
            self.assertRegex(run.stdout, r'gateway_process_\d+_cwd=' + __import__('re').escape(str(workdir)) + r'\n')
            self.assertIn('default_home_telegram_token=present', run.stdout)
            self.assertIn('default_home_private_test_target=present', run.stdout)
            self.assertNotIn(token, run.stdout + run.stderr)
            self.assertNotIn(chat_id, run.stdout + run.stderr)
            (home / '.hermes' / '.env').write_text('TELEGRAM_BOT_TOKEN=0:relay\n')
            run = subprocess.run(['bash', str(SCRIPT)], env=env, capture_output=True, text=True, check=True)
            self.assertIn('default_home_telegram_token=placeholder', run.stdout)

    def test_dirty_checkout_reports_counts_without_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / 'home'
            repo = home / 'repo'
            agent = repo / 'hermes-agent'
            launcher = agent / '.hermes/bin/hermes'
            launcher.parent.mkdir(parents=True)
            launcher.write_text('#!/bin/sh\n')
            launcher.chmod(0o755)
            (home / '.hermes').mkdir()
            (repo / '.gitignore').write_text('hermes-agent/.hermes/\n')
            (repo / 'before').write_text('data\n')
            (agent / 'tracked').write_text('old\n')
            def git(*args):
                return subprocess.run(['git', '-C', str(repo), *args], capture_output=True, check=True)
            git('init', '-q')
            git('add', '.')
            git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'test')
            git('remote', 'add', 'origin', 'https://github.com/lLeMatl/sylvie.git')
            git('mv', 'before', 'hermes-agent/renamed')
            (agent / 'tracked').write_text('modified\n')
            secret_filename = 'credential_name_do_not_print'
            (repo / secret_filename).write_text('private')
            bin_dir = home / 'bin'
            bin_dir.mkdir()
            systemctl = bin_dir / 'systemctl'
            systemctl.write_text('''#!/usr/bin/env bash
scope=system
if [[ $1 == --user ]]; then scope=user; shift; fi
if [[ $1 == list-unit-files ]]; then echo 'hermes-gateway.service enabled'; exit; fi
if [[ $1 == is-active ]]; then [[ $scope == user && $3 == hermes-gateway.service ]]; exit; fi
if [[ $1 == show && $4 == WorkingDirectory ]]; then echo "$HOME/.hermes"; exit; fi
if [[ $1 == show && $4 == ExecStart ]]; then echo "{ path=$TEST_LAUNCHER ; argv[]=$TEST_LAUNCHER gateway run ; }"; exit; fi
if [[ $1 == show && $4 == MainPID ]]; then echo 0; exit; fi
exit 1
''')
            systemctl.chmod(0o755)
            env = {**os.environ, 'HOME': str(home), 'PATH': str(bin_dir) + ':' + os.environ['PATH'], 'TEST_LAUNCHER': str(launcher)}
            result = subprocess.run(['bash', str(SCRIPT)], env=env, capture_output=True, text=True, check=True)
            for field in ('clean=no', 'changes_tracked=2', 'changes_untracked=1', 'changes_staged=1', 'changes_agent=2'):
                self.assertIn('unit_user_0_repo_0_' + field, result.stdout)
            self.assertNotIn(secret_filename, result.stdout + result.stderr)
            self.assertNotIn('renamed', result.stdout + result.stderr)
            self.assertNotIn('tracked', result.stdout.replace('changes_tracked', '').replace('changes_untracked', ''))
            self.assertTrue((repo / secret_filename).exists())


if __name__ == '__main__':
    unittest.main()
