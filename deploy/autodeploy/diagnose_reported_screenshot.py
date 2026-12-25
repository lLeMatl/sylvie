#!/usr/bin/env python3
"""Read-only, content-free checks for a reported browser capture on the VPS."""
from pathlib import Path
import os
import re
import sqlite3
import stat
import subprocess
import sys

import yaml

SHOT = '/home/hermes/.config/browser-harness/tmp/p-7944f2aec449/shot.png'
PHRASES = (
    r'Skipping MEDIA directive path \(denied by the delivery policy\):.*shot\.png',
    r'Skipping MEDIA directive path \(not found on this host\):.*shot\.png',
    r'Skipping local file path \(denied by the delivery policy\):.*shot\.png',
    r'Skipping local file path \(not found on this host\):.*shot\.png',
    r'send_photo|sendPhoto|send_document|sendDocument',
    r'Failed to send Telegram local image as photo|Failed to send Telegram local image as document',
    r'Image dimensions exceed Telegram photo limits',
    r'response_delivery_recovered',
    r'deliver_screenshot',
)


def emit(key, value):
    print(f'{key}={value}', flush=True)


def cfg_state():
    cfg = yaml.safe_load((Path.home() / '.hermes/config.yaml').read_text(encoding='utf-8'))
    gateway = cfg.get('gateway') if isinstance(cfg, dict) else None
    if not isinstance(gateway, dict):
        gateway = {}
    approvals = cfg.get('approvals') if isinstance(cfg, dict) else None
    approvals = approvals if isinstance(approvals, dict) else {}
    for key in ('strict', 'trust_recent_files'):
        value = gateway.get(key)
        emit('media_' + key, 'on' if value is True else 'off' if value is False else 'default')
    allow = gateway.get('media_delivery_allow_dirs')
    count = len(allow) if isinstance(allow, (list, tuple, str)) else 0
    emit('media_allow_dirs', str(count) if count else 'none')
    emit('approval_mode', str(approvals.get('mode')) if isinstance(approvals.get('mode'), str) and approvals.get('mode') in ('off', 'manual', 'smart', 'yolo') else 'other')


def shot_state():
    path = Path(SHOT)
    try:
        info = path.lstat()
    except FileNotFoundError:
        emit('shot_exists', 'no')
        return
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_size > 50_000_000:
        emit('shot_exists', 'invalid')
        return
    emit('shot_exists', 'yes')
    emit('shot_resolved', 'expected' if path.resolve(strict=True) == path else 'different')
    with path.open('rb') as stream:
        emit('shot_png', 'yes' if stream.read(8) == b'\x89PNG\r\n\x1a\n' else 'no')
    age = max(0, int(__import__('time').time() - info.st_mtime))
    emit('shot_age_seconds', str(age))
    import sys as _sys
    if _sys.argv[1:] == ['fields']:
        return


def history_state():
    home = Path.home() / '.hermes'
    dbpath = (home / 'state.db').resolve(strict=True)
    db = sqlite3.connect(dbpath.as_uri() + '?mode=ro', uri=True, timeout=3)
    try:
        db.execute('PRAGMA query_only=ON')
        hits = db.execute('''SELECT count(*), max(timestamp) FROM messages WHERE role='tool'
            AND content LIKE ?''', ('%' + SHOT + '%',)).fetchone()
        emit('reported_path_in_tool_results', str(hits[0]))
        emit('reported_path_in_last_day', 'yes' if hits[1] and __import__('time').time() - float(hits[1]) < 86400 else 'no')
        browsers = db.execute('''SELECT count(*), sum(CASE WHEN tool_calls LIKE '%deliver_screenshot%true%' THEN 1 ELSE 0 END)
            FROM messages WHERE role='assistant' AND tool_calls LIKE '%browser_exec%' AND timestamp > ?''',
            (__import__('time').time() - 86400,)).fetchone()
        emit('recent_browser_calls', str(browsers[0]))
        emit('recent_browser_optin_calls', str(browsers[1] or 0))
        media = db.execute('''SELECT count(*) FROM messages WHERE role='assistant' AND timestamp > ?
            AND (content LIKE '%MEDIA:%shot.png%' OR content LIKE '%deliver_screenshot%')''', (__import__('time').time() - 86400,)).fetchone()
        emit('recent_screenshot_media_text', str(media[0]))
    finally:
        db.close()


def journal_state():
    result = subprocess.run(['journalctl', '--user', '--unit=hermes-gateway.service',
        '--since=-6 hours', '--lines=5000', '--no-pager', '--output=cat', '--quiet'],
        capture_output=True, text=True, timeout=25, env=os.environ.copy())
    if result.returncode:
        emit('journal_available', 'no')
        return
    emit('journal_available', 'yes')
    for i, phrase in enumerate(PHRASES):
        emit('journal_signal_' + str(i), str(sum(bool(re.search(phrase, line, re.I)) for line in result.stdout.splitlines())))


def main():
    try:
        runtime = '/run/user/' + str(os.getuid())
        if Path(runtime, 'bus').exists():
            os.environ.setdefault('XDG_RUNTIME_DIR', runtime)
            os.environ.setdefault('DBUS_SESSION_BUS_ADDRESS', 'unix:path=' + runtime + '/bus')
        if sys.argv[1:] == ['fields']:
            history_state()
            journal_state()
            return
        cfg_state()
        shot_state()
        if sys.argv[1:] == ['fields']:
            history_state()
            journal_state()
            return
        history_state()
        journal_state()
    except (OSError, ValueError, TypeError, KeyError, sqlite3.Error, subprocess.SubprocessError, yaml.YAMLError):
        emit('report_incomplete', 'yes')
        raise SystemExit(1) from None


if __name__ == '__main__':
    main()
