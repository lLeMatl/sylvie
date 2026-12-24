"""Preflight the candidate's real Telegram adapter without starting polling.

Runs in an isolated Hermes home and receives only a private secret-file path.
No application or user-state files are opened intentionally, no messages are
sent, and failures never print exception strings or Telegram responses.
"""
import asyncio
import logging
import os
from pathlib import Path
import re
import stat
import sys

logging.disable(logging.CRITICAL)


def secret_from_file():
    path = Path(os.environ['RELAY_SECRET_FILE'])
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > 128:
        raise ValueError('Unsafe secret')
    value = path.read_text(encoding='ascii')
    if not re.fullmatch(r'[A-Za-z0-9_-]{32,128}', value):
        raise ValueError('Invalid secret')
    return value


async def run():
    print('probe_phase=started', flush=True)
    root = Path(__file__).resolve().parent
    expected_secret = secret_from_file()
    copied = os.environ.get('PROBE_COPIED_CONFIG') == '1'
    if copied:
        # Inputs are private throwaway copies, not the live home. Explicitly
        # disable external secret providers and never start an application.
        from hermes_cli.env_loader import load_hermes_dotenv
        load_hermes_dotenv(hermes_home=os.environ['HERMES_HOME'],
                           project_env=os.environ['COPIED_PROJECT_ENV'], load_external_secrets=False)
        if (os.environ.get('TELEGRAM_BOT_TOKEN') != '0:relay'
                or os.environ.get('HERMES_TELEGRAM_RELAY_SECRET') != expected_secret
                or os.environ.get('HERMES_TELEGRAM_RELAY_URL') != os.environ['PROBE_EXPECTED_ORIGIN']):
            raise ValueError('Copied environment did not resolve as expected')
    else:
        os.environ['HERMES_TELEGRAM_RELAY_SECRET'] = expected_secret
        os.environ['TELEGRAM_BOT_TOKEN'] = '0:relay'
    print('probe_phase=imports', flush=True)
    from gateway.config import Platform, load_gateway_config
    from plugins.platforms.telegram import adapter as adapter_module
    from plugins.platforms.telegram import telegram_network as network
    from telegram.ext import Application

    if (Path(adapter_module.__file__).resolve() != root / 'plugins/platforms/telegram/adapter.py'
            or Path(network.__file__).resolve() != root / 'plugins/platforms/telegram/telegram_network.py'):
        raise ValueError('Wrong candidate source')
    print('probe_phase=config', flush=True)
    config = load_gateway_config(strict=True)
    telegram_config = config.platforms.get(Platform.TELEGRAM)
    if telegram_config is None or not telegram_config.enabled or telegram_config.token != '0:relay':
        raise ValueError('Synthetic Telegram configuration was not enabled')
    print('candidate_' + ('copied' if copied else 'synthetic') + '_config=success', flush=True)
    print('probe_phase=transport', flush=True)
    adapter = adapter_module.TelegramAdapter(telegram_config)
    general, updates = await adapter._build_ptb_requests()
    urls = network.bot_api_urls({})
    app = (Application.builder().token('0:relay').request(general).get_updates_request(updates)
           .base_url(urls['base_url']).base_file_url(urls['base_file_url']).build())
    initialized = False
    try:
        print('probe_phase=getme', flush=True)
        await app.initialize()  # Real getMe; never start the application/updater.
        initialized = True
        if app.updater and app.updater.running:
            raise ValueError('Unexpected poller')
        print('candidate_real_adapter_getme=success')
    finally:
        if initialized:
            await app.shutdown()


if __name__ == '__main__':
    try:
        asyncio.run(run())
    except Exception as exc:
        # Report only a fixed class category; messages can contain credentials.
        category = type(exc).__name__
        if category not in {'ValueError', 'OSError', 'ImportError', 'ModuleNotFoundError', 'RuntimeError',
                            'NetworkError', 'TimedOut', 'InvalidToken', 'Forbidden'}:
            category = 'other'
        print('probe_error=' + category, flush=True)
        if isinstance(exc, ModuleNotFoundError):
            name = (exc.name or '').split('.')[0]
            if name not in {'telegram', 'ruamel', 'truststore', 'yaml', 'httpx', 'dotenv', 'pydantic', 'openai'}:
                name = 'other'
            print('probe_missing=' + name, flush=True)
        raise SystemExit(1) from None
