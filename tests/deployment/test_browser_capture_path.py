import base64
import contextlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest

PATH=Path(__file__).resolve().parents[2]/'hermes-agent/tools/browser_use_shot.py'
spec=importlib.util.spec_from_file_location('screenshot_helper',PATH)
helper=importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)

class ScreenshotPathTests(unittest.TestCase):
    def test_bare_capture_reports_and_returns_saved_path(self):
        payload=b'\x89PNG\r\n\x1a\nsynthetic'
        with tempfile.TemporaryDirectory() as directory:
            target=Path(directory)/'capture.png'
            def cdp(method,**kwargs):
                self.assertEqual(method,'Page.captureScreenshot')
                return {'data':base64.b64encode(payload).decode()}
            capture=helper.make_capture_screenshot(cdp,lambda:{})
            output=io.StringIO()
            with contextlib.redirect_stdout(output): result=capture(target)
            self.assertEqual(result,str(target))
            self.assertEqual(output.getvalue().strip(),str(target))
            self.assertEqual(target.read_bytes(),payload)
    def test_capture_failure_does_not_report_path(self):
        def fail(*args,**kwargs): raise RuntimeError('synthetic failure')
        capture=helper.make_capture_screenshot(fail,lambda:{})
        output=io.StringIO()
        with contextlib.redirect_stdout(output):
            with self.assertRaises(RuntimeError): capture('/tmp/not-written.png')
        self.assertEqual(output.getvalue(),'')

if __name__=='__main__': unittest.main()
