import copy
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/'deploy/autodeploy'))
import render_autonomous_approval as render
import render_capability_config as prior
import configure_autonomous_approval as change


def base():
    return {'model': {'default':'example', 'secret':'unchanged'},
            'platform_toolsets': {'telegram': prior.TELEGRAM_TOOLSETS},
            'approvals': copy.deepcopy(prior.APPROVALS), 'other': ['retained']}


class AutonomousApprovalTests(unittest.TestCase):
    def test_render_only_replaces_exact_approval_policy(self):
        original=base()
        raw=b'# retained\n'+yaml.safe_dump(original,sort_keys=False).encode()
        updated=render.render(raw)
        expected=copy.deepcopy(original)
        expected['approvals']['mode']='off'
        expected['approvals']['tools']={}
        self.assertEqual(yaml.safe_load(updated),expected)
        self.assertTrue(updated.startswith(b'# retained\n'))
        for key in ('cron_mode','single_query_mode','unattended_mode'):
            self.assertEqual(expected['approvals'][key],'deny')

    def test_render_rejects_unexpected_config(self):
        for mutation in ('policy','tools','platform','duplicate'):
            with self.subTest(mutation=mutation):
                config=base()
                if mutation=='policy': config['approvals']['mode']='smart'
                if mutation=='tools': config['approvals']['tools']['custom']='deny'
                if mutation=='platform': config['platform_toolsets']['telegram']=[]
                raw=yaml.safe_dump(config).encode()
                if mutation=='duplicate': raw+=b'approvals: {}\n'
                with self.assertRaises(ValueError): render.render(raw)

    def test_transaction(self):
        for outcome in ('preflight','install','rollback'):
            with self.subTest(outcome=outcome), tempfile.TemporaryDirectory() as name:
                home=Path(name); relay=home/'.config/hermes-model-relay'; (relay/'switches').mkdir(parents=True)
                relay.chmod(0o700); (relay/'switches').chmod(0o700); (home/'.hermes').mkdir(mode=0o700)
                path=home/'.hermes/config.yaml'; original=yaml.safe_dump(base()).encode()
                path.write_bytes(original); path.chmod(0o600)
                mode='preflight' if outcome=='preflight' else 'install'
                fail=[None,ValueError('failure')] if outcome=='rollback' else None
                with patch.dict(os.environ,{'HOME':name}), patch.object(sys,'argv',['test','123',mode]), \
                     patch.object(change.bridges,'check_services'), patch.object(change,'probe',side_effect=fail):
                    if outcome=='rollback':
                        with self.assertRaises(ValueError): change.main()
                    else: change.main()
                if outcome in ('preflight','rollback'): self.assertEqual(path.read_bytes(),original)
                else:
                    self.assertEqual(yaml.safe_load(path.read_bytes())['approvals']['mode'],'off')
                    txn=relay/'switches/123/transaction/0.old'
                    self.assertEqual(txn.read_bytes(),original)
                    self.assertEqual(txn.stat().st_mode & 0o777,0o600)


if __name__=='__main__': unittest.main()
