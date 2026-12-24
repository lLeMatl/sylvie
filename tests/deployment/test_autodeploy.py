import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/deploy.sh'
OLD = 'a' * 40
NEW = 'b' * 40


def executable(path, text):
    path.write_text('#!/usr/bin/env bash\nset -e\n' + text)
    path.chmod(0o755)


class DeployTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.home = self.base / 'home'
        self.agent = self.base / 'repo/hermes-agent'
        self.bin = self.base / 'bin'
        for p in [self.home, self.agent / 'scripts', self.bin]: p.mkdir(parents=True)
        (self.agent / 'hermes').touch()
        (self.base / 'head').write_text(OLD)
        (self.base / 'state').write_text('initial')
        (self.base / 'actions').touch()
        executable(self.agent / 'scripts/run-in-hermes-env', '''
while [ "$#" -gt 0 ]; do
  if [ "$1" = --output ]; then printf 'backup' > "$2"; exit 0; fi
  shift
done
exit 1
''')
        executable(self.agent / 'setup-hermes.sh', '[[ ${FAIL_PREP:-0} != 1 ]]\n')
        executable(self.bin / 'sleep', 'exit 0\n')
        executable(self.bin / 'systemctl', '''
if [[ $1 == is-active ]]; then
  [[ $3 == hermes-vps.service ]] || exit 1
  if [[ ${FAIL_HEALTH:-0} == 1 && $(cat "$BASE/state") == started ]]; then exit 1; fi
  exit 0
fi
if [[ $1 == show && $3 == -p && $4 == User ]]; then id -un; exit; fi
if [[ $1 == show && $3 == -p && $4 == WorkingDirectory ]]; then echo "$BASE/repo/hermes-agent"; exit; fi
exit 1
''')
        executable(self.bin / 'sudo', '''
printf '%s\\n' "$*" >> "$BASE/actions"
if [[ $3 == stop ]]; then echo stopped > "$BASE/state"; fi
if [[ $3 == start ]]; then echo started > "$BASE/state"; fi
''')
        executable(self.bin / 'git', '''
if [[ $1 == -C ]]; then shift 2; fi
case "$1 $2" in
  'rev-parse --show-toplevel') echo "$BASE/repo" ;;
  'rev-parse HEAD') cat "$BASE/head" ;;
  'remote get-url') echo https://github.com/lLeMatl/sylvie.git ;;
  'status --porcelain') [[ ${DIRTY:-0} == 1 || ( ${DIRTY_AFTER_MERGE:-0} == 1 && $(cat "$BASE/head") != "$OLD_HEAD" ) ]] && echo '?? local.txt' || true ;;
  'symbolic-ref --quiet') echo main ;;
  'fetch --no-tags') : ;;
  'merge-base --is-ancestor') [[ ${DIVERGED:-0} != 1 ]] ;;
  'merge --ff-only') echo "$3" > "$BASE/head" ;;
  'reset --hard') echo "$3" > "$BASE/head" ;;
  *) echo "unexpected git call" >&2; exit 1 ;;
esac
''')
        self.env = {**os.environ, 'HOME': str(self.home), 'BASE': str(self.base), 'OLD_HEAD': OLD, 'PATH': str(self.bin) + ':' + os.environ['PATH']}

    def tearDown(self): self.tmp.cleanup()

    def run_deploy(self, **extra):
        return subprocess.run(['bash', str(SCRIPT), NEW], env={**self.env, **extra}, text=True, capture_output=True)

    def test_successful_fast_forward(self):
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.base / 'head').read_text().strip(), NEW)
        self.assertEqual((self.base / 'state').read_text().strip(), 'started')
        self.assertEqual(len(list((self.home / '.local/share/hermes-deploy/backups').glob('*.zip'))), 1)

    def test_prestart_failure_restores_previous_code_and_restarts(self):
        result = self.run_deploy(FAIL_PREP='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.base / 'head').read_text().strip(), OLD)
        self.assertEqual((self.base / 'state').read_text().strip(), 'started')

    def test_dirty_rollback_does_not_start_new_code(self):
        result = self.run_deploy(FAIL_PREP='1', DIRTY_AFTER_MERGE='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.base / 'head').read_text().strip(), NEW)
        self.assertEqual((self.base / 'state').read_text().strip(), 'stopped')

    def test_poststart_failure_stops_without_unsafe_database_rollback(self):
        result = self.run_deploy(FAIL_HEALTH='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.base / 'head').read_text().strip(), NEW)
        self.assertEqual((self.base / 'state').read_text().strip(), 'stopped')

    def test_dirty_checkout_is_not_touched(self):
        result = self.run_deploy(DIRTY='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.base / 'actions').read_text(), '')
        self.assertEqual((self.base / 'head').read_text().strip(), OLD)


if __name__ == '__main__': unittest.main()
