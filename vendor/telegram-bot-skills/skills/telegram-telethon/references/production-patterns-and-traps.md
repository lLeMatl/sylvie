# Telethon: Production Patterns and Practitioner Traps

## 1. Bot vs Userbot Entrypoint

```python
import asyncio, os
from telethon import TelegramClient

API_ID = int(os.environ["TG_API_ID"])
API_HASH = os.environ["TG_API_HASH"]
BOT_TOKEN = os.environ.get("TG_BOT_TOKEN")

async def main():
    client = TelegramClient("bot_session", API_ID, API_HASH)
    await client.start(bot_token=BOT_TOKEN)
    try:
        await client.run_until_disconnected()
    finally:
        await client.disconnect()

asyncio.run(main())
```

## 2. Album Forwarding (`events.Album`)

```python
from telethon import events

@client.on(events.Album)
async def on_album(event):
    await client.send_file(event.chat_id, event.messages, caption=event.text or None)
```

## 3. Forced Subscription + Join Request (`UpdateBotChatInviteRequester`)

Telethon v1 has no high-level `ChatJoinRequest` event; handle it via `events.Raw`:

```python
from telethon import events, functions, types, errors

CHANNEL = "@your_channel"
PENDING_REQUESTS: set[int] = set()  # Replace with SQLite/Redis in production

@client.on(events.Raw(types.UpdateBotChatInviteRequester))
async def on_join_request(update):
    PENDING_REQUESTS.add(update.user_id)
    # Optional auto-approve:
    # await client(functions.messages.HideChatJoinRequestRequest(
    #     peer=update.peer, user_id=update.user_id, approved=True
    # ))

async def is_subscribed(client, user_id: int) -> bool:
    try:
        await client.get_permissions(CHANNEL, user_id)
        PENDING_REQUESTS.discard(user_id)
        return True
    except errors.UserNotParticipantError:
        return user_id in PENDING_REQUESTS
```

## 4. Flood-Safe Broadcast

```python
import asyncio
from telethon import errors

async def safe_send(client, peer, text: str):
    while True:
        try:
            return await client.send_message(peer, text)
        except errors.FloodWaitError as e:
            await asyncio.sleep(e.seconds + 1)
        except (errors.UserIsBlockedError, errors.PeerIdInvalidError, errors.ChannelPrivateError):
            return None
```

## 5. Top Practitioner Traps

1. **`ValueError: Could not find the input entity`**: Telethon needs the peer's `access_hash` in its session cache. Warm cache via `await client.get_dialogs()` or resolve via `@username` / invite link, and always prefer `get_input_entity()`.
2. **`AuthKeyDuplicatedError`**: Never run two instances with the same `StringSession` or `.session` file at the same time.
3. **`sqlite3.OperationalError: database is locked`**: Never share one `.session` file across two processes; always close with `async with client:` or `try/finally: await client.disconnect()`.
4. **Unexpected duplicate handler execution**: Telethon executes all matching handlers unless you `raise events.StopPropagation`.
5. **Slow file transfers**: Always install `telethon[cryptg]` (C AES acceleration); without it, `pyaes` caps transfers around ~100 KB/s.
6. **Unnamed `BytesIO` image uploads (`v1.31+`)**: Always set `buf.name = "image.jpg"` before calling `send_file()`.
7. **`event.chat` / `event.sender` returning `None`**: Use `await event.get_chat()` / `await event.get_sender()` instead of assuming cached properties are populated.
