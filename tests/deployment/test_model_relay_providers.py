import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch

path = Path(__file__).resolve().parents[2] / 'cloudflare/model-relay/probe_providers.py'
spec = importlib.util.spec_from_file_location('probe_providers', path)
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class Response(io.BytesIO):
    def __init__(self, data, kind):
        super().__init__(data)
        self.headers = {'content-type': kind}


class Opener:
    def __init__(self, response):
        self.response = response

    def open(self, request, timeout):
        return self.response


class ProbeTests(unittest.TestCase):
    def test_stream_requires_correct_answer_and_done(self):
        payload = b'data: {"choices":[{"delta":{"content":"113"}}]}\n\ndata: [DONE]\n\n'
        with patch.object(probe.urllib.request, 'build_opener', return_value=Opener(Response(payload, 'text/event-stream'))):
            self.assertRegex(probe.attempt('ahura/puta', 'secret', 'stream'), r'^pass_c1_ms\d+$')
        with patch.object(probe.urllib.request, 'build_opener', return_value=Opener(Response(payload.split(b'data: [DONE]')[0], 'text/event-stream'))):
            self.assertRegex(probe.attempt('ahura/puta', 'secret', 'stream'), r'^fail_c1_ms\d+$')

    def test_tool_checks_function_and_arguments(self):
        response = {'choices': [{'message': {'tool_calls': [{'function': {'name': 'weather', 'arguments': json.dumps({'city': 'تهران'})}}]}}]}
        with patch.object(probe.urllib.request, 'build_opener', return_value=Opener(Response(json.dumps(response).encode(), 'application/json'))):
            self.assertRegex(probe.attempt('ahura/puta', 'secret', 'tool'), r'^pass_ms\d+$')
        response['choices'][0]['message']['tool_calls'][0]['function']['name'] = 'bad'
        with patch.object(probe.urllib.request, 'build_opener', return_value=Opener(Response(json.dumps(response).encode(), 'application/json'))):
            self.assertRegex(probe.attempt('ahura/puta', 'secret', 'tool'), r'^fail_ms\d+$')


if __name__ == '__main__':
    unittest.main()
