#!/usr/bin/env python3
"""Send one explicit private-chat test via the actual PTB relay helper.

No updates are polled, no tokens, chat IDs, or Telegram responses are logged.
"""
import asyncio
import os
from pathlib import Path
import re
import sys

import live_getme as helper


async def run():
    target = Path(os.environ['TELEGRAM_TARGET_FILE']).read_text(encoding='ascii')
    if not re.fullmatch(r'[1-9][0-9]{0,19}', target):
        raise ValueError('Invalid private test target')
    os.environ['HERMES_TELEGRAM_RELAY_SECRET'] = Path(os.environ['RELAY_SECRET_FILE']).read_text().strip()
    general, updates = helper.net.build_ptb_requests(helper.HTTPXRequest, fallback_ips=[], proxy_url=None)
    bot = helper.Bot('0:relay', request=general, get_updates_request=updates, **helper.net.bot_api_urls({}))
    try:
        await bot.initialize()
        chat = await bot.get_chat(int(target))
        if chat.type != 'private':
            raise ValueError('Target is not a private chat')
        sent = await bot.send_message(chat_id=int(target), text='آزمایش ارسال Hermes از طریق Cloudflare: اتصال خروجی برقرار است.')
        if not sent.message_id:
            raise ValueError('Telegram did not confirm delivery')
        print('Real private test message accepted by Telegram through Worker.')
    finally:
        await bot.shutdown()


if __name__ == '__main__':
    try:
        asyncio.run(run())
    except Exception:
        print('Real private relay send failed or target is not eligible; no retry was attempted.', file=sys.stderr)
        raise SystemExit(1) from None
