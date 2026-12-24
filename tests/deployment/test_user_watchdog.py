import contextlib
import importlib.util
import io
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/probe_user_watchdog.py'
spec = importlib.util.spec_from_file_location('user_watchdog_probe', SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class WatchdogProbeTests(unittest.TestCase):
    def run_probe(self, fail_timer=False):
        commands = []
        stopped = False
        def fake(*args):
            nonlocal stopped
            commands.append(args)
            if 'show' in args:
                return subprocess.CompletedProcess(args, 0, 'not-found\n', '')
            if 'stop' in args:
                stopped = True
            if args[0] == 'systemd-run' and any(x.startswith('--on-active=') for x in args) and fail_timer:
                return subprocess.CompletedProcess(args, 1, '', 'secret')
            if 'is-active' in args and args[-1].endswith('.timer') and stopped:
                return subprocess.CompletedProcess(args, 3, '', '')
            return subprocess.CompletedProcess(args, 0, '', '')
        out = io.StringIO()
        with patch.object(mod.sys, 'argv', ['probe', '123']), patch.object(mod.Path, 'exists', return_value=True), \
             patch.object(mod, 'command', side_effect=fake), contextlib.redirect_stdout(out):
            if fail_timer:
                with self.assertRaises(ValueError): mod.main()
            else:
                mod.main()
        return commands, out.getvalue()

    def test_noop_timer_is_stopped_and_gateway_never_stopped(self):
        commands, output = self.run_probe()
        self.assertIn('transient_service=success', output)
        self.assertIn('transient_timer=stopped', output)
        self.assertIn('original_gateway_still_active=yes', output)
        self.assertFalse(any('stop' in command and 'hermes-gateway.service' in command for command in commands))

    def test_failed_schedule_still_attempts_cleanup_without_leaking_error(self):
        commands, output = self.run_probe(fail_timer=True)
        self.assertTrue(any('stop' in command and command[-1].endswith('.timer') for command in commands))
        self.assertNotIn('secret', output)


if __name__ == '__main__': unittest.main()
