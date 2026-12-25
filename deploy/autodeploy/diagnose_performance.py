#!/usr/bin/env python3
"""Inspect bounded performance indicators without printing prompts or credentials.

Database access is read-only and only roles, timestamps, lengths and counters
are selected. Timing between persisted messages is an estimate, not network
latency or a direct quality measurement. No model inference is triggered.
"""
from datetime import datetime, timedelta
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import time
import urllib.error
import urllib.request


def classify_config(data):
    if not isinstance(data, dict):
        data = {}
    model = data.get('model')
    if isinstance(model, dict):
        model_name = str(model.get('default') or model.get('name') or model.get('model') or '')
        provider = str(model.get('provider') or '')
    else:
        model_name = str(model or '')
        provider = ''
    streaming = data.get('streaming')
    if not isinstance(streaming, dict):
        streaming = {}
    stream = streaming.get('enabled', False)
    reasoning = data.get('agent', {})
    if not isinstance(reasoning, dict):
        reasoning = {}
    effort = str(reasoning.get('reasoning_effort') or '').lower()
    providers = data.get('custom_providers')
    entries = providers if isinstance(providers, list) else list(providers.values()) if isinstance(providers, dict) else []
    target = provider.lower().removeprefix('custom:')
    chosen = next((entry for entry in entries if isinstance(entry, dict)
                   and str(entry.get('name') or '').lower() == target), {})
    if not chosen and isinstance(providers, dict):
        chosen = next((entry for key, entry in providers.items() if str(key).lower() == target and isinstance(entry, dict)), {})
    def key_status(value):
        if not value:
            return 'absent'
        return 'reference' if isinstance(value, str) and value.strip().startswith('$') else 'inline'
    return {
        'model_puta': 'yes' if model_name.lower() == 'puta' else ('no' if model_name else 'unset'),
        'provider_custom': 'yes' if provider.lower().startswith('custom') else ('no' if provider else 'unset'),
        'streaming': 'enabled' if stream is True else ('disabled' if stream is False else 'unknown'),
        'reasoning': effort if effort in ('none', 'minimal', 'low', 'medium', 'high', 'xhigh') else 'default',
        'streaming_section': 'mapping' if isinstance(data.get('streaming'), dict) else ('absent' if 'streaming' not in data else 'other'),
        'model_base_ahura': 'yes' if isinstance(model, dict) and str(model.get('base_url') or model.get('api_base') or '').rstrip('/') == 'https://ahura.site/v1' else 'no',
        'model_auth': key_status(model.get('api_key')) if isinstance(model, dict) else 'absent',
        'custom_provider_section': 'list' if isinstance(providers, list) else ('mapping' if isinstance(providers, dict) else 'absent'),
        'custom_provider_base_ahura': 'yes' if str(chosen.get('base_url') or '').rstrip('/') == 'https://ahura.site/v1' else 'no',
        'custom_provider_auth': key_status(chosen.get('api_key')),
    }


def classify_journal(text):
    values = []
    failures = {name: 0 for name in ('turn_failed', 'rate_limit', 'provider_timeout', 'provider_auth', 'provider_error')}
    for line in text.splitlines():
        match = re.search(r'\bAPI call #\d+:.*?\blatency=([0-9]+(?:\.[0-9]+)?)s\b', line, re.I)
        if match:
            value = float(match.group(1))
            if 0 <= value <= 3600:
                values.append(value)
        if re.search(r'agent turn (?:failed|ended partially)', line, re.I):
            failures['turn_failed'] += 1
        if re.search(r'\b(?:provider|model|completion|openai)\b', line, re.I):
            for name, pattern in {
                'rate_limit': r'\b429\b|rate.limit|quota.exceeded',
                'provider_timeout': r'timed?\s*out|timeout',
                'provider_auth': r'\b401\b|unauthorized|invalid.api.key|authentication.error',
                'provider_error': r'error|failed|failure|exception',
            }.items():
                if re.search(pattern, line, re.I):
                    failures[name] += 1
    return values, failures


def recent_file_lines(raw, now):
    """Retain only timestamped lines from the last three hours, never emit them."""
    threshold = now - timedelta(hours=3)
    result = []
    for line in raw.splitlines():
        try:
            timestamp = datetime.strptime(line[:19], '%Y-%m-%d %H:%M:%S')
        except ValueError:
            continue
        if threshold <= timestamp <= now + timedelta(minutes=5):
            result.append(line)
    return '\n'.join(result)


def message_intervals(rows):
    """Return user-to-last-assistant persisted intervals, not text or IDs."""
    intervals = []
    current_session, start, end = None, None, None
    for session, role, timestamp, chars, tool_chars in rows:
        if session != current_session:
            if start is not None and end is not None and 0 <= end - start <= 3600:
                intervals.append(round(end - start))
            current_session, start, end = session, None, None
        if role == 'user':
            if start is not None and end is not None and 0 <= end - start <= 3600:
                intervals.append(round(end - start))
            start, end = timestamp, None
        elif role == 'assistant' and start is not None and chars and not tool_chars:
            end = timestamp
    if start is not None and end is not None and 0 <= end - start <= 3600:
        intervals.append(round(end - start))
    return intervals


def turn_breakdown(rows):
    """Aggregate persisted complete turns by tool usage; timestamps are only estimates."""
    groups = {'direct': [], 'tools': []}
    session, turn = None, None

    def finish():
        if turn and turn['end'] is not None:
            elapsed = turn['end'] - turn['start']
            if 0 <= elapsed <= 3600:
                groups['tools' if turn['tools'] else 'direct'].append(round(elapsed))

    for current, role, timestamp, chars, has_calls in rows:
        if current != session:
            finish()
            session, turn = current, None
        if role == 'user':
            finish()
            turn = {'start': timestamp, 'end': None, 'tools': False}
        elif turn:
            if role == 'tool' or (role == 'assistant' and has_calls):
                turn['tools'] = True
            elif role == 'assistant' and chars:
                turn['end'] = timestamp
    finish()
    return groups


def correlate_calls(rows, text):
    """Time-match log calls to non-overlapping persisted turns; association is approximate."""
    turns, current, session = [], None, None
    def finish():
        if current and current[1] is not None and 0 <= current[1] - current[0] <= 3600:
            turns.append(tuple(current))
    for sid, role, timestamp, chars, has_calls in rows:
        if sid != session:
            finish()
            current, session = None, sid
        if role == 'user':
            finish()
            current = [timestamp, None]
        elif current and role == 'assistant' and chars and not has_calls:
            current[1] = timestamp
    finish()
    calls = []
    for line in text.splitlines():
        match = re.search(r'\bAPI call #\d+:.*?\blatency=([0-9]+(?:\.[0-9]+)?)s\b', line, re.I)
        if match:
            try:
                end = datetime.strptime(line[:19], '%Y-%m-%d %H:%M:%S').timestamp()
                seconds = float(match.group(1))
                if 0 <= seconds <= 3600:
                    calls.append((end, seconds))
            except ValueError:
                pass
    matched = []
    for index, (start, end) in enumerate(turns):
        if any(i != index and other[0] <= end and other[1] >= start for i, other in enumerate(turns)):
            continue
        in_window = [duration for stamp, duration in calls if start - 2 <= stamp <= end + 2
                     and stamp - duration >= start - 3]
        if in_window:
            matched.append((round(end - start), round(sum(in_window)), len(in_window)))
    return matched


def main():
    home = Path.home()
    runtime = '/run/user/' + str(os.getuid())
    if Path(runtime, 'bus').exists():
        os.environ.setdefault('XDG_RUNTIME_DIR', runtime)
        os.environ.setdefault('DBUS_SESSION_BUS_ADDRESS', 'unix:path=' + runtime + '/bus')
    status = subprocess.run(['systemctl', '--user', 'is-active', '--quiet', 'hermes-gateway.service'], capture_output=True, timeout=15)
    print('gateway_active=' + ('yes' if status.returncode == 0 else 'no'))
    try:
        import yaml
        cfg = yaml.safe_load((home / '.hermes/config.yaml').read_text(encoding='utf-8'))
        for key, value in classify_config(cfg).items():
            print('config_' + key + '=' + value)
    except Exception:
        print('config_unavailable=yes')
    try:
        text = (home / '.hermes/.env').read_text(encoding='utf-8')
        for key in ('OPENAI_API_KEY', 'CUSTOM_API_KEY', 'AHURA_API_KEY'):
            found = re.search(r'(?m)^\s*(?:export\s+)?' + key + r'\s*=\s*\S', text)
            print('env_' + key.lower() + '=' + ('present' if found else 'absent'))
    except (OSError, UnicodeError):
        print('env_unavailable=yes')
    journal = subprocess.run(['journalctl', '--user', '-u', 'hermes-gateway.service', '--since=-3 hours',
                              '-n', '5000', '--no-pager', '-o', 'cat', '--quiet'], capture_output=True, text=True, timeout=25)
    if journal.returncode == 0:
        latencies, failures = classify_journal(journal.stdout)
        print('api_latency_samples=' + str(len(latencies)))
        if latencies:
            print('api_latency_last_seconds=' + str(round(latencies[-1])))
            print('api_latency_avg_seconds=' + str(round(sum(latencies) / len(latencies))))
        for key, value in failures.items():
            print('recent_' + key + '=' + str(value))
    else:
        print('journal_unavailable=yes')
    recent = ''
    try:
        path = home / '.hermes/logs/agent.log'
        with path.open('rb') as log:
            log.seek(0, 2)
            log.seek(max(0, log.tell() - 2_000_000))
            recent = recent_file_lines(log.read().decode('utf-8', 'replace'), datetime.now())
        values, _ = classify_journal(recent)
        print('file_api_latency_samples=' + str(len(values)))
        if values:
            print('file_api_latency_last_seconds=' + str(round(values[-1])))
            print('file_api_latency_avg_seconds=' + str(round(sum(values) / len(values))))
            print('file_api_latency_max_seconds=' + str(round(max(values))))
        first_calls, subsequent_calls = [], []
        for line in recent.splitlines():
            match = re.search(r'\bAPI call #(\d+):.*?\blatency=([0-9]+(?:\.[0-9]+)?)s\b', line, re.I)
            if match and 0 <= float(match.group(2)) <= 3600:
                (first_calls if int(match.group(1)) == 1 else subsequent_calls).append(float(match.group(2)))
        for kind, samples in (('first', first_calls), ('subsequent', subsequent_calls)):
            print('file_' + kind + '_calls=' + str(len(samples)))
            if samples:
                print('file_' + kind + '_avg_seconds=' + str(round(sum(samples) / len(samples))))
        tokens = []
        for line in recent.splitlines():
            match = re.search(r'\bAPI call #\d+:.*?\bin=(\d+)\s+out=(\d+)\s+total=', line, re.I)
            if match:
                tokens.append((int(match.group(1)), int(match.group(2))))
        if tokens:
            print('file_api_input_tokens_avg=' + str(round(sum(item[0] for item in tokens) / len(tokens))))
            print('file_api_output_tokens_avg=' + str(round(sum(item[1] for item in tokens) / len(tokens))))
    except (OSError, UnicodeError):
        print('file_metrics_unavailable=yes')
    try:
        dbpath = (home / '.hermes/state.db').resolve()
        db = sqlite3.connect(dbpath.as_uri() + '?mode=ro', uri=True, timeout=3)
        try:
            db.execute('PRAGMA query_only=ON')
            rows = db.execute('''SELECT m.session_id,m.role,m.timestamp,coalesce(length(m.content),0),
                CASE WHEN m.tool_calls IS NULL OR trim(m.tool_calls) IN ('', '[]', 'null') THEN 0 ELSE 1 END
                FROM messages m JOIN sessions s ON s.id=m.session_id
                WHERE lower(s.source) LIKE '%telegram%' AND m.role IN ('user','assistant','tool') AND m.timestamp > ?
                ORDER BY m.session_id,m.timestamp,m.id LIMIT 2000''', (time.time() - 86400,)).fetchall()
            intervals = message_intervals(rows)
            breakdown = turn_breakdown(rows)
            matched = correlate_calls(rows, recent)
            session = db.execute('''SELECT id,coalesce(message_count,0),coalesce(tool_call_count,0),
                coalesce(api_call_count,0),coalesce(length(system_prompt),0)
                FROM sessions WHERE lower(source) LIKE '%telegram%'
                ORDER BY coalesce(last_activity_at,started_at) DESC LIMIT 1''').fetchone()
            detail = None
            extra_sizes = {}
            tool_categories = []
            if session:
                columns = {row[1] for row in db.execute('PRAGMA table_info(messages)')}
                for column in ('tool_calls', 'reasoning', 'reasoning_content', 'reasoning_details', 'api_content'):
                    if column in columns:
                        # Column names come only from the literal allowlist above.
                        result = db.execute('SELECT coalesce(sum(length(' + column + ')),0) FROM messages WHERE session_id=?',
                                            (session[0],)).fetchone()
                        extra_sizes[column] = max(0, int(result[0] or 0))
                tool_categories = db.execute('''SELECT CASE
                    WHEN lower(tool_name) IN ('terminal', 'execute_code', 'process') THEN 'execution'
                    WHEN lower(tool_name) IN ('web_search', 'web_extract', 'browser_navigate', 'browser') THEN 'web'
                    WHEN lower(tool_name) IN ('memory', 'session_search', 'sessions_list') THEN 'memory'
                    WHEN lower(tool_name) IN ('read_file', 'write_file', 'patch', 'search_files') THEN 'files'
                    WHEN lower(tool_name) IN ('delegate_task', 'delegate', 'subagent') THEN 'delegate'
                    WHEN lower(tool_name) IN ('skill_view', 'skills_list') THEN 'skills'
                    ELSE 'other' END AS category, count(*)
                    FROM messages WHERE session_id=? AND role='tool' GROUP BY category''', (session[0],)).fetchall()
                detail = db.execute('''SELECT count(*),
                    sum(CASE WHEN role='user' THEN 1 ELSE 0 END),
                    sum(CASE WHEN role='tool' THEN 1 ELSE 0 END),
                    coalesce(sum(CASE WHEN role='user' THEN length(content) ELSE 0 END),0),
                    coalesce(sum(CASE WHEN role='assistant' THEN length(content) ELSE 0 END),0),
                    coalesce(sum(CASE WHEN role='tool' THEN length(content) ELSE 0 END),0)
                    FROM messages WHERE session_id=?''', (session[0],)).fetchone()
        finally:
            db.close()
        if session and detail:
            for key, value in zip(('session_message_count','session_tool_calls','session_api_calls','session_system_prompt_chars'), session[1:]):
                print(key + '=' + str(max(0, int(value or 0))))
            for key, value in zip(('session_rows','session_user_messages','session_tool_messages','session_user_chars',
                                   'session_assistant_chars','session_tool_chars'), detail):
                print(key + '=' + str(max(0, int(value or 0))))
        for category, count in tool_categories:
            print('session_tool_' + category + '_count=' + str(count))
        print('turn_correlated_samples=' + str(len(matched)))
        if matched:
            print('turn_correlated_reply_avg_seconds=' + str(round(sum(item[0] for item in matched) / len(matched))))
            print('turn_correlated_api_avg_seconds=' + str(round(sum(item[1] for item in matched) / len(matched))))
            slowest = max(matched, key=lambda item: item[0])
            for key, value in zip(('reply_seconds', 'api_seconds', 'api_calls'), slowest):
                print('turn_correlated_slowest_' + key + '=' + str(value))
        for column, size in extra_sizes.items():
            print('session_' + column + '_chars=' + str(size))
        for kind, samples in breakdown.items():
            print('turn_' + kind + '_samples=' + str(len(samples)))
            if samples:
                print('turn_' + kind + '_avg_seconds=' + str(round(sum(samples) / len(samples))))
                print('turn_' + kind + '_max_seconds=' + str(max(samples)))
        print('reply_interval_samples=' + str(len(intervals)))
        if intervals:
            print('reply_interval_max_seconds=' + str(max(intervals)))
            print('reply_interval_avg_seconds=' + str(round(sum(intervals) / len(intervals))))
    except (OSError, ValueError, sqlite3.Error):
        print('state_metrics_unavailable=yes')
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        request = urllib.request.Request('https://hermes-telegram-relay.altiora-ir.workers.dev/health',
                                         headers={'User-Agent': 'python-telegram-bot v22.8 (https://python-telegram-bot.org)'})
        started = time.monotonic()
        with opener.open(request, timeout=10) as response:
            print('relay_health=' + ('ok' if response.status == 200 else 'other'))
            print('relay_health_ms=' + str(round((time.monotonic() - started) * 1000)))
    except (OSError, ValueError, urllib.error.URLError):
        print('relay_health=unavailable')
    cpus = os.cpu_count() or 1
    load = os.getloadavg()[0] / cpus
    print('host_load=' + ('high' if load >= 1 else 'moderate' if load >= 0.5 else 'low'))
    memory = {}
    for line in Path('/proc/meminfo').read_text().splitlines():
        if line.startswith(('MemTotal:', 'MemAvailable:')):
            parts = line.split()
            memory[parts[0][:-1]] = int(parts[1])
    if memory.get('MemTotal') and 'MemAvailable' in memory:
        free_ratio = memory['MemAvailable'] / memory['MemTotal']
        print('memory_available=' + ('low' if free_ratio < 0.1 else 'moderate' if free_ratio < 0.25 else 'adequate'))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, UnicodeError, subprocess.SubprocessError):
        print('performance_probe_failed=yes')
        raise SystemExit(1) from None
