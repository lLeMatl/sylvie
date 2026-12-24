import asyncio
import os
import pathlib
import sys
import types
import unittest
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parents[2] / 'hermes-agent'
sys.path.insert(0, str(ROOT))
# Avoid the platform package's eager adapter bootstrap: this test exercises the
# real network helper with the pinned python-telegram-bot and httpx libraries.
telegram_package = types.ModuleType('plugins.platforms.telegram')
telegram_package.__path__ = [str(ROOT / 'plugins/platforms/telegram')]
sys.modules['plugins.platforms.telegram'] = telegram_package
platforms_package = types.ModuleType('gateway.platforms')
platforms_package.__path__ = [str(ROOT / 'gateway/platforms')]
sys.modules['gateway.platforms'] = platforms_package

import httpx
from telegram import Bot
from telegram.request import HTTPXRequest
from plugins.platforms.telegram import telegram_network as net


class Generation:
    seen = []
    def __init__(self, **kwargs): pass
    async def handle_async_request(self, request):
        self.seen.append((str(request.url), request.headers.get('authorization')))
        if request.url.path.endswith('/getMe'):
            data = {'ok': True, 'result': {'id': 10, 'is_bot': True, 'first_name': 'Test'}}
        elif request.url.path.endswith('/getUpdates'):
            data = {'ok': True, 'result': [{'update_id': 123}]}
        elif request.url.path.endswith('/sendMessage'):
            data = {'ok': True, 'result': {'message_id': 1, 'date': 1, 'chat': {'id': 2, 'type': 'private'}, 'text': 'ok'}}
        elif request.url.path.endswith('/getFile'):
            data = {'ok': True, 'result': {'file_id': 'x', 'file_unique_id': 'u', 'file_path': 'photos/file.jpg'}}
        else:
            return httpx.Response(200, content=b'file-bytes', request=request)
        return httpx.Response(200, json=data, request=request)
    def mark_retired(self): pass
    async def retire(self): pass


class RelayTests(unittest.IsolatedAsyncioTestCase):
    async def test_real_ptb_separate_clients_and_file_download(self):
        env = {'HERMES_TELEGRAM_RELAY_URL': 'https://relay.example', 'HERMES_TELEGRAM_RELAY_SECRET': 'x' * 40}
        Generation.seen = []
        with patch.dict(os.environ, env, clear=False), patch.object(net, 'PoolGeneration', Generation):
            urls = net.bot_api_urls({})
            general, updates = net.build_ptb_requests(HTTPXRequest, fallback_ips=[], proxy_url=None)
            bot = Bot('0:relay', request=general, get_updates_request=updates, **urls)
            await bot.initialize()
            self.assertEqual((await bot.get_updates(timeout=10))[0].update_id, 123)
            self.assertEqual((await bot.send_message(chat_id=2, text='ok')).message_id, 1)
            item = await bot.get_file('x')
            self.assertEqual(bytes(await item.download_as_bytearray()), b'file-bytes')
            await bot.shutdown()
        self.assertTrue(any(url.endswith('/getUpdates') for url, _ in Generation.seen))
        self.assertTrue(any(httpx.URL(url).path == '/file/bot0:relay/photos/file.jpg' for url, _ in Generation.seen))
        self.assertTrue(all(auth == 'Bearer ' + 'x' * 40 for _, auth in Generation.seen))

    async def test_secret_never_sent_to_other_origins_or_real_token_paths(self):
        with patch.object(net, 'PoolGeneration', Generation):
            t = net.TelegramFallbackTransport([], relay=('https://relay.example', 'x' * 40), proxy=None)
            for url in ['https://other.example/bot0:relay/getMe', 'https://relay.example/bot123:real/getMe', 'http://relay.example/bot0:relay/getMe']:
                with self.assertRaises(httpx.RequestError):
                    await t.handle_async_request(httpx.Request('GET', url))
            await t.aclose()

    async def test_relay_configuration_fails_closed(self):
        with patch.dict(os.environ, {'HERMES_TELEGRAM_RELAY_URL': 'http://relay.example', 'HERMES_TELEGRAM_RELAY_SECRET': 'x' * 40}, clear=False):
            with self.assertRaises(ValueError): net.relay_settings()
        with patch.dict(os.environ, {'HERMES_TELEGRAM_RELAY_URL': 'https://relay.example', 'HERMES_TELEGRAM_RELAY_SECRET': 'x' * 40}, clear=False):
            with self.assertRaises(ValueError): net.build_ptb_requests(HTTPXRequest, fallback_ips=[], proxy_url=None, verify=False)


if __name__ == '__main__':
    unittest.main()
