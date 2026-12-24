#!/usr/bin/env python3
"""Read Telegram delivery mode without polling or consuming any updates."""
import asyncio
import os
from pathlib import Path
import sys

import live_getme as helper


async def run():
    os.environ['HERMES_TELEGRAM_RELAY_SECRET'] = Path(os.environ['RELAY_SECRET_FILE']).read_text().strip()
    general, updates = helper.net.build_ptb_requests(helper.HTTPXRequest, fallback_ips=[], proxy_url=None)
    bot = helper.Bot('0:relay', request=general, get_updates_request=updates, **helper.net.bot_api_urls({}))
    try:
        await bot.initialize()
        info = await bot.get_webhook_info()
        print('webhook_configured=' + ('yes' if info.url else 'no'))
        print('pending_updates=' + ('yes' if info.pending_update_count > 0 else 'no'))
    finally:
        await bot.shutdown()


if __name__ == '__main__':
    try:
        asyncio.run(run())
    except Exception:
        print('Webhook status unavailable; details suppressed.', file=sys.stderr)
        raise SystemExit(1) from None
