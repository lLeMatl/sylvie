import contextlib
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

import live_webhook_info


class WebhookInfoTests(unittest.IsolatedAsyncioTestCase):
    async def test_reports_only_booleans_and_never_polls(self):
        with tempfile.TemporaryDirectory() as tmp:
            secret = 'y' * 48
            path = Path(tmp) / 'secret'
            path.write_text(secret)
            bot = type('FakeBot', (), {})()
            bot.initialize = AsyncMock()
            bot.shutdown = AsyncMock()
            bot.get_webhook_info = AsyncMock(return_value=type('Info', (), {'url': 'https://private.invalid/secret', 'pending_update_count': 2})())
            bot.get_updates = AsyncMock()
            output = io.StringIO()
            with patch.dict(os.environ, {'RELAY_SECRET_FILE': str(path)}), \
                 patch.object(live_webhook_info.helper, 'Bot', return_value=bot), \
                 patch.object(live_webhook_info.helper.net, 'build_ptb_requests', return_value=(None, None)), \
                 patch.object(live_webhook_info.helper.net, 'bot_api_urls', return_value={}), \
                 contextlib.redirect_stdout(output):
                await live_webhook_info.run()
            self.assertEqual(output.getvalue(), 'webhook_configured=yes\npending_updates=yes\n')
            self.assertNotIn(secret, output.getvalue())
            self.assertNotIn('private.invalid', output.getvalue())
            bot.get_updates.assert_not_awaited()
            bot.shutdown.assert_awaited_once()


if __name__ == '__main__': unittest.main()
