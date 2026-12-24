import importlib.util
from pathlib import Path
import tempfile
import unittest

path = Path(__file__).resolve().parents[2] / 'deploy/autodeploy/probe_model_stream.py'
spec = importlib.util.spec_from_file_location('probe_model_stream', path)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class ModelStreamTests(unittest.TestCase):
    def test_secret_reference_is_resolved_without_returning_the_name(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            (home / '.hermes').mkdir()
            (home / '.hermes/.env').write_text('KEY_NAME="dummy-value"\n', encoding='utf-8')
            self.assertEqual(mod.resolve_secret('${KEY_NAME}', home), 'dummy-value')
            with self.assertRaises(ValueError): mod.resolve_secret('${KEY_NAME:-leak}', home)
            (home / '.hermes/.env').write_text('KEY_NAME=one\nKEY_NAME=two\n', encoding='utf-8')
            with self.assertRaises(ValueError): mod.resolve_secret('${KEY_NAME}', home)

    def test_extracts_only_text_delta_from_sse(self):
        self.assertEqual(mod.parse_event(b'data: {"choices":[{"delta":{"content":"4"}}]}'), '4')
        self.assertEqual(mod.parse_event(b'data: [DONE]'), '')
        self.assertIsNone(mod.parse_event(b'data: not-json'))
        self.assertIsNone(mod.parse_event(b': comment'))

    def test_never_forwards_credentials_across_redirects(self):
        handler = mod.NoRedirect()
        self.assertIsNone(handler.redirect_request(None, None, 302, '', {}, 'https://other.example'))

if __name__ == '__main__': unittest.main()
