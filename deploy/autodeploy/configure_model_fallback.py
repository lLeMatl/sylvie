#!/usr/bin/env python3
"""Install one tested model fallback without restarting the running gateway.

This is a one-off operator tool. It preserves every existing YAML setting,
stores private pre/post images, and fails closed on concurrent edits. It does
not touch databases, project checkout, the Telegram relay, or the primary model.
The private gateway config stores the relay client credential (not provider
keys); a normal gateway turn reloads the fallback chain from the config file.
"""
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import urllib.request

import yaml
import transaction_files as files

MODEL = 'infercom/gpt-oss-120b'
ORIGIN = 'https://hermes-model-relay.altiora-ir.workers.dev/v1'


class UniqueLoader(yaml.SafeLoader):
    pass


def unique_mapping(loader, node, deep=False):
    mapping = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        if key in mapping:
            raise ValueError('Duplicate YAML key')
        mapping[key] = loader.construct_object(value_node, deep=deep)
    return mapping


UniqueLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, unique_mapping)


def load_config(raw):
    parsed = yaml.load(raw.decode('utf-8'), Loader=UniqueLoader)
    if not isinstance(parsed, dict):
        raise ValueError('Invalid config')
    return parsed


def render(raw, secret):
    if not re.fullmatch(r'[a-f0-9]{64}', secret):
        raise ValueError('Invalid relay credential')
    old = load_config(raw)
    model = old.get('model')
    if not isinstance(model, dict) or model.get('provider') != 'custom':
        raise ValueError('Unexpected primary provider')
    if str(model.get('base_url') or model.get('api_base') or '').rstrip('/') != 'https://ahura.site/v1':
        raise ValueError('Unexpected primary endpoint')
    if str(model.get('default') or model.get('name') or model.get('model') or '') != 'puta':
        raise ValueError('Unexpected primary model')
    for key in ('fallback_providers', 'fallback_model'):
        if key in old or key in model:
            raise ValueError('Existing fallback must be reviewed')
    text = raw.decode('utf-8')
    if text and not text.endswith('\n'):
        text += '\n'
    text += ("\nfallback_providers:\n  - provider: custom\n    model: " + MODEL +
             "\n    base_url: " + ORIGIN + "\n    api_key: '" + secret + "'\n")
    result = text.encode('utf-8')
    expected = dict(old)
    expected['fallback_providers'] = [{'provider': 'custom', 'model': MODEL, 'base_url': ORIGIN, 'api_key': secret}]
    if load_config(result) != expected:
        raise ValueError('Config preservation failed')
    return result


def read_secret(path):
    raw, _ = files._read_file(path, private=True)
    if len(raw) != 64:
        raise ValueError('Invalid secret file')
    secret = raw.decode('ascii')
    if not re.fullmatch(r'[a-f0-9]{64}', secret):
        raise ValueError('Invalid relay secret')
    return secret


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def relay_check(secret):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    request = urllib.request.Request(ORIGIN + '/models', headers={'Authorization': 'Bearer ' + secret,
                                     'User-Agent': 'Hermes-Model-Relay/1.0'})
    with opener.open(request, timeout=20) as response:
        data = response.read(32769)
        if len(data) > 32768:
            raise ValueError('Catalog too large')
        result = json.loads(data)
    if result.get('object') != 'list' or not any(isinstance(item, dict) and item.get('id') == MODEL for item in result.get('data', [])):
        raise ValueError('Fallback unavailable')


def active():
    runtime = '/run/user/' + str(os.getuid())
    env = dict(os.environ, XDG_RUNTIME_DIR=runtime, DBUS_SESSION_BUS_ADDRESS='unix:path=' + runtime + '/bus')
    return subprocess.run(['systemctl', '--user', 'is-active', '--quiet', 'hermes-gateway.service'], env=env,
                          capture_output=True, timeout=15).returncode == 0


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r'[1-9][0-9]{0,19}', sys.argv[1]):
        raise ValueError('Invalid invocation')
    home = Path.home().resolve()
    root = home / '.local/share/hermes-model-fallback' / sys.argv[1]
    if Path(__file__).resolve() != root / 'configure_model_fallback.py':
        raise ValueError('Unexpected operator path')
    files._private_dir(root)
    lock = os.open(root / 'lock', os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not active():
            raise ValueError('Gateway inactive')
        secret = read_secret(home / '.config/hermes-model-relay/client-secret')
        relay_check(secret)
        print('fallback_preflight=pass', flush=True)
        config_path = home / '.hermes/config.yaml'
        original, _ = files._read_file(config_path, private=True)
        updated = render(original, secret)
        files.prepare(root / 'transaction', [(config_path, updated)])
        try:
            # Even if publication fails after rename (e.g. directory fsync),
            # restoration must check both the preimage and postimage.
            files.install(root / 'transaction')
            files.verify_installed(root / 'transaction')
            current, _ = files._read_file(config_path, private=True)
            parsed = load_config(current)
            entry = parsed['fallback_providers']
            if len(entry) != 1 or entry[0]['api_key'] != secret or not active():
                raise ValueError('Verification failed')
            relay_check(secret)
            files._write_new(root / 'committed', b'yes\n', 0o600)
            files._sync_dir(root)
            print('fallback_config=installed', flush=True)
            print('fallback_gateway=active', flush=True)
            print('fallback_primary=unchanged', flush=True)
        except Exception:
            try:
                files.restore(root / 'transaction')
                print('fallback_rollback=restored', flush=True)
            except Exception:
                print('fallback_rollback=failed', flush=True)
            raise
    finally:
        os.close(lock)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('fallback_change=failed', flush=True)
        raise SystemExit(1) from None
