#!/usr/bin/env python3
"""Build a temporary Wrangler config from the existing master binding.

Never reads or prints secret values. Refuses unexpected bindings rather than
silently deleting or rebinding them during a later Worker deployment.
"""
import os
from pathlib import Path
import sys
import urllib.error

import prepare_master_store as base


def existing_store(data):
    result = data.get('result') if isinstance(data, dict) else None
    bindings = result.get('bindings') if isinstance(result, dict) else None
    if not isinstance(bindings, list):
        raise ValueError('Missing bindings')
    master, client, names = None, False, set()
    for item in bindings:
        if not isinstance(item, dict) or not isinstance(item.get('name'), str):
            raise ValueError('Invalid binding')
        name = item['name']
        if name in names:
            raise ValueError('Duplicate binding')
        names.add(name)
        if name == 'MASTER_ENV':
            if master is not None or item.get('type') != 'secrets_store_secret' or item.get('secret_name') != base.STORE_SECRET:
                raise ValueError('Unexpected master binding')
            master = base.ident(item.get('store_id'))
        elif name == 'UPLOADS':
            if item.get('type') != 'durable_object_namespace' or item.get('class_name') != 'HermesUploadSession' or item.get('script_name'):
                raise ValueError('Unexpected upload binding')
        elif item.get('type') != 'secret_text':
            raise ValueError('Unexpected resource binding')
        elif name == 'MODEL_RELAY_SECRET':
            client = True
    if master is None or not client:
        raise ValueError('Required binding missing')
    return master


def main():
    if len(sys.argv) != 3:
        raise ValueError('Invalid invocation')
    api = base.API(os.environ.get('CLOUDFLARE_ACCOUNT_ID', ''), os.environ.get('CLOUDFLARE_API_TOKEN', ''))
    store = existing_store(api.call('GET', '/workers/scripts/hermes-model-relay/settings'))
    base.write_config(store, Path(sys.argv[1]), Path(sys.argv[2]))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, UnicodeError, urllib.error.URLError):
        print('Unable to preserve the existing model relay bindings; deployment stopped.', file=sys.stderr)
        raise SystemExit(1) from None
