#!/usr/bin/env python3
"""Read-only plan check; never prints account identifiers, tokens or API data."""
import json
import os
import re
import urllib.error
import urllib.request

account=os.environ.get('CLOUDFLARE_ACCOUNT_ID','')
token=os.environ.get('CLOUDFLARE_API_TOKEN','')
result='unknown'
if re.fullmatch(r'[a-fA-F0-9]{32}',account) and re.fullmatch(r'[A-Za-z0-9_-]{20,200}',token):
    try:
        req=urllib.request.Request('https://api.cloudflare.com/client/v4/accounts/'+account+'/subscriptions',headers={'Authorization':'Bearer '+token,'Accept':'application/json'})
        with urllib.request.urlopen(req,timeout=15) as response:
            data=json.load(response)
        if data.get('success') is True and isinstance(data.get('result'),list):
            worker_plans=[]
            for item in data['result']:
                if not isinstance(item,dict): continue
                plan=item.get('rate_plan') or {}
                if not isinstance(plan,dict): continue
                val=str(plan.get('id') or '').lower()
                if val in ('workers_free','workers_paid'):
                    worker_plans.append(val)
            if 'workers_paid' in worker_plans: result='paid'
            elif worker_plans==['workers_free']: result='free'
    except (OSError,ValueError,TypeError,urllib.error.URLError):
        pass
print('cf_workers_plan='+result)
