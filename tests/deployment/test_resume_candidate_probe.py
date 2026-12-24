import contextlib
import importlib.util
import io
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/resume_candidate_probe.py'
spec = importlib.util.spec_from_file_location('resume_candidate_probe', SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ResumeProbeTests(unittest.TestCase):
    def test_only_known_probe_markers_are_emitted_and_live_home_is_untouched(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            target, runid = 'a' * 40, '123'
            stage = home / '.local/share/hermes-relay-candidates' / (target + '-' + runid)
            stage.mkdir(parents=True, mode=0o700)
            stage.parent.chmod(0o700)
            root = stage / 'source/hermes-agent'
            launcher = root / '.hermes/bin/hermes'
            launcher.parent.mkdir(parents=True)
            launcher.write_text('launcher')
            launcher.chmod(0o700)
            probe = root / 'relay_candidate_probe.py'
            probe.write_text('old')
            (stage / 'isolated-home').mkdir()
            key = module.hashlib.sha256(str(root.resolve()).encode()).hexdigest()[:16]
            state = stage / 'source/installs' / key
            state.mkdir(parents=True)
            (state / 'facts.json').write_text('{}')
            original = home / '.hermes/.env'
            original.parent.mkdir()
            original.write_text('do not modify')
            def fake_run(args, **kwargs):
                if args[0] == 'systemctl':
                    return subprocess.CompletedProcess(args, 0, b'', b'')
                return subprocess.CompletedProcess(args, 0, b'private_secret\nprobe_phase=started\ncandidate_synthetic_config=success\ncandidate_real_adapter_getme=success\n', b'')
            output = io.StringIO()
            fake_stdin = type('Input', (), {'buffer': io.BytesIO(b'new probe')})()
            argv = ['probe', target, runid, 'https://hermes-telegram-relay.example.workers.dev']
            with patch.object(module.Path, 'home', return_value=home), patch.object(module.sys, 'argv', argv), \
                 patch.object(module.sys, 'stdin', fake_stdin), patch.object(module.subprocess, 'run', side_effect=fake_run), \
                 contextlib.redirect_stdout(output):
                module.main()
            self.assertNotIn('private_secret', output.getvalue())
            self.assertIn('candidate_real_adapter_getme=success', output.getvalue())
            self.assertEqual(original.read_text(), 'do not modify')
            self.assertEqual(probe.read_bytes(), b'new probe')


if __name__ == '__main__': unittest.main()
