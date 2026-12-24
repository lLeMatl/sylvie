import contextlib
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

import live_send


class SendTests(unittest.IsolatedAsyncioTestCase):
    async def exercise(self, chat_type):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target, secret = '314159265', 'z' * 48
            (root / 'target').write_text(target)
            (root / 'secret').write_text(secret)
            env = {'TELEGRAM_TARGET_FILE': str(root / 'target'), 'RELAY_SECRET_FILE': str(root / 'secret')}
            bot = type('FakeBot', (), {})()
            bot.initialize = AsyncMock()
            bot.shutdown = AsyncMock()
            bot.get_chat = AsyncMock(return_value=type('Chat', (), {'type': chat_type})())
            bot.send_message = AsyncMock(return_value=type('Message', (), {'message_id': 1})())
            output = io.StringIO()
            with patch.dict(os.environ, env), patch.object(live_send.helper, 'Bot', return_value=bot), \
                    patch.object(live_send.helper.net, 'build_ptb_requests', return_value=(None, None)), \
                    patch.object(live_send.helper.net, 'bot_api_urls', return_value={}), contextlib.redirect_stdout(output):
                if chat_type == 'private':
                    await live_send.run()
                    bot.send_message.assert_awaited_once()
                    self.assertIn('accepted', output.getvalue())
                else:
                    with self.assertRaises(ValueError):
                        await live_send.run()
                    bot.send_message.assert_not_awaited()
            self.assertNotIn(target, output.getvalue())
            self.assertNotIn(secret, output.getvalue())
            bot.shutdown.assert_awaited_once()

    async def test_sends_one_private_message(self):
        await self.exercise('private')

    async def test_refuses_group_before_send(self):
        await self.exercise('group')


if __name__ == '__main__': unittest.main()
