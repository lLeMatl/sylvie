#!/usr/bin/env python3
"""Exercise staged screenshot capture and delivery without network or a real user profile."""
import json
import os
from pathlib import Path
import sys


stage='startup'


def main():
    global stage
    if len(sys.argv) == 2 and sys.argv[1] == 'chromium':
        from browser.launcher import _resolve_executable
        binary = _resolve_executable()
        if not binary:
            raise ValueError('No Chromium')
        print(binary, flush=True)
        return
    if len(sys.argv) != 2 or sys.argv[1] != 'test':
        raise ValueError('Invalid mode')
    stage='import'
    import tools.browser_use_cli as browser
    from browser.launcher import stop_all_browsers
    from gateway.platforms.base import BasePlatformAdapter
    from gateway.run_media_append import _collect_auto_append_media_tags
    from gateway.run_turn_runner import TurnRunner
    from tools.arg_validation import check_tool_args
    from tools.registry import registry
    stage='schema'
    args={'code':'capture_screenshot()', 'session':'screenshot-delivery-probe', 'timeout_s':35, 'deliver_screenshot':True}
    entry=registry.get_entry('browser_exec')
    if not entry or entry.schema['parameters']['properties']['deliver_screenshot']['default'] is not False:
        raise ValueError('Schema')
    refusal, unknown, _ = check_tool_args(entry,args)
    if refusal is not None or unknown:
        raise ValueError('Arguments')
    try:
        stage='capture'
        raw=browser.browser_exec(args['code'],session=args['session'],timeout_s=args['timeout_s'])
        payload=json.loads(raw) if isinstance(raw,str) else raw
        if isinstance(payload,dict) and payload.get('_multimodal') is True:
            tool_content=payload.get('content')
            image_path=(payload.get('meta') or {}).get('screenshot_path')
        elif isinstance(payload,dict):
            tool_content=raw
            image_path=payload.get('screenshot_path')
        else:
            raise ValueError('Capture result')
        stage='image'
        if not isinstance(image_path,str):
            raise ValueError('Missing capture')
        path=Path(image_path).resolve(strict=True)
        root=Path(os.environ['TMPDIR']).resolve(strict=True)
        if not path.is_relative_to(root) or not path.is_file() or path.stat().st_size>10_000_000:
            raise ValueError('Capture outside isolated home')
        with path.open('rb') as stream:
            if stream.read(8)!=b'\x89PNG\r\n\x1a\n':
                raise ValueError('Capture header')
        stage='collector'
        messages=[{'role':'user','content':'Please send a screenshot.'},
                  {'role':'assistant','tool_calls':[{'id':'one','function':{'name':'browser_exec','arguments':json.dumps(args)}}]},
                  {'role':'tool','tool_call_id':'one','content':tool_content}]
        tags,_=_collect_auto_append_media_tags(messages)
        if tags != ['MEDIA:'+image_path]:
            raise ValueError('Delivery tag')
        stage='runner'
        runner=object.__new__(TurnRunner)
        response=runner._append_auto_media_tags('Here is the screenshot.',{'messages':messages},[],set())
        files,clean=BasePlatformAdapter.extract_media(response)
        if files != [(image_path,False)] or clean!='Here is the screenshot.':
            raise ValueError('Delivery extraction')
        stage='privacy'
        messages[1]['tool_calls'][0]['function']['arguments']=json.dumps({'code':args['code']})
        if _collect_auto_append_media_tags(messages)[0]:
            raise ValueError('Intermediate capture leaked')
        print('delivery_preflight=pass',flush=True)
    finally:
        browser.stop_harness_daemons()
        stop_all_browsers()


if __name__=='__main__':
    try:
        main()
    except Exception:
        print('delivery_preflight='+stage,flush=True)
        raise SystemExit(1) from None
