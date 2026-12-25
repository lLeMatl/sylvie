#!/usr/bin/env python3
"""Estimate latest Telegram history size, with no message content in output."""
import gzip
import json
from pathlib import Path
import sqlite3


def main():
    dbpath = (Path.home() / '.hermes/state.db').resolve()
    db = sqlite3.connect(dbpath.as_uri() + '?mode=ro', uri=True, timeout=3)
    try:
        db.execute('PRAGMA query_only=ON')
        row = db.execute("SELECT id FROM sessions WHERE lower(source) LIKE '%telegram%' ORDER BY coalesce(last_activity_at,started_at) DESC LIMIT 1").fetchone()
        if not row:
            print('history_size=missing')
            return
        rows = db.execute("SELECT role,coalesce(content,''),coalesce(tool_calls,'') FROM messages WHERE session_id=? ORDER BY timestamp,id LIMIT 2000", row).fetchall()
        raw = json.dumps(rows, ensure_ascii=False, separators=(',', ':')).encode()
        print('history_messages=' + str(len(rows)))
        print('history_raw_bytes=' + str(len(raw)))
        print('history_gzip_bytes=' + str(len(gzip.compress(raw, mtime=0))))
        print('history_size=complete')
    finally:
        db.close()

if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, sqlite3.Error):
        print('history_size=failed')
