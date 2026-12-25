import importlib.util
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2] / 'deploy/autodeploy'
sys.path.insert(0, str(ROOT))
spec = importlib.util.spec_from_file_location('live_relay_cutover', ROOT / 'live_relay_cutover.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class CutoverTests(unittest.TestCase):
    def test_preserves_other_configuration_and_replaces_one_token(self):
        original = b'# config\nOTHER="thing here"\nexport TELEGRAM_BOT_TOKEN="123:token"\nEND=value'
        result = mod.render_env(original, mod.ORIGIN, 'x' * 48)
        self.assertIn(b'OTHER="thing here"\n', result)
        self.assertIn(b'TELEGRAM_BOT_TOKEN=0:relay\n', result)
        self.assertNotIn(b'123:token', result)
        self.assertIn(b'END=value\nHERMES_TELEGRAM_RELAY_URL=', result)

    def test_rejects_ambiguous_or_multiline_values(self):
        for raw in (b'TELEGRAM_BOT_TOKEN=1:a\nTELEGRAM_BOT_TOKEN=2:b\n',
                    b'OTHER="multi\nTELEGRAM_BOT_TOKEN=1:a\nend"\n',
                    b'TELEGRAM_BOT_TOKEN=0:relay\n',
                    b'TELEGRAM_BOT_TOKEN=1:a\nHERMES_TELEGRAM_RELAY_URL=https://example\n'):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                mod.render_env(raw, mod.ORIGIN, 'x' * 48)

    def test_waits_for_no_process_before_stop_completes(self):
        with patch.object(mod, 'unit_props', side_effect=[('deactivating', '44'), ('inactive', '0')]), \
             patch.object(mod.time, 'sleep'):
            mod.wait_state('inactive', 10)

    def test_recovery_stops_before_restoring_and_then_restarts(self):
        events = []
        with patch.object(mod, 'marker', side_effect=[False, False, True]), \
             patch.object(mod, 'request_unit', side_effect=lambda action: events.append(action)), \
             patch.object(mod, 'wait_state', side_effect=lambda state, _: events.append(state)), \
             patch.object(mod.files, 'restore', side_effect=lambda _: events.append('restore')), \
             patch.object(mod, 'mark', side_effect=lambda *_: events.append('mark')):
            self.assertEqual(mod.recover(Path('/unused')), 'restored')
        self.assertEqual(events, ['stop', 'inactive', 'restore', 'start', 'active', 'mark'])

    def test_watchdog_does_not_restart_after_commit(self):
        with patch.object(mod, 'marker', side_effect=[True]), patch.object(mod, 'request_unit') as request:
            self.assertEqual(mod.recover(Path('/unused')), 'already_finished')
            request.assert_not_called()


if __name__ == '__main__': unittest.main()
