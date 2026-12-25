import copy
from pathlib import Path
import sys
import unittest
import yaml

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'deploy/autodeploy'))
import render_model_idle_timeout as render

TOKEN='a'*64
BASE={'model':{'default':'kitani/qwen-27b','provider':'custom','base_url':render.BRIDGE,'api_key':TOKEN},
      'fallback_providers':[{'provider':'custom','model':'puta','base_url':'https://ahura.site/v1','key_env':'OLD_API_KEY'}],
      'settings':{'remain':['unchanged']}}

class IdleTimeoutTests(unittest.TestCase):
    def test_adds_only_primary_model_timeout(self):
        raw=b'# original configuration\n'+yaml.safe_dump(BASE).encode()
        updated=render.render(raw,TOKEN)
        self.assertTrue(updated.startswith(raw))
        expected=copy.deepcopy(BASE)
        expected['providers']={'custom':{'models':{'kitani/qwen-27b':{'stale_timeout_seconds':60}}}}
        self.assertEqual(yaml.safe_load(updated),expected)
    def test_refuses_existing_provider_configuration_and_wrong_routes(self):
        for mutate in ('providers','model','fallback','token','terminator','duplicate'):
            value=copy.deepcopy(BASE); token=TOKEN
            if mutate=='providers': value['providers']={'custom':{'stale_timeout_seconds':120}}
            if mutate=='model': value['model']['base_url']='http://127.0.0.1:18517/v1'
            if mutate=='fallback': value['fallback_providers']=[]
            if mutate=='token': token='b'*64
            raw=yaml.safe_dump(value).encode()
            if mutate=='terminator': raw+=b'...\n'
            if mutate=='duplicate': raw+=b'model: {}\n'
            with self.subTest(mutate=mutate), self.assertRaises(ValueError): render.render(raw,token)

if __name__=='__main__': unittest.main()
