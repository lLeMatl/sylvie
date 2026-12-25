#!/usr/bin/env python3
"""Prepare a Cloudflare Secrets Store placeholder without reading secret values.

Requires an existing staged model Worker. Never overwrites an existing account
secret, never replaces an existing MASTER_ENV binding, and does not print API
responses or tokens. The generated private temporary Wrangler config must be
used with --keep-vars and followed by an authenticated VPS health probe.
"""
import json
import os
from pathlib import Path
import re
import sys
import urllib.error
import urllib.request

BASE = 'https://api.cloudflare.com/client/v4/accounts/'
STORE_SECRET = 'HERMES_MASTER_ENV'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class API:
    def __init__(self, account, token):
        if not re.fullmatch(r'[a-fA-F0-9]{32}', account) or not re.fullmatch(r'[A-Za-z0-9_-]{20,200}', token):
            raise ValueError('Invalid Cloudflare credentials')
        self.origin = BASE + account
        self.token = token
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def call(self, method, path, payload=None):
        body = json.dumps(payload).encode() if payload is not None else None
        request = urllib.request.Request(self.origin + path, method=method, data=body,
            headers={'Authorization': 'Bearer ' + self.token, 'Content-Type': 'application/json',
                     'User-Agent': 'Hermes-Model-Relay/1.0'})
        with self.opener.open(request, timeout=30) as response:
            raw = response.read(1_048_577)
        if len(raw) > 1_048_576:
            raise ValueError('Oversized response')
        result = json.loads(raw)
        if not isinstance(result, dict) or result.get('success') is not True:
            raise ValueError('Cloudflare request failed')
        return result


def items(response):
    values = response.get('result')
    info = response.get('result_info') or {}
    if not isinstance(values, list) or not isinstance(info, dict) or int(info.get('total_pages', 1) or 1) > 1:
        raise ValueError('Ambiguous list')
    return values


def ident(value):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9a-fA-F]{32}', value):
        raise ValueError('Invalid ID')
    return value


def check_bindings(result):
    result = result.get('result')
    bindings = result.get('bindings') if isinstance(result, dict) else None
    if not isinstance(bindings, list):
        raise ValueError('Missing worker bindings')
    names = set()
    for binding in bindings:
        if not isinstance(binding, dict) or not isinstance(binding.get('name'), str):
            raise ValueError('Invalid binding')
        name = binding['name']
        # A deployment with a newly generated config must not overwrite any
        # other type of resource or a binding that another operator created.
        if name == 'MASTER_ENV' or binding.get('type') != 'secret_text':
            raise ValueError('Existing binding requires manual review')
        names.add(name)
    if 'MODEL_RELAY_SECRET' not in names:
        raise ValueError('Missing client secret binding')


def prepare(api):
    check_bindings(api.call('GET', '/workers/scripts/hermes-model-relay/settings'))
    stores = items(api.call('GET', '/secrets_store/stores?per_page=100'))
    if len(stores) > 1:
        raise ValueError('Multiple stores require manual review')
    if stores:
        store = ident(stores[0].get('id'))
        print('master_store=existing', flush=True)
    else:
        result = api.call('POST', '/secrets_store/stores', {'name': 'hermes-model-secrets'}).get('result')
        if not isinstance(result, dict):
            raise ValueError('Invalid create-store response')
        store = ident(result.get('id'))
        print('master_store=created', flush=True)
    path = '/secrets_store/stores/' + store + '/secrets'
    secrets = items(api.call('GET', path + '?per_page=100'))
    found = [item for item in secrets if isinstance(item, dict) and item.get('name') == STORE_SECRET and item.get('status') != 'deleted']
    if len(found) > 1:
        raise ValueError('Ambiguous secret name')
    if found:
        scope = found[0].get('scopes')
        if not isinstance(scope, list) or 'workers' not in scope or found[0].get('status') != 'active':
            raise ValueError('Existing secret is not active for Workers')
        print('master_secret=existing', flush=True)
    else:
        result = api.call('POST', path, [{'name': STORE_SECRET, 'scopes': ['workers'],
                                         'value': '# Paste the master configuration into this secret.',
                                         'comment': 'Hermes model relay master configuration'}])
        created = result.get('result')
        if not isinstance(created, list) or len(created) != 1 or not isinstance(created[0], dict):
            raise ValueError('Invalid create-secret response')
        ident(created[0].get('id'))
        print('master_secret=created_placeholder', flush=True)
    return store


def write_config(store, source, destination):
    if not source.is_absolute() or not source.is_file() or not destination.is_absolute():
        raise ValueError('Invalid config paths')
    data = ('name = "hermes-model-relay"\nmain = ' + json.dumps(str(source)) + '\n'
            'compatibility_date = "2026-12-01"\nworkers_dev = true\nkeep_vars = true\n'
            '[observability]\nenabled = false\n'
            '[[secrets_store_secrets]]\nbinding = "MASTER_ENV"\n'
            'store_id = ' + json.dumps(ident(store)) + '\nsecret_name = "HERMES_MASTER_ENV"\n'
            '[[durable_objects.bindings]]\nname = "UPLOADS"\nclass_name = "HermesUploadSession"\n'
            '[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["HermesUploadSession"]\n')
    fd = os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as output:
        output.write(data)


def main():
    if len(sys.argv) != 3:
        raise ValueError('Invalid invocation')
    api = API(os.environ.get('CLOUDFLARE_ACCOUNT_ID', ''), os.environ.get('CLOUDFLARE_API_TOKEN', ''))
    store = prepare(api)
    write_config(store, Path(sys.argv[1]), Path(sys.argv[2]))
    print('master_config=prepared', flush=True)


if __name__ == '__main__':
    try:
        main()
    except urllib.error.HTTPError as error:
        print('master_http=' + (str(error.code) if error.code in (400, 401, 403, 404, 409, 429, 500, 502, 503) else 'other'), flush=True)
        print('master_setup=failed', flush=True)
        raise SystemExit(1) from None
    except (OSError, ValueError, TypeError, KeyError, UnicodeError, urllib.error.URLError):
        print('master_setup=failed', flush=True)
        raise SystemExit(1) from None
