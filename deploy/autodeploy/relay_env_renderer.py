"""Render a relay dotenv candidate without damaging multiline values.

This only produces bytes; it does not write a live file. Caller must preserve
and securely compare the original, validate all config sources and make the
actual change through a separately tested transaction.
"""
import io
import re


def render(raw, origin, secret):
    from dotenv.parser import parse_stream

    if not isinstance(raw, bytes) or len(raw) > 2_000_000:
        raise ValueError('Invalid environment')
    if not re.fullmatch(r'https://hermes-telegram-relay\.[a-z0-9-]+\.workers\.dev', origin):
        raise ValueError('Invalid origin')
    if not re.fullmatch(r'[A-Za-z0-9_-]{32,128}', secret):
        raise ValueError('Invalid relay secret')
    text = raw.decode('utf-8')
    if '\x00' in text:
        raise ValueError('Invalid environment')
    items = list(parse_stream(io.StringIO(text)))
    if ''.join(item.original.string for item in items) != text or any(item.error for item in items):
        raise ValueError('Unsupported dotenv syntax')
    reserved = {'HERMES_TELEGRAM_RELAY_URL', 'HERMES_TELEGRAM_RELAY_SECRET',
                'HERMES_CONFIG_BACKEND', 'HERMES_MANAGED_DIR'}
    output = []
    token_count = 0
    for item in items:
        if item.key in reserved:
            raise ValueError('Unexpected config source')
        if item.key == 'TELEGRAM_BOT_TOKEN':
            if not item.value or not re.fullmatch(r'[0-9]+:[A-Za-z0-9_-]+', item.value) or item.value == '0:relay':
                raise ValueError('Unexpected Telegram token')
            token_count += 1
            output.append('TELEGRAM_BOT_TOKEN=0:relay\n')
        else:
            output.append(item.original.string)
    if token_count != 1:
        raise ValueError('Ambiguous Telegram token')
    result = ''.join(output)
    if result and not result.endswith(('\r', '\n')):
        result += '\n'
    result += 'HERMES_TELEGRAM_RELAY_URL=' + origin + '\n'
    result += 'HERMES_TELEGRAM_RELAY_SECRET=' + secret + '\n'
    return result.encode('utf-8')
