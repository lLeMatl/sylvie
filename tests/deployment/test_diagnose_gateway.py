import contextlib
import importlib.util
import io
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/diagnose_gateway.py'
spec = importlib.util.spec_from_file_location('diagnose_gateway', SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class GatewayDiagnosticsTests(unittest.TestCase):
    def test_classifies_without_returning_messages(self):
        log = ('Connecting to Telegram (attempt 1/8) token=private_secret\n'
               'Failed to connect to Telegram: NetworkError: private_secret\n'
               'Telegram polling error: Conflict getUpdates 409 private_secret\n'
               'Unauthorized user: private_chat_id\n')
        counts = module.classify(log)
        self.assertEqual(counts['connect_attempt'], 1)
        self.assertEqual(counts['connect_failed'], 1)
        self.assertEqual(counts['poll_error'], 1)
        self.assertEqual(counts['unauthorized'], 1)
        self.assertNotIn('private_secret', str(counts))
        self.assertNotIn('private_chat_id', str(counts))

    def test_main_emits_only_fixed_fields_no_logs_or_filenames(self):
        def fake(*args):
            if args[0] == 'systemctl':
                return subprocess.CompletedProcess(args, 0, '', '')
            if args[0] == 'journalctl':
                return subprocess.CompletedProcess(args, 0, 'Failed to connect to Telegram private_secret\n', '')
            return subprocess.CompletedProcess(args, 0, 'private_file_name\0hermes-agent/plugins/platforms/telegram/adapter.py\0', '')
        output = io.StringIO()
        with patch.object(module, 'run', side_effect=fake), contextlib.redirect_stdout(output):
            module.main()
        self.assertIn('gateway_active=yes\n', output.getvalue())
        self.assertIn('journal_connect_failed=1\n', output.getvalue())
        self.assertIn('modified_adapter=yes\n', output.getvalue())
        self.assertIn('modified_network=no\n', output.getvalue())
        self.assertNotIn('private_secret', output.getvalue())
        self.assertNotIn('private_file_name', output.getvalue())


if __name__ == '__main__': unittest.main()
