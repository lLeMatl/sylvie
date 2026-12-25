import hashlib
import os
from pathlib import Path
import sys
import tempfile
import unittest
from contextlib import ExitStack
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'deploy/autodeploy'))
import install_screenshot_delivery as change


class ScreenshotDeliveryInstallTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.home=Path(self.tmp.name)
        self.base=self.home/'.local/share/hermes-screenshot-delivery'
        self.base.mkdir(parents=True,mode=0o700)
        self.root=self.base/'123'
        self.root.mkdir(mode=0o700)
        self.targets=[]
        self.names=[]
        for index,name in enumerate(('gateway/run_media_append.py','gateway/run_turn_runner.py','tools/browser_use_cli.py')):
            old=('def old_%s():\n    return 1\n'%index).encode()
            new=('def new_%s():\n    return 2\n'%index).encode()
            path=self.home/'sylvie/hermes-agent'/name
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(old)
            candidate=self.root/('candidate-'+str(index))
            candidate.write_bytes(new)
            candidate.chmod(0o600)
            self.targets.append((path,old,new))
            self.names.append((name,hashlib.sha256(old).hexdigest(),hashlib.sha256(new).hexdigest()))
        self.stack=ExitStack()
        self.stack.enter_context(patch.dict(os.environ,{'HOME':str(self.home)}))
        self.stack.enter_context(patch.object(change,'__file__',str(self.root/'install_screenshot_delivery.py')))
        self.stack.enter_context(patch.object(sys,'argv',['script','apply','123']))
        self.stack.enter_context(patch.object(change,'TARGETS',tuple(self.names)))
        self.stack.enter_context(patch.object(change.Path,'exists',return_value=True))
        self.stack.enter_context(patch.object(change.bridges,'check_services'))
        self.stack.enter_context(patch.object(change,'idle'))
        self.stack.enter_context(patch.object(change,'restart_eligible',return_value='1234'))
        self.stack.enter_context(patch.object(change.signal,'signal'))
        self.stack.enter_context(patch.object(change.signal,'alarm'))
        self.stack.enter_context(patch.object(change.os,'kill'))
        self.stack.enter_context(patch.object(change.gateway,'request_unit'))
        self.stack.enter_context(patch.object(change.gateway,'wait_state'))
        self.ready=self.stack.enter_context(patch.object(change,'await_new_polling'))
        def command(*args,**kwargs):
            return SimpleNamespace(returncode=0,stdout=(change.BASE+'\n').encode() if args[0]=='git' else b'')
        self.stack.enter_context(patch.object(change.gateway,'command',side_effect=command))

    def tearDown(self):
        self.stack.close()
        self.tmp.cleanup()

    def test_install_commits_after_verified_polling_and_preserves_preimages(self):
        change.main()
        for index,(path,old,new) in enumerate(self.targets):
            self.assertEqual(path.read_bytes(),new)
            self.assertEqual((self.root/'transaction'/f'{index}.old').read_bytes(),old)
        self.assertEqual((self.root/'committed').read_bytes(),b'yes\n')
        self.ready.assert_called_once()

    def test_failed_polling_restores_all_files(self):
        self.ready.side_effect=RuntimeError('unhealthy')
        with self.assertRaises(RuntimeError): change.main()
        for path,old,_ in self.targets: self.assertEqual(path.read_bytes(),old)
        self.assertEqual((self.root/'restored').read_bytes(),b'yes\n')
        self.assertFalse((self.root/'committed').is_file())

    def test_changed_preimage_is_not_overwritten(self):
        path,_,_=self.targets[0]
        path.write_bytes(b'unrelated change')
        with self.assertRaises(ValueError): change.main()
        self.assertEqual(path.read_bytes(),b'unrelated change')
        self.assertFalse((self.root/'started').is_file())


if __name__=='__main__': unittest.main()
