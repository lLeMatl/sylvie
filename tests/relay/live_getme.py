#!/usr/bin/env python3
"""Exercise the real PTB transport and Worker getMe, without starting a poller.

Credentials are read from a private file and never logged. This proves neither
message delivery nor Hermes gateway cutover; it is only a staged network test.
"""
import asyncio
import logging
import os
from pathlib import Path
import sys
import types

logging.disable(logging.CRITICAL)
root = Path(__file__).resolve().parents[2] / 'hermes-agent'
sys.path.insert(0, str(root))
# Isolate the actual network helper from the adapter package's eager plugin
# bootstrap, as in test_ptb_relay; use the actual PTB/httpx transport.
telegram_package = types.ModuleType('plugins.platforms.telegram')
telegram_package.__path__ = [str(root / 'plugins/platforms/telegram')]
sys.modules['plugins.platforms.telegram'] = telegram_package
platforms_package = types.ModuleType('gateway.platforms')
platforms_package.__path__ = [str(root / 'gateway/platforms')]
sys.modules['gateway.platforms'] = platforms_package

from telegram import Bot
from telegram.request import HTTPXRequest
from plugins.platforms.telegram import telegram_network as net


async def run():
    os.environ['HERMES_TELEGRAM_RELAY_SECRET'] = Path(os.environ['RELAY_SECRET_FILE']).read_text().strip()
    general, updates = net.build_ptb_requests(HTTPXRequest, fallback_ips=[], proxy_url=None)
    bot = Bot('0:relay', request=general, get_updates_request=updates, **net.bot_api_urls({}))
    try:
        await bot.initialize()  # PTB invokes Telegram getMe through the Worker.
        print('Real PTB getMe through Worker succeeded; no poller started.')
    finally:
        await bot.shutdown()


if __name__ == '__main__':
    try:
        asyncio.run(run())
    except Exception:
        # Exception strings can contain URLs or data from upstream; do not log them.
        print('Real PTB getMe through Worker failed.', file=sys.stderr)
        raise SystemExit(1) from None
