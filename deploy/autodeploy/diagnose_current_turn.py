#!/usr/bin/env python3
"""Read only recent Telegram turn timestamps and completion categories; no content."""
from datetime import datetime
import os
from pathlib import Path
import re
import sqlite3
import time


def main():
    home = Path.home()
    dbpath = (home / '.hermes/state.db').resolve()
    db = sqlite3.connect(dbpath.as_uri() + '?mode=ro', uri=True, timeout=3)
    try:
        db.execute('PRAGMA query_only=ON')
        row = db.execute('''SELECT m.session_id,m.timestamp FROM messages m JOIN sessions s ON s.id=m.session_id
            WHERE lower(s.source) LIKE '%telegram%' AND m.role='user' ORDER BY m.timestamp DESC,m.id DESC LIMIT 1''').fetchone()
        if row is None:
            print('last_turn=missing')
            return
        session, stamp = row
        now = time.time()
        age = max(0, min(604800, round(now - stamp)))
        reply = db.execute('''SELECT m.timestamp FROM messages m WHERE m.session_id=? AND m.role='assistant'
            AND m.timestamp >= ? AND length(coalesce(m.content,'')) > 0
            AND (m.tool_calls IS NULL OR trim(m.tool_calls) IN ('', '[]','null')) ORDER BY m.timestamp DESC,m.id DESC LIMIT 1''', (session, stamp)).fetchone()
        last = db.execute("SELECT role FROM messages WHERE session_id=? ORDER BY timestamp DESC,id DESC LIMIT 1", (session,)).fetchone()
        print('last_user_age_seconds=' + str(age))
        print('last_turn_reply=' + ('yes' if reply else 'no'))
        if reply:
            print('last_turn_elapsed_seconds=' + str(max(0, min(604800, round(reply[0]-stamp)))))
        print('last_turn_last_role=' + (last[0] if last and last[0] in ('user', 'assistant', 'tool') else 'other'))
    finally:
        db.close()
    try:
        logpath = home / '.hermes/logs/agent.log'
        with logpath.open('rb') as log:
            log.seek(0, 2)
            log.seek(max(0, log.tell() - 2_000_000))
            text = log.read().decode('utf-8', 'replace')
        lines = [line for line in text.splitlines() if re.search(r'\bAPI call #\d+:.*?\blatency=', line, re.I)]
        if lines:
            try:
                when = datetime.strptime(lines[-1][:19], '%Y-%m-%d %H:%M:%S')
                seconds = max(0, min(604800, round((datetime.now()-when).total_seconds())))
                print('last_api_age_seconds=' + str(seconds))
            except ValueError:
                print('last_api_age=unknown')
        else:
            print('last_api_age=unknown')
    except (OSError, UnicodeError):
        print('last_api_age=unknown')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TypeError, sqlite3.Error):
        print('turn_diagnostic=failed')
        raise SystemExit(1) from None
