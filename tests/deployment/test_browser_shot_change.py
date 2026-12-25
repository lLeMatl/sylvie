import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'deploy/autodeploy'))
import configure_browser_shot as change

class BrowserShotChangeTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.home=Path(self.tmp.name)
        relay=self.home/'.config/hermes-model-relay'; (relay/'switches').mkdir(parents=True,mode=0o700); relay.chmod(0o700)
        target=self.home/'sylvie/hermes-agent/tools/browser_use_shot.py'; target.parent.mkdir(parents=True)
        self.old=b'def f():\n    return 1\n'; self.new=b'def f():\n    return 2\n'
        target.write_bytes(self.old); self.target=target
        self.oldfile=self.home/'old'; self.oldfile.write_bytes(self.old)
        self.newfile=self.home/'new'; self.newfile.write_bytes(self.new)
        self.bootstrap=self.home/'probe'; self.bootstrap.write_text('')
        self.env=patch.dict(os.environ,{'HOME':str(self.home)}); self.env.start()
        self.argv=patch.object(sys,'argv',['x','123',str(self.oldfile),str(self.newfile),str(self.bootstrap)]); self.argv.start()
        self.git=patch.object(change.subprocess,'run',return_value=SimpleNamespace(stdout=b'439ff8b46ae8004254e2ff7e5cb8f88befb6ff7e\n')); self.git.start()
    def tearDown(self): self.git.stop(); self.argv.stop(); self.env.stop(); self.tmp.cleanup()
    def test_install_preserves_preimage(self):
        with patch.object(change.bridge,'check_services'),patch.object(change,'test_installed'):
            change.main()
        self.assertEqual(self.target.read_bytes(),self.new)
        txn=self.home/'.config/hermes-model-relay/switches/123/transaction'
        self.assertEqual((txn/'0.old').read_bytes(),self.old)
    def test_failed_probe_restores(self):
        with patch.object(change.bridge,'check_services'),patch.object(change,'test_installed',side_effect=ValueError):
            with self.assertRaises(ValueError): change.main()
        self.assertEqual(self.target.read_bytes(),self.old)
    def test_dirty_target_is_not_overwritten(self):
        self.target.write_bytes(b'different')
        with patch.object(change.bridge,'check_services'),patch.object(change,'test_installed'):
            with self.assertRaises(ValueError): change.main()
        self.assertEqual(self.target.read_bytes(),b'different')

if __name__=='__main__': unittest.main()
