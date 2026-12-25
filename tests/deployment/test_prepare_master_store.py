import importlib.util
from pathlib import Path
import tempfile
import unittest
import sys

path = Path(__file__).resolve().parents[2] / 'cloudflare/model-relay/prepare_master_store.py'
spec = importlib.util.spec_from_file_location('prepare_master_store', path)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
sys.path.insert(0, str(path.parent))
bound_spec = importlib.util.spec_from_file_location('build_bound_config', path.parent / 'build_bound_config.py')
bound = importlib.util.module_from_spec(bound_spec)
bound_spec.loader.exec_module(bound)
STORE = 'a' * 32
SECRET = 'b' * 32


class FakeAPI:
    def __init__(self, stores=None, secrets=None, bindings=None):
        self.calls = []
        self.stores = stores if stores is not None else [{'id': STORE}]
        self.secrets = secrets if secrets is not None else []
        self.bindings = bindings if bindings is not None else [{'name': 'MODEL_RELAY_SECRET', 'type': 'secret_text'}]

    def call(self, method, path, payload=None):
        self.calls.append((method, path, payload))
        if path.endswith('/settings'):
            return {'result': {'bindings': self.bindings}}
        if path.startswith('/secrets_store/stores?'):
            return {'result': self.stores}
        if path.endswith('/secrets?per_page=100'):
            return {'result': self.secrets}
        if path.endswith('/secrets') and method == 'POST':
            return {'result': [{'id': SECRET}]}
        if path == '/secrets_store/stores' and method == 'POST':
            return {'result': {'id': STORE}}
        raise AssertionError(path)


class MasterStoreTests(unittest.TestCase):
    def test_creates_only_placeholder(self):
        api = FakeAPI()
        self.assertEqual(mod.prepare(api), STORE)
        post = [call for call in api.calls if call[0] == 'POST']
        self.assertEqual(len(post), 1)
        self.assertEqual(post[0][2][0]['name'], 'HERMES_MASTER_ENV')
        self.assertEqual(post[0][2][0]['scopes'], ['workers'])
        self.assertTrue(post[0][2][0]['value'].startswith('#'))

    def test_existing_user_secret_is_never_overwritten(self):
        api = FakeAPI(secrets=[{'name': 'HERMES_MASTER_ENV', 'status': 'active', 'scopes': ['workers']}])
        self.assertEqual(mod.prepare(api), STORE)
        self.assertFalse(any(call[0] != 'GET' for call in api.calls))

    def test_existing_binding_refuses_before_any_write(self):
        api = FakeAPI(bindings=[{'name': 'MODEL_RELAY_SECRET', 'type': 'secret_text'},
                                {'name': 'MASTER_ENV', 'type': 'secrets_store_secret'}])
        with self.assertRaises(ValueError):
            mod.prepare(api)
        self.assertEqual(len(api.calls), 1)

    def test_multiple_stores_are_not_guessed(self):
        api = FakeAPI(stores=[{'id': STORE}, {'id': SECRET}])
        with self.assertRaises(ValueError):
            mod.prepare(api)
        self.assertFalse(any(call[0] != 'GET' for call in api.calls))

    def test_redeploy_requires_the_expected_binding_and_refuses_other_resources(self):
        master = {'name': 'MASTER_ENV', 'type': 'secrets_store_secret', 'secret_name': 'HERMES_MASTER_ENV', 'store_id': STORE}
        client = {'name': 'MODEL_RELAY_SECRET', 'type': 'secret_text'}
        self.assertEqual(bound.existing_store({'result': {'bindings': [client, master]}}), STORE)
        with self.assertRaises(ValueError):
            bound.existing_store({'result': {'bindings': [client]}})
        with self.assertRaises(ValueError):
            bound.existing_store({'result': {'bindings': [client, {**master, 'secret_name': 'OTHER'}]}})
        upload = {'name': 'UPLOADS', 'type': 'durable_object_namespace', 'class_name': 'HermesUploadSession'}
        self.assertEqual(bound.existing_store({'result': {'bindings': [client, master, upload]}}), STORE)
        with self.assertRaises(ValueError):
            bound.existing_store({'result': {'bindings': [client, master, {**upload, 'class_name': 'Other'}]}})
        with self.assertRaises(ValueError):
            bound.existing_store({'result': {'bindings': [client, master, {'name': 'UPLOADS', 'type': 'secret_text'}]}})
        with self.assertRaises(ValueError):
            bound.existing_store({'result': {'bindings': [client, master, {'name': 'DB', 'type': 'd1'}]}})

    def test_temporary_wrangler_config_is_private_and_preserves_bindings(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            src = root / 'worker.js'
            src.write_text('', encoding='utf-8')
            config = root / 'wrangler.toml'
            mod.write_config(STORE, src, config)
            text = config.read_text(encoding='utf-8')
            self.assertIn('keep_vars = true', text)
            self.assertIn('binding = "MASTER_ENV"', text)
            self.assertIn('class_name = "HermesUploadSession"', text)
            self.assertIn('new_sqlite_classes = ["HermesUploadSession"]', text)
            self.assertEqual(config.stat().st_mode & 0o777, 0o600)
            with self.assertRaises(FileExistsError):
                mod.write_config(STORE, src, config)


if __name__ == '__main__':
    unittest.main()
