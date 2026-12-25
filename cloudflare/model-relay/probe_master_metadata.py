#!/usr/bin/env python3
"""Report only account-secret metadata for the model relay's current binding."""
import os
import sys
import urllib.error
import build_bound_config
import prepare_master_store as common


def main():
    api = common.API(os.environ.get('CLOUDFLARE_ACCOUNT_ID', ''), os.environ.get('CLOUDFLARE_API_TOKEN', ''))
    store = build_bound_config.existing_store(api.call('GET', '/workers/scripts/hermes-model-relay/settings'))
    secrets = common.items(api.call('GET', '/secrets_store/stores/' + store + '/secrets?per_page=100'))
    matches = [s for s in secrets if isinstance(s, dict) and s.get('name') == common.STORE_SECRET and s.get('status') != 'deleted']
    if len(matches) != 1:
        raise ValueError('Secret missing or ambiguous')
    item = matches[0]
    created, modified = item.get('created'), item.get('modified')
    changed = 'unknown' if not isinstance(created, str) or not isinstance(modified, str) else 'no' if created == modified else 'yes'
    scope = item.get('scopes')
    scope_state = 'workers' if isinstance(scope, list) and 'workers' in scope else 'inherited' if scope is None else 'other'
    status = item.get('status') if item.get('status') in ('active', 'pending') else 'other'
    print('metadata_binding=present metadata_status=' + status + ' metadata_scope=' + scope_state + ' metadata_modified_since_creation=' + changed)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, UnicodeError, urllib.error.URLError):
        print('metadata_probe=failed')
        raise SystemExit(1) from None
