import importlib.util
from pathlib import Path
import unittest

path = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/diagnose_performance.py'
spec = importlib.util.spec_from_file_location('diagnose_performance', path)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class PerformanceTests(unittest.TestCase):
    def test_configuration_reports_only_fixed_categories(self):
        result = mod.classify_config({'model': {'default': 'puta', 'provider': 'custom:private'},
                                      'streaming': {'enabled': True}, 'agent': {'reasoning_effort': 'high'}})
        self.assertEqual(result['model_puta'], 'yes')
        self.assertEqual(result['provider_custom'], 'yes')
        self.assertEqual(result['streaming'], 'enabled')
        self.assertEqual(result['reasoning'], 'high')
        self.assertEqual(result['streaming_section'], 'mapping')
        self.assertEqual(mod.classify_config({'model': 'secret-data'})['model_puta'], 'no')

    def test_latency_and_provider_errors_exclude_telegram_timeout(self):
        logs = 'API call #1: model=puta provider=custom in=5 out=2 total=7 latency=2.4s\nTelegram timed out\nprovider 429 error'
        samples, failures = mod.classify_journal(logs)
        self.assertEqual(samples, [2.4])
        self.assertEqual(failures['provider_timeout'], 0)
        self.assertEqual(failures['rate_limit'], 1)

    def test_recent_file_filter_drops_old_and_unstructured_lines(self):
        from datetime import datetime
        logs = '2026-12-24 08:00:00 old\nprivate data\n2026-12-24 11:00:00 recent\n'
        self.assertEqual(mod.recent_file_lines(logs, datetime(2026, 12, 24, 12)), '2026-12-24 11:00:00 recent')

    def test_intervals_use_final_message_and_ignore_tool_calls(self):
        rows = [('a','user',100,4,0), ('a','assistant',103,5,1), ('a','assistant',112,5,0),
                ('a','user',200,4,0), ('a','assistant',230,5,0), ('b','user',300,3,0)]
        self.assertEqual(mod.message_intervals(rows), [12, 30])

    def test_time_correlations_exclude_overlapping_sessions(self):
        from datetime import datetime
        start = datetime(2026, 12, 24, 12, 0).timestamp()
        rows = [('a', 'user', start, 1, 0), ('a', 'assistant', start + 20, 1, 0),
                ('a', 'user', start + 30, 1, 0), ('a', 'assistant', start + 50, 1, 0),
                ('b', 'user', start + 35, 1, 0), ('b', 'assistant', start + 45, 1, 0)]
        text = '2026-12-24 12:00:15 API call #1: latency=10.0s\n'
        self.assertEqual(mod.correlate_calls(rows, text), [(20, 10, 1)])

    def test_breakdown_groups_only_completed_turns_and_does_not_read_text(self):
        rows = [('a','user',100,4,0), ('a','assistant',112,5,0),
                ('a','user',200,4,0), ('a','assistant',203,0,1),
                ('a','tool',210,20,0), ('a','assistant',230,5,0),
                ('b','user',300,4,0), ('b','assistant',302,0,1),
                ('c','user',400,4,0), ('c','assistant',4010,5,0)]
        self.assertEqual(mod.turn_breakdown(rows), {'direct': [12], 'tools': [30]})


if __name__ == '__main__': unittest.main()
