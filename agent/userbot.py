"""Sylvie userbot (MTProto) — Cycle 80.

An OPTIONAL Telethon client that lives inside the VPS agent on its
own thread/event-loop. It lets Sylvie also act as the owner's
Telegram *account* (userbot) next to the bot:

- inbound messages from the account's dialogs are serialized into a
  queue; the agent piggybacks them on its regular Worker poll
  (``userbotEvents``) and the Worker runs them through the exact
  same dispatch pipeline as bot updates;
- outbound jobs (``userbot_send`` / ``userbot_edit`` /
  ``userbot_delete`` / ``userbot_login``) execute here and report
  back through the normal sealed result channel.

Safety rails (enforced Worker-side too): the owner's own outgoing
messages outside the self-chat are never treated as commands, the
feature is off unless API credentials are configured, and the
session file never leaves the VPS (0600, inside the workspace).

Telethon is imported lazily: without it (or without credentials)
the manager reports ``available/configured=False`` and the agent
behaves exactly as before.
"""
import asyncio
import os
import queue
import threading
import time


def _env(name, default=""):
    return os.environ.get(name, default).strip()


def _strip_tags(text):
    import re
    return re.sub(r"</?[a-zA-Z][^>]*>", "", str(text or ""))


class UserbotManager:
    def __init__(self, workspace, client_factory=None):
        self.workspace = workspace
        self.enabled = _env("SYLVIE_USERBOT", "on").lower() != "off"
        self.api_id = _env("TELEGRAM_API_ID") or _env("SYLVIE_TELEGRAM_API_ID")
        self.api_hash = _env("TELEGRAM_API_HASH") or _env("SYLVIE_TELEGRAM_API_HASH")
        sess_dir = os.path.join(str(workspace), ".userbot")
        self.session_path = os.path.join(sess_dir, "sylvie-session")
        self._sess_dir = sess_dir
        self.events = queue.Queue(maxsize=200)
        self.thread = None
        self.loop = None
        self.client = None
        self._client_factory = client_factory
        self._pending_phone = None
        self._entity_cache = {}
        # (chat_id, message_id) of messages WE sent through the account:
        # their NewMessage echoes must never re-enter the pipeline
        # (self-chat loop prevention, agent-side layer).
        self._sent_ids = set()
        self.state = {"started": False, "loggedIn": False, "meId": None,
                      "meUsername": None, "error": None}

    # -- capability probes -------------------------------------------------
    @property
    def configured(self):
        return bool(self.enabled and self.api_id and self.api_hash)

    @property
    def available(self):
        if self._client_factory is not None:
            return True
        try:
            import telethon  # noqa: F401
            return True
        except Exception:
            return False

    def status(self):
        return {
            "available": self.available,
            "configured": self.configured,
            "loggedIn": bool(self.state.get("loggedIn")),
            "meId": self.state.get("meId"),
            "meUsername": self.state.get("meUsername"),
            "error": self.state.get("error"),
        }

    # -- lifecycle ----------------------------------------------------------
    def start(self):
        if self.thread is not None or not self.configured or not self.available:
            return False
        self.thread = threading.Thread(target=self._thread_main, daemon=True,
                                       name="sylvie-userbot")
        self.thread.start()
        return True

    def _make_client(self):
        if self._client_factory is not None:
            return self._client_factory(self.session_path, self.api_id, self.api_hash)
        from telethon import TelegramClient
        os.makedirs(self._sess_dir, exist_ok=True)
        return TelegramClient(self.session_path, int(self.api_id), self.api_hash,
                              device_model="Sylvie Agent", system_version="1")

    def _thread_main(self):
        self.loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self.loop)
        try:
            self.loop.run_until_complete(self._run())
        except Exception as exc:  # never take the agent down with it
            self.state["error"] = "%s: %s" % (type(exc).__name__, str(exc)[:160])
        finally:
            self.state["started"] = False
            self.state["loggedIn"] = False

    async def _run(self):
        client = self._make_client()
        self.client = client
        try:
            from telethon import events as _events
            client.add_event_handler(self._on_event, _events.NewMessage())
        except Exception:
            pass
        await client.connect()
        self.state["started"] = True
        try:
            if await client.is_user_authorized():
                me = await client.get_me()
                self.state["loggedIn"] = True
                self.state["meId"] = getattr(me, "id", None)
                self.state["meUsername"] = getattr(me, "username", None)
                self.state["error"] = None
        except Exception as exc:
            self.state["error"] = "%s: %s" % (type(exc).__name__, str(exc)[:160])
        await asyncio.Future()  # park forever; the loop thread is daemon

    # -- inbound serialization ---------------------------------------------
    def _on_event(self, event):
        try:
            ev = self.serialize_event(event)
            if ev is None:
                return
            try:
                self.events.put_nowait(ev)
            except queue.Full:
                try:
                    self.events.get_nowait()
                    self.events.put_nowait(ev)
                except Exception:
                    pass
        except Exception:
            pass

    def serialize_event(self, event):
        chat = getattr(event, "chat", None)
        sender = getattr(event, "sender", None)
        msg = getattr(event, "message", None)
        if chat is None or msg is None:
            return None
        try:
            from telethon.utils import get_peer_id
            bot_chat_id = get_peer_id(chat)
        except Exception:
            bot_chat_id = getattr(chat, "id", None)
        if bot_chat_id is None:
            return None
        if (bot_chat_id, getattr(msg, "id", None)) in self._sent_ids:
            return None
        self._entity_cache[bot_chat_id] = chat
        if getattr(event, "is_private", False):
            chat_type = "private"
        elif getattr(event, "is_channel", False):
            chat_type = "channel"
        elif getattr(event, "is_group", False):
            chat_type = "group"
        else:
            chat_type = "group"
        text = getattr(msg, "message", None) or getattr(msg, "text", None) or ""
        if not text:
            caption = getattr(msg, "file", None)
            text = ""
        me_name = self.state.get("meUsername") or ""
        mentions = bool(me_name and ("@%s" % me_name).lower() in str(text).lower())
        reply_to = getattr(msg, "reply_to_msg_id", None)
        return {
            "chatId": bot_chat_id,
            "chatType": chat_type,
            "chatTitle": str(getattr(chat, "title", "") or "")[:80],
            "chatUsername": getattr(chat, "username", None),
            "fromId": getattr(sender, "id", None),
            "fromName": str(getattr(sender, "first_name", "") or "")[:60],
            "username": getattr(sender, "username", None),
            "text": str(text)[:4000],
            "outgoing": bool(getattr(event, "out", False)),
            "msgId": getattr(msg, "id", None),
            "replyTo": reply_to,
            "mentionsOwner": mentions,
            "ts": int(time.time()),
            "hasMedia": bool(getattr(msg, "file", None)),
        }

    def drain_events(self, limit=20):
        out = []
        while len(out) < limit:
            try:
                out.append(self.events.get_nowait())
            except queue.Empty:
                break
        return out

    # -- blocking job wrappers (called from the agent poll thread) ----------
    def _call(self, factory, timeout=35):
        if self.loop is None or self.client is None:
            return {"ok": False, "error": "userbot not running"}
        fut = asyncio.run_coroutine_threadsafe(factory(), self.loop)
        try:
            return fut.result(timeout=timeout)
        except Exception as exc:
            return {"ok": False, "error": "%s: %s" % (type(exc).__name__, str(exc)[:160])}

    async def _resolve(self, bot_id, username=None):
        if bot_id in self._entity_cache:
            return self._entity_cache[bot_id]
        candidates = []
        for cand in (bot_id, username and ("@%s" % username)):
            if cand is not None and cand not in candidates:
                candidates.append(cand)
        try:
            raw = str(abs(int(bot_id)))
            if raw.startswith("100") and len(raw) > 3:
                candidates.append(int(raw[3:]))
            candidates.append(abs(int(bot_id)))
        except Exception:
            pass
        for cand in candidates:
            try:
                ent = await self.client.get_entity(cand)
                self._entity_cache[bot_id] = ent
                return ent
            except Exception:
                continue
        return None

    def _flood(self, exc):
        secs = getattr(exc, "seconds", None)
        return {"ok": False, "error": "floodwait %ss" % secs if secs else "floodwait", "floodWait": secs}

    def send_message(self, bot_id, text, reply_to=None, username=None):
        async def go():
            ent = await self._resolve(bot_id, username)
            if ent is None:
                return {"ok": False, "error": "peer not resolvable: %s" % bot_id}
            try:
                sent = await self.client.send_message(ent, text, parse_mode="html", reply_to=reply_to)
            except Exception as exc:
                if type(exc).__name__ == "FloodWaitError":
                    return self._flood(exc)
                sent = await self.client.send_message(ent, _strip_tags(text), reply_to=reply_to)
            self._remember_sent(bot_id, getattr(sent, "id", None))
            return {"ok": True, "messageId": getattr(sent, "id", 0)}
        return self._call(go)

    def _remember_sent(self, bot_id, msg_id):
        if msg_id is None:
            return
        self._sent_ids.add((bot_id, msg_id))
        if len(self._sent_ids) > 1000:
            self._sent_ids = set(list(self._sent_ids)[-500:])

    def send_file(self, bot_id, data_b64, file_name, caption="", reply_to=None, username=None):
        import base64
        async def go():
            ent = await self._resolve(bot_id, username)
            if ent is None:
                return {"ok": False, "error": "peer not resolvable: %s" % bot_id}
            raw = base64.b64decode(data_b64 or "")
            try:
                sent = await self.client.send_file(ent, raw, caption=caption or None,
                                                   parse_mode="html" if caption else None,
                                                   reply_to=reply_to, file_name=file_name or "file")
            except Exception as exc:
                if type(exc).__name__ == "FloodWaitError":
                    return self._flood(exc)
                raise
            self._remember_sent(bot_id, getattr(sent, "id", None))
            return {"ok": True, "messageId": getattr(sent, "id", 0)}
        return self._call(go, timeout=60)

    def edit_message(self, bot_id, msg_id, text, username=None):
        async def go():
            ent = await self._resolve(bot_id, username)
            if ent is None:
                return {"ok": False, "error": "peer not resolvable: %s" % bot_id}
            try:
                await self.client.edit_message(ent, int(msg_id), text, parse_mode="html")
            except Exception as exc:
                if type(exc).__name__ == "FloodWaitError":
                    return self._flood(exc)
                await self.client.edit_message(ent, int(msg_id), text)
            return {"ok": True, "messageId": int(msg_id)}
        return self._call(go)

    def delete_message(self, bot_id, msg_id, username=None):
        async def go():
            ent = await self._resolve(bot_id, username)
            if ent is None:
                return {"ok": False, "error": "peer not resolvable: %s" % bot_id}
            await self.client.delete_messages(ent, [int(msg_id)])
            return {"ok": True}
        return self._call(go)

    # -- login flow ----------------------------------------------------------
    def login_step(self, step, value=""):
        step = str(step or "").strip().lower()

        async def go_start():
            phone = str(value or "").strip()
            if not phone:
                return {"ok": False, "stage": "error", "error": "phone required"}
            await self.client.send_code_request(phone)
            self._pending_phone = phone
            return {"ok": True, "stage": "code_sent"}

        async def go_code():
            if not self._pending_phone:
                return {"ok": False, "stage": "error", "error": "no pending login; send /ublogin <phone> first"}
            try:
                await self.client.sign_in(phone=self._pending_phone, code=str(value or "").strip())
            except Exception as exc:
                if type(exc).__name__ == "SessionPasswordNeededError":
                    return {"ok": True, "stage": "password_needed"}
                return {"ok": False, "stage": "error", "error": "%s: %s" % (type(exc).__name__, str(exc)[:140])}
            return await self._after_login()

        async def go_password():
            try:
                await self.client.sign_in(password=str(value or ""))
            except Exception as exc:
                return {"ok": False, "stage": "error", "error": "%s: %s" % (type(exc).__name__, str(exc)[:140])}
            return await self._after_login()

        async def go_logout():
            try:
                await self.client.log_out()
            except Exception:
                pass
            self.state["loggedIn"] = False
            self.state["meId"] = None
            self.state["meUsername"] = None
            self._pending_phone = None
            return {"ok": True, "stage": "logged_out"}

        runners = {"start": go_start, "code": go_code, "password": go_password, "logout": go_logout}
        fn = runners.get(step)
        if fn is None:
            return {"ok": False, "stage": "error", "error": "unknown login step"}
        if self.loop is None or self.client is None:
            # Login can also bootstrap the connection on demand.
            if not self.start():
                return {"ok": False, "stage": "error", "error": "userbot cannot start (telethon/credentials missing)"}
            for _ in range(50):
                if self.client is not None and self.loop is not None:
                    break
                time.sleep(0.2)
            if self.client is None:
                return {"ok": False, "stage": "error", "error": "userbot client not ready yet; retry in a few seconds"}
        return self._call(fn, timeout=45)

    async def _after_login(self):
        try:
            me = await self.client.get_me()
            self.state["loggedIn"] = True
            self.state["meId"] = getattr(me, "id", None)
            self.state["meUsername"] = getattr(me, "username", None)
        except Exception:
            pass
        self._pending_phone = None
        try:
            if os.path.exists(self.session_path):
                os.chmod(self.session_path, 0o600)
        except Exception:
            pass
        return {"ok": True, "stage": "logged_in", "meUsername": self.state.get("meUsername")}
