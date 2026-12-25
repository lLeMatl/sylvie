#!/usr/bin/env python3
"""Synthetic about:blank screenshot in an isolated Hermes home; never prints image or paths."""
import json
import os
from pathlib import Path
import sys

if len(sys.argv)==2 and sys.argv[1]=='chromium':
    try:
        from browser.launcher import _resolve_executable
        path=_resolve_executable()
        if not path: raise ValueError('Missing browser')
        print(path,flush=True)
    except Exception: raise SystemExit(1) from None
else:
    try:
        import importlib.util
        import tools.browser_use_cli as browser_cli
        from browser.launcher import stop_all_browsers
        if len(sys.argv)==3:
            spec=importlib.util.spec_from_file_location('candidate_screenshot',sys.argv[2])
            candidate=importlib.util.module_from_spec(spec)
            spec.loader.exec_module(candidate)
            browser_cli.harness_command=candidate.harness_command
        try:
            raw=browser_cli.browser_exec('capture_screenshot()',session='hermes-synthetic-probe',timeout_s=35)
            try: result=json.loads(raw) if isinstance(raw,str) else raw
            except (ValueError,TypeError): result={}
            if not isinstance(result,dict): result={}
            meta=result.get('meta') if isinstance(result.get('meta'),dict) else {}
            success=result.get('success') is True or result.get('_multimodal') is True
            path=result.get('screenshot_path') or meta.get('screenshot_path')
            valid=False
            if isinstance(path,str):
                candidate=Path(path).resolve()
                root=Path(os.environ['TMPDIR']).resolve()
                if candidate.is_relative_to(root) and candidate.is_file() and candidate.stat().st_size <= 10_000_000:
                    with candidate.open('rb') as stream: valid=stream.read(8)==b'\x89PNG\r\n\x1a\n'
            print('shot_tool_success='+('yes' if success else 'no'),flush=True)
            print('shot_file_valid='+('yes' if valid else 'no'),flush=True)
            print('shot_result_kind='+('mapping' if isinstance(raw,dict) else 'string' if isinstance(raw,str) else 'other'),flush=True)
            for key in ('success','error','stderr','output','exit_code','meta','_multimodal','screenshot_path'):
                print('shot_has_'+key.lstrip('_')+'='+('yes' if key in result else 'no'),flush=True)
            text=str(raw).lower()[:100000]
            for label,needles in {
                'missing':('not installed','no chromium','not found','missing'),
                'timeout':('timed out','timeout'),
                'launch':('launch','failed to start'),
                'dependency':('dependency','shared librar','module not found','modulenotfounderror'),
                'permission':('permission denied','not permitted','sandbox'),
                'approval':('approval','blocked','not allowed'),
                'python':('nameerror','attributeerror','typeerror','valueerror','keyerror','runtimeerror','traceback'),
                'current_tab':('current tab','no tab','no page','not connected'),
                'harness':('harness','browser-use','browser_exec'),
                'empty':('no output','empty','no result'),
            }.items(): print('shot_error_'+label+'='+('yes' if any(n in text for n in needles) else 'no'),flush=True)
            print('shot_probe=complete',flush=True)
        finally:
            browser_cli.stop_harness_daemons()
            stop_all_browsers()
    except Exception:
        print('shot_probe=failed',flush=True)
        raise SystemExit(1) from None
