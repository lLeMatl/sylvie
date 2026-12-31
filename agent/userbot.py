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
import concurrent.futures
import html
import io
import json
import logging
import os
import queue
import re
import threading
import time
from collections import deque


def _env(name, default=""):
    return os.environ.get(name, default).strip()


def _strip_tags(text):
    return html.unescape(re.sub(r"</?[a-zA-Z][^>]*>", "", str(text or "")))


def _peer_key(bot_id):
    # Cycle 102: Worker jobs carry chatId as a STRING ("9230279480",
    # "-100123...") while the entity/echo caches here are keyed by
    # int (telethon get_peer_id). Without normalization every reply
    # missed the cache, get_entity fell back to a username lookup
    # for a numeric string, and the send died "peer not resolvable"
    # (owner live-fire: login OK, replies never arrive; sender-mock
    # S12 reproduces both the resolve failure and the echo leak).
    if isinstance(bot_id, str):
        s = bot_id.strip()
        if re.fullmatch(r"-?\d{1,20}", s):
            try:
                return int(s)
            except ValueError:
                return bot_id
    return bot_id


_TL_CACHE = None


def _telethon_tl():
    # Cycle 100: lazy (functions, types, password) triple for the
    # raw-invoke login path. Telethon stays optional at import
    # time; the test suite injects fakes via sys.modules.
    global _TL_CACHE
    if _TL_CACHE is None:
        from telethon import functions, types
        import telethon.password as _pwd100
        _TL_CACHE = (functions, types, _pwd100)
    return _TL_CACHE


_RELAY_CONN_CLS = None

# Cycle 95: relay traffic counters (module-level: one userbot per
# process) + a bounded Telethon log tail. When the owner live-fire
# showed stage=connected but send_code wedged for 60s, NOTHING in
# status said whether a single frame had moved — these fields are
# the pipe's vital signs, shipped in every heartbeat.
_RELAY_STATS = {"in": 0, "out": 0, "lastIn": 0.0, "lastOut": 0.0, "opens": 0, "lastClose": ""}


def _relay_stats_snapshot():
    last = max(_RELAY_STATS["lastIn"], _RELAY_STATS["lastOut"])
    return {
        "framesIn": int(_RELAY_STATS["in"]),
        "framesOut": int(_RELAY_STATS["out"]),
        "lastFrameAgeSec": int(time.time() - last) if last else None,
        "relayOpens": int(_RELAY_STATS["opens"]),
        "lastClose": str(_RELAY_STATS.get("lastClose") or ""),
    }


def _task_is_cancelling():
    """True only when the current asyncio Task itself is being cancelled.

    Telethon's MTProtoSender.disconnect() cancels pending RPC Futures, which
    raises asyncio.CancelledError at the ``await`` without marking the outer
    Task as cancelling. Pattern adapted from bchewy/telegram-agent-plugin (MIT).
    """
    try:
        task = asyncio.current_task()
    except Exception:
        task = None
    fn = getattr(task, "cancelling", None) if task is not None else None
    return bool(callable(fn) and fn() > 0)


def _zero_time_offset(client):
    """Clear a skewed MTProtoState.time_offset before disconnecting Telethon.

    Telethon's MTProtoState.reset() preserves time_offset across reconnects,
    which can wedge the sender in a consecutive ignore-storm (-32001).
    Pattern adapted from bchewy/telegram-agent-plugin (MIT).
    """
    try:
        sender = getattr(client, "_sender", None)
        state = getattr(sender, "_state", None)
        if state is None or not hasattr(state, "time_offset"):
            return
        state.time_offset = 0
        if hasattr(state, "_ignore_count"):
            state._ignore_count = 0
    except Exception:
        pass


class _StormMonitor:
    """Detect MTProto ignore-storms from Telethon warnings (MIT, bchewy/telegram-agent-plugin)."""

    def __init__(self, window_sec=30.0, ignore_threshold=12, suppress_sec=30.0):
        self._window = float(window_sec)
        self._threshold = int(ignore_threshold)
        self._suppress = float(suppress_sec)
        self._lock = threading.Lock()
        self._ignores = []
        self._suppressed_until = 0.0

    def observe(self, message):
        text = str(message or "").lower()
        if "too many messages had to be ignored" in text:
            kind = "security"
        elif "very new message" in text or "very old message" in text:
            kind = "ignore"
        else:
            return None
        now = time.monotonic()
        with self._lock:
            if now < self._suppressed_until:
                return None
            if kind == "security":
                self._suppressed_until = now + self._suppress
                self._ignores.clear()
                return "telethon security ignore-storm (time_offset skewed)"
            self._ignores = [t for t in self._ignores if now - t <= self._window]
            self._ignores.append(now)
            if len(self._ignores) < self._threshold:
                return None
            self._ignores.clear()
            self._suppressed_until = now + self._suppress
            return "%d ignored MTProto messages in %.0fs" % (self._threshold, self._window)


_RECENT_LOGS = deque(maxlen=40)
_STORM_CALLBACK = None


class _RecentLogHandler(logging.Handler):
    def emit(self, record):
        try:
            msg = str(record.getMessage() or "")
            if callable(_STORM_CALLBACK):
                _STORM_CALLBACK(msg)
            msg = re.sub(r"\+\d{7,15}", "+***", msg)
            msg = re.sub(r"\b\d{6,12}:[A-Za-z0-9_-]{20,}\b", "<redacted-token>", msg)
            if len(msg) > 180:
                msg = msg[:180]
            _RECENT_LOGS.append("%s %s: %s" % (record.levelname, record.name, msg))
        except Exception:
            pass


_LOG_CAPTURE_READY = False

_log = logging.getLogger("sylvie.userbot")

# Errors that mean "the pipe is broken" (not an answer from Telegram).
_TRANSPORT_ERRORS = (asyncio.TimeoutError, TimeoutError, ConnectionError, OSError, EOFError)
# Cycle 106: relay-pump stall bound (seconds of inbound silence
# before the pipe is declared dead and torn down). Telethon's own
# keepalive pings every ~60s (client/updates.py _keepalive_loop)
# and the manager watchdog pings every 45s, so 150s of silence on
# a healthy pipe is impossible — it means a half-open relay whose
# DC-side socket died silently (owner live-fire: framesIn froze
# while framesOut grew and stage stayed "connected").
try:
    _RELAY_STALL_SEC = max(5.0, float(_env("SYLVIE_MT_STALL_SEC") or 150))
except Exception:
    _RELAY_STALL_SEC = 150.0


def _ensure_log_capture():
    global _LOG_CAPTURE_READY
    if _LOG_CAPTURE_READY:
        return
    _LOG_CAPTURE_READY = True
    try:
        lg = logging.getLogger("telethon")
        lg.addHandler(_RecentLogHandler(level=logging.INFO))
        if lg.level == logging.NOTSET or lg.level > logging.INFO:
            lg.setLevel(logging.INFO)
    except Exception:
        pass


def _recent_logs(n=3):
    try:
        return list(_RECENT_LOGS)[-n:]
    except Exception:
        return []


def _relay_url(relay, ip, port):
    # Cycle 87: normalize the provisioned relay base URL (a trailing
    # slash from SYLVIE_WORKER_URL used to risk a "//telegram/..."
    # path that the Worker route would never match).
    base = str(relay or "").rstrip("/")
    sep = "&" if "?" in base else "?"
    return "%s%shost=%s&port=%s" % (base, sep, ip, port)


def _ws_lib_ok():
    try:
        import websockets  # noqa: F401
        return True
    except Exception:
        return False


def _relay_connection_class():
    """Cycle 86: Telethon transport over the Cloudflare relay.

    The agent speaks WebSocket to the Worker (Durable Object bridge)
    which pipes bytes to the Telegram DC over a TCP socket — the
    MTProto session itself stays here, but every byte rides
    Cloudflare's edge, so VPS->Telegram direct reachability no
    longer matters. Framing is Telethon's own FullPacketCodec, one
    packet per WebSocket binary frame, exactly like ConnectionWs
    would carry it. Imported lazily so the agent stays importable
    without telethon/websockets (tests, stdlib-only fallback).
    """
    global _RELAY_CONN_CLS
    if _RELAY_CONN_CLS is not None:
        return _RELAY_CONN_CLS
    from telethon.network.connection import Connection
    from telethon.network.connection.tcpfull import FullPacketCodec

    class _RelayWsConnection(Connection):
        packet_codec = FullPacketCodec

        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self._ws = None
            self._pump_task = None
            self._closing = False

        async def _teardown_ws(self):
            # Cycle 96: cancel remnants of a previous incarnation and
            # close its socket (bounded) — re-connect safety. The
            # Telethon sender reuses ONE Connection object across
            # reconnects, so connect() must never inherit a live pump
            # feeding the OLD StreamReader.
            cur = asyncio.current_task()
            if self._pump_task is not None and self._pump_task is not cur:
                self._pump_task.cancel()
                try:
                    await asyncio.wait_for(asyncio.shield(self._pump_task), timeout=3)
                except asyncio.CancelledError:
                    # The PUMP's cancellation surfacing in us is
                    # expected (mock-caught Cycle 96); OUR OWN
                    # cancellation must still propagate.
                    _c = asyncio.current_task()
                    _cancelling = getattr(_c, "cancelling", None)
                    if _cancelling is not None and _cancelling():
                        raise
                except Exception:
                    pass
                self._pump_task = None
            if self._ws is not None:
                ws, self._ws = self._ws, None
                try:
                    await asyncio.wait_for(ws.close(), timeout=5)
                except asyncio.CancelledError:
                    _c = asyncio.current_task()
                    _cancelling = getattr(_c, "cancelling", None)
                    if _cancelling is not None and _cancelling():
                        raise
                except Exception:
                    pass

        async def connect(self, timeout=None, ssl=None):
            # Cycle 96: if Telethon still thinks we are connected
            # (re-connect without disconnect — sender reuse), let
            # the base class cancel ITS send/recv tasks first, then
            # kill our pump/socket. Without this the old loops leak
            # into the new incarnation reading the LIVE reader.
            if self._connected:
                try:
                    await super().disconnect()
                except Exception:
                    pass
            await self._teardown_ws()
            import websockets
            relay = _env("SYLVIE_MT_RELAY")
            if not relay:
                raise ConnectionError("SYLVIE_MT_RELAY is not configured")
            token = _env("SYLVIE_AGENT_TOKEN")
            url = _relay_url(relay, self._ip, self._port)
            headers = {"Authorization": "Bearer " + token} if token else {}
            budget = timeout or 20
            # Cycle 87: bounded handshake (open_timeout) so a dead
            # relay fails fast and the manager retry engages, instead
            # of hanging inside Telethon's retry loop. Cycle 97:
            # open_timeout 15 (cold DO + slow VPS DNS headroom) and
            # failures are LOGGED with host+reason — a bare
            # TimeoutError in /ubstatus lastLog told us nothing.
            kw = {"max_size": None, "open_timeout": 15}
            try:
                try:
                    ws = await asyncio.wait_for(
                        websockets.connect(url, additional_headers=headers, **kw),
                        timeout=budget)
                except TypeError:
                    kw.pop("open_timeout", None)
                    try:
                        ws = await asyncio.wait_for(
                            websockets.connect(url, additional_headers=headers, **kw),
                            timeout=budget)
                    except TypeError:
                        ws = await asyncio.wait_for(
                            websockets.connect(url, extra_headers=headers, **kw),
                            timeout=budget)
            except Exception as _exc97:
                try:
                    from urllib.parse import urlparse as _up97
                    _where97 = _up97(url).netloc or "?"
                except Exception:
                    _where97 = "?"
                # Cycle 126: surface the Worker relay's failure
                # stage (X-Relay-Stage header, else error body)
                # when the handshake is rejected — a bare HTTP
                # 500 in /ubstatus lastLog diagnosed nothing.
                # Best-effort getattr chain; logging must never
                # break the raise.
                _stage126 = ""
                try:
                    _resp126 = getattr(_exc97, "response", None)
                    if _resp126 is not None:
                        _hdrs126 = getattr(_resp126, "headers", None) or {}
                        try:
                            _stage126 = _hdrs126.get("X-Relay-Stage") or _hdrs126.get("x-relay-stage") or ""
                        except Exception:
                            _stage126 = ""
                        if not _stage126:
                            _body126 = getattr(_resp126, "body", None)
                            if _body126:
                                _stage126 = str(_body126)[:60]
                except Exception:
                    _stage126 = ""
                try:
                    self._log.warning("relay ws open to %s failed: %s: %s%s",
                                      _where97, type(_exc97).__name__, str(_exc97)[:120],
                                      (" [relay stage: %s]" % _stage126) if _stage126 else "")
                except Exception:
                    pass
                raise
            self._ws = ws
            self._closing = False
            _RELAY_STATS["opens"] += 1
            _RELAY_STATS["lastClose"] = ""
            self._reader = asyncio.StreamReader(limit=2 ** 24)
            self._codec = self.packet_codec(self)
            self._init_conn()
            # Cycle 96: Telethon never clears its queues on
            # disconnect — the previous incarnation's recv error
            # (e.g. pump EOF) would otherwise be delivered to the
            # NEW incarnation's first recv() (mock-caught: stale
            # IncompleteReadError poisoning a healthy reconnect).
            # Drain both sides; a fresh pipe starts clean.
            for _qname in ("_recv_queue", "_send_queue"):
                _q = getattr(self, _qname, None)
                if _q is not None:
                    while not _q.empty():
                        try:
                            _q.get_nowait()
                        except Exception:
                            break
            self._connected = True
            loop = asyncio.get_running_loop()
            self._send_task = loop.create_task(self._send_loop())
            self._recv_task = loop.create_task(self._recv_loop())
            self._pump_task = loop.create_task(self._pump_frames())

        async def _pump_frames(self):
            # Cycle 96: bind THIS incarnation's socket+reader at
            # start. Attribute lookups in the loop/finally would
            # let a dying pump feed/EOF the NEXT incarnation's
            # reader if teardown timed out.
            # Cycle 106: bounded recv. A half-open relay (WS alive,
            # DO socket to the DC silently dead) starved every
            # invoke behind stage=connected forever; now silence
            # beyond _RELAY_STALL_SEC tears the pipe down (finally
            # feeds EOF) so invokes fail fast and the watchdog /
            # _invoke_retry rebuild onto a fresh socket.
            _ws = self._ws
            _reader = self._reader
            try:
                while True:
                    msg = await asyncio.wait_for(_ws.recv(), timeout=_RELAY_STALL_SEC)
                    if isinstance(msg, (bytes, bytearray)):
                        _RELAY_STATS["in"] += 1
                        _RELAY_STATS["lastIn"] = time.time()
                        _reader.feed_data(bytes(msg))
            except (asyncio.TimeoutError, TimeoutError):
                _RELAY_STATS["lastClose"] = "stall-timeout %.0fs" % _RELAY_STALL_SEC
                try:
                    self._log.warning("relay pump silent %.0fs — tearing down dead pipe", _RELAY_STALL_SEC)
                except Exception:
                    pass
            except asyncio.CancelledError:
                raise
            except Exception as _pexc:
                _code = getattr(_pexc, "code", None)
                _reason = getattr(_pexc, "reason", None)
                _RELAY_STATS["lastClose"] = ("%s:%s %s" % (type(_pexc).__name__, _code or "", _reason or str(_pexc)))[:100].strip()
                try:
                    self._log.info("relay pump closed: %s", _RELAY_STATS["lastClose"])
                except Exception:
                    pass
            finally:
                try:
                    _reader.feed_eof()
                except Exception:
                    pass

        async def _send_loop(self):
            try:
                while self._connected and not getattr(self, "_closing", False):
                    data = await self._send_queue.get()
                    if getattr(self, "_closing", False):
                        break
                    # Cycle 96: bounded send — a dead peer must fail
                    # the loop fast, never wedge the queue forever.
                    await asyncio.wait_for(self._ws.send(self._codec.encode_packet(data)), timeout=15)
                    _RELAY_STATS["out"] += 1
                    _RELAY_STATS["lastOut"] = time.time()
            except asyncio.CancelledError:
                pass
            except Exception as exc:
                _RELAY_STATS["lastClose"] = ("send:%s %s" % (type(exc).__name__, str(exc)))[:100].strip()
                try:
                    self._log.info("relay send loop ended: %s", exc)
                except Exception:
                    pass
                if not getattr(self, "_closing", False):
                    await self.disconnect()

        async def disconnect(self):
            # Cycle 96: kill our side first (pump + socket), then let
            # Telethon cancel its send/recv tasks — the old order
            # raced feed-after-EOF between the two.
            if getattr(self, "_closing", False):
                return
            self._closing = True
            await self._teardown_ws()
            try:
                await super().disconnect()
            except Exception:
                pass

    _RELAY_CONN_CLS = _RelayWsConnection
    return _RELAY_CONN_CLS


class _EditedShim121:
    # Cycle 121: adapts a Telethon MessageEdited event to the
    # shape _on_event/serialize_event expect (.message plus
    # delegated chat/sender/attrs), flagged _sylvie_edited.
    def __init__(self, orig, message):
        self._orig121 = orig
        self.message = message
        self._sylvie_edited = True

    def __getattr__(self, name):
        return getattr(self._orig121, name)


class UserbotManager:
    def __init__(self, workspace, client_factory=None, proxy_provider=None, wake_callback=None):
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
        self._proxy_provider = proxy_provider  # Cycle 106: harvested-proxy fallback source (callable or None)
        self._wake_callback = wake_callback
        self._pending_phone = None
        self._pending_hash = None  # Cycle 98: survives client rebuilds
        self._entity_cache = {}
        # (chat_id, message_id) of messages WE sent through the account:
        # their NewMessage echoes must never re-enter the pipeline
        # (self-chat loop prevention, agent-side layer).
        self._sent_ids = {}  # insertion-ordered
        # Cycle 121: persist sent-ids across restarts. RAM-only
        # made reply-to-own detection (and echo suppression)
        # cold after every agent restart.
        self._sent_ids_file = os.path.join(sess_dir, "sent-ids.json")
        try:
            if os.path.isfile(self._sent_ids_file):
                with open(self._sent_ids_file, encoding="utf-8") as _fh121:
                    for _pair121 in json.load(_fh121):
                        if isinstance(_pair121, (list, tuple)) and len(_pair121) == 2:
                            self._sent_ids[(_peer_key(_pair121[0]), _pair121[1])] = True
        except Exception:
            pass
        self._action_tasks = {}
        self._send_lock = None  # created on the userbot loop
        self._relay_failures = 0
        # Cycle 108/109 restored: inbound-event observability +
        # last job outcome (heartbeat -> /ubstatus).
        self._events_seen = 0
        self._events_queued = 0
        self._events_drained = 0
        self._last_event_at = None
        self._last_event_chatId = None
        self._last_job_error = None
        self._last_job_ok_at = None
        self._jobs_unseal_dropped = 0
        # Cycle 114: handler-level diagnostics — where events die.
        self._updates_seen = 0
        self._serialize_dropped = 0
        self._serialize_drop_reason = None
        self._lock_timeouts = 0
        # Cycle 116: sender/loop/pts telemetry (where updates die).
        self._sender_updates = 0
        self._sender_last_update = None
        self._local_pts = None
        self._server_pts = None
        self._pts_verdict = None
        self._update_loop_error = None
        # Cycle 117: latency telemetry (event->queue, job exec).
        self._last_queue_ms = None
        self._last_job_ms = None
        self._last_finalize_ms = None
        # Cycle 113: VPS->Telegram tunnel endpoint, parsed
        # once; credentials never leave this process.
        self._tunnel_error = None  # before spec parse (it may set a reason)
        self._tunnel = self._tunnel_spec()
        self._tunnel_failures = 0
        self._login_reconnecting = False
        # >0 while a login step owns the client: the monitor must not
        # replace or disconnect it (e.g. during Telethon's DC switch,
        # when is_connected() is legitimately False for a while).
        self._login_busy = 0
        # >0 while an outbound/lookup RPC is in flight in _call():
        # prevents the background watchdog from pulling the sender out
        # from under an active send_message (which cancels pending RPCs
        # with asyncio.CancelledError).
        self._active_rpc = 0
        self._storm_reset_needed = False
        self._storm_monitor = _StormMonitor()
        self._reconnect_lock = None
        global _STORM_CALLBACK
        def _on_telethon_log(msg):
            reason = self._storm_monitor.observe(msg)
            if reason:
                self._storm_reset_needed = True
                try:
                    _log.warning("telethon storm detected: %s", reason)
                except Exception:
                    pass
        _STORM_CALLBACK = _on_telethon_log
        _ensure_log_capture()
        self._proxy = self._proxy_tuple()
        self.state = {"started": False, "loggedIn": False, "meId": None,
                      "meUsername": None, "error": None, "stage": "idle",
                      "transport": None}

    @staticmethod
    def _proxy_tuple(raw=None):
        # Cycle 84: MTProto must ride the same bypass as the agent's
        # HTTP egress — a direct VPS->Telegram-DC path can be slow or
        # blocked, which presented as a bare futures TimeoutError.
        # Proxy credentials are parsed for host/port only, never kept.
        if raw is None:
            raw = _env("SYLVIE_AGENT_PROXY") or _env("SYLVIE_USERBOT_PROXY")
        if not raw:
            return None
        try:
            from urllib.parse import urlparse
            u = urlparse(raw if "://" in raw else "http://" + raw)
            scheme = (u.scheme or "http").lower()
            if scheme == "https":
                scheme = "http"
            if scheme not in ("http", "socks5", "socks4"):
                return None
            if not u.hostname or not u.port:
                return None
            return (scheme, u.hostname, int(u.port))
        except Exception:
            return None

    def _active_proxy(self):
        # Cycle 106: the MTProto proxy tuple — env proxy first
        # (SYLVIE_AGENT_PROXY / SYLVIE_USERBOT_PROXY, parsed at init),
        # then the injected provider (egress pool pick: URL string or
        # ready tuple). Never raises: transport selection must not
        # die on a flaky pool.
        if getattr(self, "_proxy", None):
            return self._proxy
        provider = getattr(self, "_proxy_provider", None)
        if provider is None:
            return None
        try:
            got = provider()
        except Exception:
            return None
        if not got:
            return None
        if isinstance(got, tuple):
            return got
        return self._proxy_tuple(str(got))

    def _tunnel_spec(self, raw=None):
        # Cycle 113: parse the VPS->Telegram tunnel endpoint.
        # Accepted: socks5/socks4/http(s)://[user:pass@]host:port,
        # tg://socks?server=&port=&user=&pass= and
        # tg://proxy?server=&port=&secret= links,
        # mtproto://host:port?secret=dd<32hex> (Telethon-native
        # randomized-intermediate), and bare host:port (socks5).
        # An "ee" fakeTLS secret is rejected with a reason:
        # Telethon strips ee/dd and speaks plain obfuscated
        # MTProto, which ee-only proxies (mtg) refuse — a silent
        # downgrade would look configured yet never connect.
        # Credentials stay in this dict only (never in status).
        if raw is None:
            raw = _env("SYLVIE_TELEGRAM_TUNNEL") or _env("SYLVIE_USERBOT_TUNNEL")
        if not raw:
            return None
        try:
            from urllib.parse import urlparse, parse_qs, unquote
            raw = str(raw).strip()
            if raw.startswith("tg://"):
                q = parse_qs(urlparse(raw).query)
                def _g(k):
                    v = q.get(k) or [""]
                    return unquote(v[0])
                host, port = _g("server"), _g("port")
                if not host or not port:
                    raise ValueError("tg link missing server/port")
                if _g("secret"):
                    sec = _g("secret")
                    if sec[:2].lower() == "ee":
                        self._tunnel_error = "ee fakeTLS secret unsupported by Telethon (use dd secret or socks5:// tunnel)"
                        return None
                    return {"kind": "mtproto-dd", "host": host, "port": int(port), "secret": sec}
                return {"kind": "socks5", "host": host, "port": int(port),
                        "username": _g("user") or None, "password": _g("pass") or None}
            u = urlparse(raw if "://" in raw else "socks5://" + raw)
            scheme = (u.scheme or "socks5").lower()
            if scheme == "mtproto":
                if not u.hostname or not u.port:
                    raise ValueError("mtproto tunnel missing host/port")
                secret = (parse_qs(u.query).get("secret") or [""])[0].strip()
                if not secret:
                    raise ValueError("mtproto tunnel missing secret")
                if secret[:2].lower() == "ee":
                    self._tunnel_error = "ee fakeTLS secret unsupported by Telethon (use dd secret or socks5:// tunnel)"
                    return None
                kind = "mtproto-dd" if secret[:2].lower() == "dd" else "mtproto-plain"
                return {"kind": kind, "host": u.hostname, "port": int(u.port), "secret": secret}
            if scheme == "https":
                scheme = "http"
            if scheme not in ("http", "socks5", "socks4"):
                self._tunnel_error = "unsupported tunnel scheme: %s" % scheme
                return None
            if not u.hostname or not u.port:
                raise ValueError("tunnel missing host/port")
            return {"kind": scheme, "host": u.hostname, "port": int(u.port),
                    "username": unquote(u.username) if u.username else None,
                    "password": unquote(u.password) if u.password else None}
        except Exception as exc:
            self._tunnel_error = "%s: %s" % (type(exc).__name__, str(exc)[:100])
            return None

    def _active_tunnel(self):
        # Cycle 113: parsed tunnel spec while healthy. Three
        # consecutive connect failures mark it down and the
        # relay/proxy chain takes over (same discipline as the
        # relay-failure counter); a proven round trip resets it.
        spec = getattr(self, "_tunnel", None)
        if not spec:
            return None
        if int(getattr(self, "_tunnel_failures", 0) or 0) >= 3:
            return None
        return spec

    def _note_unseal_drop(self):
        # Cycle 109 restored: sealed jobs dropped at unseal
        # (key mismatch) — counted so /ubstatus proves the loss.
        self._jobs_unseal_dropped = int(getattr(self, "_jobs_unseal_dropped", 0) or 0) + 1

    def _note_job_result(self, res):
        # Cycle 109 restored: last userbot job outcome.
        try:
            if isinstance(res, dict):
                if res.get("ok"):
                    self._last_job_ok_at = time.time()
                elif res.get("error"):
                    self._last_job_error = str(res.get("error"))[:160]
        except Exception:
            pass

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
        snap = _relay_stats_snapshot()
        # Cycle 116: update-loop liveness (sync-safe read).
        _lh116s = getattr(getattr(self, "client", None), "_updates_handle", None)
        _loop_alive116 = None
        if _lh116s is not None:
            try:
                _loop_alive116 = not _lh116s.done()
            except Exception:
                _loop_alive116 = None
        return {
            "available": self.available,
            "configured": self.configured,
            "loggedIn": bool(self.state.get("loggedIn")),
            "meId": self.state.get("meId"),
            "meUsername": self.state.get("meUsername"),
            "error": self.state.get("error"),
            "stage": self.state.get("stage"),
            "proxyUsed": bool(getattr(self, "_proxy", None)),
            "transport": self.state.get("transport"),
            # Cycle 87: WHY the relay is (not) engaged must be visible
            # in /ubstatus — env present? websockets importable in
            # THIS interpreter? how many relay attempts already failed?
            "relayEnv": bool(_env("SYLVIE_MT_RELAY")),
            "wsLib": _ws_lib_ok(),
            "relayFailures": int(getattr(self, "_relay_failures", 0) or 0),
            # Cycle 106: fallback state — relay declared down (3+
            # straight failures) and whether a proxy bypass exists.
            "relayDown": int(getattr(self, "_relay_failures", 0) or 0) >= 3,
            "proxyFallback": bool(getattr(self, "_proxy", None) or getattr(self, "_proxy_provider", None) or getattr(self, "_tunnel", None)),
            "stallSec": _RELAY_STALL_SEC,
            # Cycle 95: pipe vital signs (is the relay actually
            # flowing? is the stage honest? what did Telethon say?)
            "connAlive": (self.state.get("stage") == "connected"
                          and (self.client is None or self._client_alive(self.client))),
            "framesIn": snap["framesIn"],
            "framesOut": snap["framesOut"],
            "lastFrameAgeSec": snap["lastFrameAgeSec"],
            "lastClose": snap.get("lastClose") or "",
            "lastLog": _recent_logs(3),
            # Cycle 108/109 restored: inbound vital signs.
            "eventsSeen": int(getattr(self, "_events_seen", 0) or 0),
            "eventsQueued": int(getattr(self, "_events_queued", 0) or 0),
            "eventsDrained": int(getattr(self, "_events_drained", 0) or 0),
            "lastEventAgeSec": (int(time.time() - self._last_event_at) if getattr(self, "_last_event_at", None) else None),
            "lastEventChatId": getattr(self, "_last_event_chatId", None),
            "lastJobError": getattr(self, "_last_job_error", None),
            "lastJobOkAgeSec": (int(time.time() - self._last_job_ok_at) if getattr(self, "_last_job_ok_at", None) else None),
            "jobsUnsealDropped": int(getattr(self, "_jobs_unseal_dropped", 0) or 0),
            # Cycle 113: tunnel state (host:port only, never credentials).
            "tunnelConfigured": (True if getattr(self, "_tunnel", None) else (False if (_env("SYLVIE_TELEGRAM_TUNNEL") or _env("SYLVIE_USERBOT_TUNNEL")) else None)),
            "tunnelDown": (bool(getattr(self, "_tunnel", None)) and int(getattr(self, "_tunnel_failures", 0) or 0) >= 3),
            "tunnelHost": ("%s:%s" % (self._tunnel.get("host"), self._tunnel.get("port"))) if getattr(self, "_tunnel", None) else None,
            "tunnelError": getattr(self, "_tunnel_error", None),
            # Cycle 114: handler diagnostics (where events die).
            "updatesSeen": int(getattr(self, "_updates_seen", 0) or 0),
            "serializeDropped": int(getattr(self, "_serialize_dropped", 0) or 0),
            "serializeDropReason": getattr(self, "_serialize_drop_reason", None),
            "lockTimeouts": int(getattr(self, "_lock_timeouts", 0) or 0),
            "catchUps": int(getattr(self, "_catch_ups", 0) or 0),
            # Cycle 116: sender/loop/pts telemetry.
            "senderUpdates": int(getattr(self, "_sender_updates", 0) or 0),
            "senderLastUpdate": getattr(self, "_sender_last_update", None),
            "updateLoopAlive": _loop_alive116,
            "updateLoopError": getattr(self, "_update_loop_error", None),
            "localPts": getattr(self, "_local_pts", None),
            "serverPts": getattr(self, "_server_pts", None),
            "ptsVerdict": getattr(self, "_pts_verdict", None),
            # Cycle 117: latency telemetry.
            "lastQueueMs": getattr(self, "_last_queue_ms", None),
            "lastJobMs": getattr(self, "_last_job_ms", None),
            "lastFinalizeMs": getattr(self, "_last_finalize_ms", None),
        }

    # -- lifecycle ----------------------------------------------------------
    def start(self):
        if (self.thread is not None and self.thread.is_alive()) or not self.configured or not self.available:
            return False
        self.thread = threading.Thread(target=self._thread_main, daemon=True,
                                       name="sylvie-userbot")
        self.thread.start()
        return True

    def _transport_kind(self):
        # Cycle 86: the Cloudflare relay is the primary transport when
        # provisioned (SYLVIE_MT_RELAY from the deploy workflow), then
        # the env proxy, then direct. The choice is reported in the
        # heartbeat so /ubstatus can show which path is in use.
        # Cycle 97: NEVER fall back to DIRECT while a relay is
        # configured (direct cannot reach Telegram from this VPS);
        # the old "< 2 failures" rule died permanently on transient
        # errors. Cycle 106: after 3 CONSECUTIVE relay failures —
        # the counter resets only on a proven round trip (ping /
        # probe success), not on a bare WS handshake — a proxy
        # bypass takes over: the env proxy (SYLVIE_AGENT_PROXY,
        # usually the same bypass the deploy workflow provisions)
        # or the egress pool's healthy pick. If the proxy dies too,
        # _run resets the counter and the relay gets a fresh chance:
        # the two paths alternate under backoff instead of one
        # corpse owning the userbot forever.
        # Cycle 113: an operator-configured tunnel
        # (SYLVIE_TELEGRAM_TUNNEL) is primary while healthy;
        # relay/proxy remain automatic fallbacks when down.
        if self._active_tunnel():
            return "tunnel"
        relay_ok = bool(_env("SYLVIE_MT_RELAY")) and _ws_lib_ok()
        if relay_ok and int(getattr(self, "_relay_failures", 0) or 0) < 3:
            return "relay"
        if self._active_proxy():
            return "proxy"
        if relay_ok:
            return "relay"
        return "direct"

    def _protect_session(self):
        # Telethon stores the account key in "<session_path>.session".
        for path, mode in ((self._sess_dir, 0o700), (self.session_path + ".session", 0o600)):
            try:
                if os.path.exists(path):
                    os.chmod(path, mode)
            except OSError:
                pass

    def _make_client(self):
        kind = self._transport_kind()
        self.state["transport"] = kind
        if self._client_factory is not None:
            if kind == "tunnel":
                spec = self._active_tunnel() or {}
                if spec.get("kind") in ("mtproto-dd", "mtproto-plain"):
                    _fx = (spec.get("host"), int(spec.get("port")), spec.get("secret"))
                elif spec.get("kind"):
                    _fx = (spec["kind"], spec["host"], int(spec["port"]))
                else:
                    _fx = self._active_proxy()
                try:
                    return self._client_factory(self.session_path, self.api_id, self.api_hash, _fx)
                except TypeError:
                    return self._client_factory(self.session_path, self.api_id, self.api_hash)
            try:
                return self._client_factory(self.session_path, self.api_id, self.api_hash, self._active_proxy())
            except TypeError:
                return self._client_factory(self.session_path, self.api_id, self.api_hash)
        from telethon import TelegramClient
        # Cycle 98: Telethon's check_prime_and_good fast-path accepts
        # the standard MTProto prime only for g in (3,4,5,7); Telegram's
        # real SRP parameter g=2 falls into a Pollard-rho factorization
        # of a prime that practically never terminates (verified:
        # >90s and counting) — sign_in(password=...) would hang inside
        # compute_check and wedge the manager loop thread forever.
        # Short-circuit exactly the standard prime + g=2, pinned by
        # sha256. Any other parameters take Telethon's original path.
        try:
            import hashlib as _hl98
            import telethon.password as _pwd98
            if not getattr(_pwd98, "_sylvie98_patched", False):
                _orig_cpg98 = _pwd98.check_prime_and_good
                def _cpg98(prime_bytes, g):
                    if g == 2 and _hl98.sha256(bytes(prime_bytes)).hexdigest() == "02f85e7687fc6f33ba678226a963b3c8a191b47c890cf30debe17c1d623b5af1":
                        return
                    return _orig_cpg98(prime_bytes, g)
                _pwd98.check_prime_and_good = _cpg98
                _pwd98._sylvie98_patched = True
        except Exception:
            pass
        os.makedirs(self._sess_dir, exist_ok=True)
        # Cycle 96: auto_reconnect=False — the MANAGER owns the
        # lifecycle (monitor + fresh client). Telethon's internal
        # sender reconnect fought the watchdog/_force_reconnect
        # (owner live-fire: code_sent OK, then sign_in wedged while
        # both sides reconnected the same client — "Not
        # disconnecting (already have no connection)").
        # Cycle 97: connection_retries=0 — exactly ONE Telethon
        # attempt per client.connect() (sender-mock-verified:
        # retries=5 ⇒ 6 attempts × ~10s, blowing the manager's 30s
        # bound and manufacturing fake relay failures). The _run
        # loop owns retry cadence with backoff.
        kwargs = dict(device_model="Sylvie Agent", system_version="1",
                      flood_sleep_threshold=30, connection_retries=0, retry_delay=2,
                      auto_reconnect=False,
                      # Cycle 115: resync pts on every connect. Without
                      # it, a session pts ahead of the server makes
                      # Telethon's MessageBox silently drop EVERY
                      # pushed update (updatesSeen stuck at 0 while
                      # frames/RPCs flow fine) — the live-fire bug.
                      catch_up=True)
        if kind == "tunnel":
            spec = self._active_tunnel() or {}
            if spec.get("kind") in ("mtproto-dd", "mtproto-plain"):
                try:
                    from telethon.network.connection import (ConnectionTcpMTProxyRandomizedIntermediate as _MTDD,
                                                             ConnectionTcpMTProxyAbridged as _MTAB)
                    kwargs["connection"] = _MTDD if spec.get("kind") == "mtproto-dd" else _MTAB
                    kwargs["proxy"] = (spec.get("host"), int(spec.get("port")), spec.get("secret"))
                except Exception as exc:
                    self._tunnel_error = "mtproto tunnel unavailable: %s: %s" % (type(exc).__name__, str(exc)[:100])
            elif spec.get("kind"):
                _scheme = "http" if spec["kind"] == "http" else spec["kind"]
                if spec.get("username"):
                    kwargs["proxy"] = (_scheme, spec["host"], int(spec["port"]), True, spec.get("username") or "", spec.get("password") or "")
                else:
                    kwargs["proxy"] = (_scheme, spec["host"], int(spec["port"]), True)
        elif kind == "relay":
            kwargs["connection"] = _relay_connection_class()
        elif kind == "proxy":
            _px106 = self._active_proxy()
            if _px106:
                kwargs["proxy"] = _px106
            else:
                # provider evaporated between selection and build —
                # direct is still better than no client at all.
                self.state["transport"] = "direct"
        client = TelegramClient(self.session_path, int(self.api_id), self.api_hash, **kwargs)
        self._protect_session()
        return client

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

    def _client_alive(self, client):
        # Cycle 95: Telethon's own liveness flag. Test doubles
        # without is_connected() are assumed alive (the traffic
        # counters + keepalive invoke still watch the pipe).
        fn = getattr(client, "is_connected", None)
        if not callable(fn):
            return True
        try:
            return bool(fn())
        except Exception:
            return False

    def _new_client(self):
        client = self._make_client()
        try:
            from telethon import events as _events
            client.add_event_handler(self._on_event, _events.NewMessage())
            _ME121 = getattr(_events, "MessageEdited", None)  # Cycle 121
            if _ME121 is not None:
                client.add_event_handler(self._on_edited_event121, _ME121())
        except Exception:
            pass
        self._wrap_sender_updates(client)  # Cycle 116 telemetry
        self.client = client
        return client

    def _wrap_sender_updates(self, client):
        # Cycle 116: count update packets the Telethon SENDER
        # parses (before MessageBox). senderUpdates==0 with
        # frames flowing => packets never become updates
        # (transport/sender layer); >0 with updatesSeen==0 =>
        # MessageBox/update-loop is eating them.
        try:
            sender = getattr(client, "_sender", None)
            if sender is None or getattr(sender, "_sylvie116_wrapped", False):
                return
            orig = getattr(sender, "_handle_update", None)
            if not callable(orig):
                return
            async def _wrapped(message, _orig=orig, _self=self):
                _self._sender_updates = getattr(_self, "_sender_updates", 0) + 1
                try:
                    _self._sender_last_update = type(getattr(message, "obj", None)).__name__
                except Exception:
                    pass
                return await _orig(message)
            sender._handle_update = _wrapped
            sender._sylvie116_wrapped = True
        except Exception:
            pass

    async def _catch_up_quiet(self, client):
        # Cycle 115: forced pts resync — catch_up() enqueues
        # UpdatesTooLong, Telethon's update loop then runs
        # getDifference and re-syncs pts from server state,
        # healing ahead/behind drift and fetching anything
        # missed while push was broken. Never raises.
        fn = getattr(client, "catch_up", None)
        if not callable(fn):
            return False
        try:
            await asyncio.wait_for(fn(), timeout=10)
            self._catch_ups = getattr(self, "_catch_ups", 0) + 1
            return True
        except Exception:
            return False

    async def _pts_resync_quiet(self, client):
        # Cycle 116: decisive pts healing + telemetry. Read the
        # server GetState, compare with MessageBox local pts;
        # if local is AHEAD, pushed updates are silently ignored
        # (apply_pts_info drop) — force set_state to the server
        # state (queued backlog then applies), then catch_up()
        # to pull anything missed. Never raises.
        verdict = "unknown"
        try:
            funcs = _telethon_tl()[0]
            st = await asyncio.wait_for(client(funcs.updates.GetStateRequest()), timeout=10)
            server_pts = int(getattr(st, "pts", 0) or 0)
            self._server_pts = server_pts
            mb = getattr(client, "_message_box", None)
            local_pts = None
            if mb is not None:
                acct_state = None
                try:
                    from telethon._updates.messagebox import ENTRY_ACCOUNT as _EA116
                    acct_state = (getattr(mb, "map", None) or {}).get(_EA116)
                except Exception:
                    acct_state = None
                if acct_state is None:
                    for _k, _v in (getattr(mb, "map", None) or {}).items():
                        if not isinstance(_k, int):
                            acct_state = _v
                            break
                if acct_state is not None:
                    local_pts = int(getattr(acct_state, "pts", 0) or 0)
            self._local_pts = local_pts
            if local_pts is None:
                verdict = "no-local-state"
            elif local_pts > server_pts:
                verdict = "ahead+%d" % (local_pts - server_pts)
                try:
                    set_state = getattr(mb, "set_state", None)
                    if callable(set_state):
                        set_state(st)
                except Exception:
                    pass
            elif local_pts == server_pts:
                verdict = "equal"
            else:
                verdict = "behind-%d" % (server_pts - local_pts)
            self._pts_verdict = verdict
        except Exception:
            pass
        await self._catch_up_quiet(client)
        return verdict

    async def _ping(self, client, timeout=8):
        # A REAL round trip. is_user_authorized() is cached by Telethon
        # after its first answer and then sends nothing, so it can
        # neither prove the pipe nor keep it warm.
        try:
            request = _telethon_tl()[0].help.GetNearestDcRequest()
        except (ImportError, AttributeError):
            await asyncio.wait_for(client.is_user_authorized(), timeout=timeout)
            return
        await asyncio.wait_for(client(request), timeout=timeout)

    async def _connect_and_check(self, client, conn_timeout, proof_timeout, proof, phase):
        try:
            await asyncio.wait_for(client.connect(), timeout=conn_timeout)
        except (asyncio.TimeoutError, TimeoutError):
            raise TimeoutError("%s connect timed out after %ss (%s)" % (phase, conn_timeout, self._login_diag())) from None
        except (ConnectionError, OSError, EOFError):
            return False
        # connect() is a silent no-op on a sender that believes it is
        # still connected, and can leave a broken sender down.
        if not self._client_alive(client):
            return False
        if proof:
            try:
                await self._ping(client, proof_timeout)
            except _TRANSPORT_ERRORS:
                return False
            except Exception:
                pass  # an RPC error still proves the pipe works
        return True

    async def _force_reconnect(self, disc_timeout=5, conn_timeout=25, proof_timeout=8,
                               proof=True, phase="force_reconnect"):
        # Cycle 95: bounded disconnect+connect on the same client
        # (session auth key persists). If that object does not come
        # back, replace it with a fresh one instead of declaring it
        # connected. Cycle 111: serialized via _reconnect_lock so
        # concurrent RPC/watchdog callers never open a second session
        # on the same auth key.
        if self._reconnect_lock is None:
            self._reconnect_lock = asyncio.Lock()
        async with self._reconnect_lock:
            self._login_reconnecting = True
            self.state["stage"] = "reconnecting"
            try:
                # Cycle 99: only disconnect a LIVE client (or storm-poisoned one).
                if self.client is not None and (self._client_alive(self.client) or self._storm_reset_needed):
                    await self._quiet_disconnect(self.client, disc_timeout)
                if self._storm_reset_needed and self.client is not None:
                    self._new_client()
                self._storm_reset_needed = False
                if self.client is not None and not await self._connect_and_check(
                        self.client, conn_timeout, proof_timeout, proof, phase):
                    await self._quiet_disconnect(self.client, disc_timeout)
                    self._new_client()
                    if not await self._connect_and_check(self.client, conn_timeout, proof_timeout, proof, phase):
                        raise ConnectionError("%s: fresh client could not connect (%s)" % (phase, self._login_diag()))
                self.state["stage"] = "connected"
            except Exception:
                self.state["stage"] = "disconnected"
                raise
            finally:
                self._login_reconnecting = False

    async def _quiet_disconnect(self, client, timeout):
        _zero_time_offset(client)
        disc = getattr(client, "disconnect", None)
        if callable(disc):
            try:
                await asyncio.wait_for(disc(), timeout=timeout)
            except asyncio.CancelledError:
                if _task_is_cancelling():
                    raise
            except Exception:
                pass

    def _login_diag(self):
        # Cycle 98: one-line diagnostics for tagged login errors.
        # Contains "framesIn=" so the Worker's diagnostics branch
        # surfaces the detail verbatim to the owner.
        snap = _relay_stats_snapshot()
        return ("stage=%s framesIn=%s framesOut=%s lastFrameAge=%ss transport=%s%s" % (
            self.state.get("stage") or "?", snap["framesIn"], snap["framesOut"],
            snap["lastFrameAgeSec"], self.state.get("transport") or "?",
            (" close=" + snap["lastClose"]) if snap.get("lastClose") else ""))

    async def _probe_authorized(self, timeout=10):
        # Cycle 98: authorized? via get_me — ALWAYS invokes, unlike
        # is_user_authorized whose _authorized cache would poison
        # the probe with a pre-login False. Used after a sign_in
        # timeout: the request may have landed server-side (code
        # consumed, response lost); blindly resubmitting the same
        # code then fails PhoneCodeInvalid. Sender-mock-verified.
        try:
            me = await asyncio.wait_for(self.client.get_me(), timeout=timeout)
            return bool(me)
        except Exception:
            return False

    async def _invoke_retry(self, make_coro, timeout=15, retry_timeout=None,
                            phase="invoke", is_done=None, disc_timeout=5,
                            conn_timeout=25, probe_timeout=10):
        # Cycle 95: one forced reconnect + retry when an invoke
        # times out on a stale connection. Non-timeout errors
        # (wrong code, flood, password-needed…) propagate untouched.
        # Cycle 97: EOFError included — with auto_reconnect=False a
        # dead pipe cancels pending invokes with the recv error,
        # asyncio.IncompleteReadError (an EOFError, NOT an OSError;
        # sender-mock-verified: pipe death mid-connect raises
        # exactly that, instantly). This class was the owner's bare
        # "IncompleteReadError: 0 bytes…" on /ublogin.
        # Cycle 98: asymmetric budgets (fast first attempt, patient
        # retry), an is_done probe after reconnect (a timed-out
        # sign_in may already have succeeded server-side — check
        # before blindly resubmitting a single-use code), and
        # phase-tagged final timeouts. Login composition:
        # wait(5) + first(10) + probe(10) [+ force(2+18) + probe(10)
        # + retry(18) on dead pipes] fits the ~55s worker wait;
        # typical recovery (fast EOF + reconnect, or probe hit on a
        # slow pipe) lands in seconds.
        try:
            return await asyncio.wait_for(make_coro(), timeout=timeout)
        except asyncio.CancelledError:
            if _task_is_cancelling():
                raise
        except (asyncio.TimeoutError, TimeoutError, ConnectionError, OSError, EOFError):
            pass
        if is_done is not None:
            # Cycle 98b: probe FIRST, on the still-open connection.
            # On a slow-but-alive pipe the timed-out request may
            # already have landed (its response is merely late);
            # a get_me probe then confirms authorization WITHOUT a
            # reconnect — which would destroy the in-flight response
            # (the owner's orphaned "response without parent
            # request") and cost a full re-handshake that itself
            # times out on slow pipes. Dead pipes fail this probe
            # fast (send raises ConnectionError immediately).
            try:
                if await asyncio.wait_for(is_done(), timeout=probe_timeout):
                    return True  # already done on the live pipe
            except Exception:
                pass
        await self._force_reconnect(disc_timeout=disc_timeout, conn_timeout=conn_timeout,
                                    proof=is_done is None, phase=phase + " reconnect")
        if is_done is not None:
            try:
                if await asyncio.wait_for(is_done(), timeout=probe_timeout):
                    return True  # already done — do NOT resubmit
            except Exception:
                pass
        try:
            return await asyncio.wait_for(make_coro(), timeout=retry_timeout or timeout)
        except asyncio.CancelledError:
            if _task_is_cancelling():
                raise
            raise ConnectionError("%s cancelled after reconnect (%s)" % (
                phase, self._login_diag())) from None
        except (asyncio.TimeoutError, TimeoutError):
            raise TimeoutError("%s timed out after %ss (attempts=2, %s)" % (
                phase, retry_timeout or timeout, self._login_diag())) from None
        except (ConnectionError, OSError, EOFError) as exc:
            # Cycle 99: a raw transport error from attempt 2 (e.g.
            # sender.send's "Cannot send requests while
            # disconnected") carries no phase context — tag it like
            # the timeouts so diagnostics travel with it.
            raise ConnectionError("%s failed after reconnect: %s: %s (%s)" % (
                phase, type(exc).__name__, str(exc)[:100], self._login_diag())) from None

    def _mark_authorized(self, user):
        # Cycle 100: the two synchronous lines of Telethon's
        # _on_login (entity cache + authorized flag) so status and
        # probes see the authorization IMMEDIATELY after a raw
        # SignIn/CheckPassword success; the GetState/GetDifference
        # tail runs detached (_finish_login_bg).
        try:
            cache = getattr(self.client, "_mb_entity_cache", None)
            if cache is not None and user is not None:
                cache.set_self_user(user.id, user.bot, user.access_hash)
        except Exception:
            pass
        try:
            self.client._authorized = True
        except Exception:
            pass

    async def _finish_login_bg(self, user):
        # Cycle 100: Telethon's _on_login tail (updates.GetState +
        # GetDifference + message-box load) DETACHED, hard-bounded.
        # client.sign_in() awaits this tail inline — on a slow pipe
        # the tail alone burned the whole login budget even though
        # SignInRequest had already succeeded (owner live-fire:
        # "sign_in timed out after 18s (attempts=2 …)" while frames
        # flowed; sender-mock S7 reproduces the 30s-tail burn).
        # Authorization never depends on it: raw success marks
        # _authorized synchronously; a timed-out tail is harmless
        # (connect-time init + the update loop recover the box).
        try:
            on_login = getattr(self.client, "_on_login", None)
            if callable(on_login):
                await asyncio.wait_for(on_login(user), timeout=45)
                return
        except Exception:
            pass
        self._mark_authorized(user)

    def _schedule_finish(self, user):
        try:
            self._finish_task = asyncio.ensure_future(self._finish_login_bg(user))
        except Exception:
            pass

    async def _sign_in_code_raw(self, phone, code_hash, code):
        # Cycle 100: raw auth.SignInRequest — ONE invoke, one
        # budget. client.sign_in(phone, code) bundles get_me +
        # SignIn + _on_login's two updates invokes into a single
        # await, so ANY slow tail invoke (or the pre-get_me on a
        # wedged pipe) consumed the entire wait_for budget and the
        # retry composition could not tell "SignIn landed" from
        # "nothing happened".
        functions, types, _pwd = _telethon_tl()
        request = functions.auth.SignInRequest(phone, code_hash, str(code))
        result = await self.client(request)
        if isinstance(result, types.auth.AuthorizationSignUpRequired):
            try:
                from telethon import errors as _tlerrs100
                raise _tlerrs100.PhoneNumberUnoccupiedError(request=request)
            except ImportError:
                raise RuntimeError("PhoneNumberUnoccupiedError: phone not registered (sign-up required)")
        user = getattr(result, "user", None)
        if user is not None:
            self._mark_authorized(user)
            self._schedule_finish(user)
        return user if user is not None else result

    async def _check_password_raw(self, secret):
        # Cycle 100: raw auth.CheckPasswordRequest — one invoke.
        functions, types, _pwd = _telethon_tl()
        result = await self.client(functions.auth.CheckPasswordRequest(secret))
        user = getattr(result, "user", None)
        if user is not None:
            self._mark_authorized(user)
            self._schedule_finish(user)
        return user if user is not None else result

    async def _run(self):
        # Cycle 84: bounded connect attempts with backoff + stage
        # reporting. Cycle 95: NEVER park forever after the first
        # connect — owner live-fire showed stage=connected while
        # send_code wedged for the full 60s: the stage was stale
        # (connection died idle behind DO/DC eviction) and nothing
        # watched liveness. Now: monitor loop (5s liveness checks +
        # 45s invoke keepalive that also keeps the DO warm) and a
        # fresh client whenever death is detected.
        delay = 3
        while True:
            client = None
            died = False
            try:
                client = self._new_client()
                self.state["stage"] = "connecting"
                self.state["error"] = None
                await asyncio.wait_for(client.connect(), timeout=30)
                self.state["stage"] = "connected"
                self.state["started"] = True
                delay = 3
                # Cycle 106: _relay_failures does NOT reset here — a
                # bare WS handshake proves nothing about the DC
                # socket behind the relay. It resets only on proven
                # round trips (authorized probe below, monitor ping).
                try:
                    if await asyncio.wait_for(client.is_user_authorized(), timeout=15):
                        me = await asyncio.wait_for(client.get_me(), timeout=15)
                        self.state["loggedIn"] = True
                        self.state["meId"] = getattr(me, "id", None)
                        self.state["meUsername"] = getattr(me, "username", None)
                    else:
                        # never keep a stale "logged in" across rebuilds
                        self.state["loggedIn"] = False
                        self.state["meId"] = None
                        self.state["meUsername"] = None
                    self._relay_failures = 0  # Cycle 106: probe round trips landed — pipe proven
                    if self.state.get("transport") == "tunnel":
                        self._tunnel_failures = 0  # Cycle 113: tunnel round trip proven
                    self.state["error"] = None
                except Exception as exc:
                    self.state["error"] = "%s: %s" % (type(exc).__name__, str(exc)[:160])
                last_keep = time.time()
                last_resync117 = 0.0  # Cycle 117: decoupled ~15s pts resync
                while True:
                    await asyncio.sleep(5)
                    if self._login_busy or self._login_reconnecting or self._active_rpc > 0:
                        continue
                    if self.client is not client:
                        client = self.client  # login swapped in a fresh one
                    if self._storm_reset_needed or not self._client_alive(client):
                        if self._storm_reset_needed:
                            self._storm_reset_needed = False
                            self.state["error"] = "telethon storm reset (time_offset cleared)"
                        died = True
                        break
                    # Cycle 117: pts resync decoupled from the 45s ping
                    # (bounds pull latency ~15s if push regresses;
                    # GetState is one cheap RPC). Dead-loop check too.
                    if time.time() - last_resync117 >= 15:
                        last_resync117 = time.time()
                        await self._pts_resync_quiet(client)
                        _lh116 = getattr(client, "_updates_handle", None)
                        if _lh116 is not None and not _lh116.done():
                            self._update_loop_error = None
                        elif _lh116 is not None and not _lh116.cancelled():
                            try:
                                _exc116 = _lh116.exception()
                            except Exception:
                                _exc116 = None
                            self._update_loop_error = ("%s: %s" % (type(_exc116).__name__, str(_exc116)[:120])) if _exc116 is not None else "done"
                            died = True
                            break
                    if time.time() - last_keep >= 45:
                        last_keep = time.time()
                        try:
                            await self._ping(client, 10)
                            self._relay_failures = 0  # Cycle 106: round trip proven
                            if self.state.get("transport") == "tunnel":
                                self._tunnel_failures = 0  # Cycle 113: tunnel ping proven
                        except asyncio.CancelledError:
                            if _task_is_cancelling():
                                raise
                            if self._login_busy or self._active_rpc > 0 or self.client is not client:
                                continue
                            died = True
                            break
                        except _TRANSPORT_ERRORS:
                            if self._login_busy or self._active_rpc > 0 or self.client is not client:
                                continue  # a login/RPC took over meanwhile
                            died = True
                            break
                        except Exception:
                            pass
                        if self.state.get("meId") is None:
                            await self._refresh_identity(client)
                    self.state["stage"] = "connected"
            except asyncio.CancelledError:
                if _task_is_cancelling():
                    raise
                self.state["error"] = "connect cancelled by sender teardown"
                self.state["stage"] = "connect_failed"
                if self.state.get("transport") == "relay":
                    self._relay_failures = getattr(self, "_relay_failures", 0) + 1
                elif self.state.get("transport") == "tunnel":
                    self._tunnel_failures = getattr(self, "_tunnel_failures", 0) + 1  # Cycle 113
                elif self.state.get("transport") == "proxy":
                    self._relay_failures = 0
                    self._tunnel_failures = 0  # Cycle 113: fresh chance for every path
                await asyncio.sleep(delay)
                delay = min(delay * 2, 60)
            except Exception as exc:
                self.state["error"] = "%s: %s" % (type(exc).__name__, str(exc)[:160])
                self.state["stage"] = "connect_failed"
                if self.state.get("transport") == "relay":
                    # Cycle 106: count toward the proxy-fallback
                    # threshold (3 straight failures; resets only on
                    # a proven round trip — see _transport_kind).
                    self._relay_failures = getattr(self, "_relay_failures", 0) + 1
                elif self.state.get("transport") == "tunnel":
                    self._tunnel_failures = getattr(self, "_tunnel_failures", 0) + 1  # Cycle 113
                elif self.state.get("transport") == "proxy":
                    # the fallback died too — fresh relay chance next
                    # round; the backoff below paces the alternation.
                    self._relay_failures = 0
                    self._tunnel_failures = 0  # Cycle 113: fresh chance for every path
                await asyncio.sleep(delay)
                delay = min(delay * 2, 60)
            if died:
                self.state["stage"] = "disconnected"
                if not self.state.get("error"):
                    self.state["error"] = "connection lost (watchdog); reconnecting"
                if self.state.get("transport") == "relay":
                    self._relay_failures = getattr(self, "_relay_failures", 0) + 1
                elif self.state.get("transport") == "tunnel":
                    self._tunnel_failures = getattr(self, "_tunnel_failures", 0) + 1  # Cycle 113
                elif self.state.get("transport") == "proxy":
                    self._relay_failures = 0
                    self._tunnel_failures = 0  # Cycle 113: fresh chance for every path
                await asyncio.sleep(delay)
                delay = min(delay * 2, 60)
            if client is not None:
                await self._quiet_disconnect(client, 10)


    def _sending(self):
        # Held from send until the message id is remembered, so an echo
        # cannot be checked in between.
        if self._send_lock is None:
            self._send_lock = asyncio.Lock()
        return self._send_lock

    async def _refresh_identity(self, client):
        # The startup lookup can time out on a slow pipe; without the
        # account id, Saved Messages media is (safely) not fetched.
        try:
            me = await asyncio.wait_for(client.get_me(), timeout=10)
        except Exception:
            return
        if me is not None:
            self.state["loggedIn"] = True
            self.state["meId"] = getattr(me, "id", None)
            self.state["meUsername"] = getattr(me, "username", None)
            self.state["error"] = None

    # -- inbound serialization ---------------------------------------------
    def _serialize_drop_reason_for(self, event):
        # Cycle 114: why serialize_event returned None.
        try:
            if getattr(event, "chat", None) is None or getattr(event, "message", None) is None:
                return "no-chat-or-msg"
            chat = getattr(event, "chat", None)
            msg = getattr(event, "message", None)
            try:
                from telethon.utils import get_peer_id
                pid = get_peer_id(chat)
            except Exception:
                pid = getattr(chat, "id", None)
            if pid is None:
                return "no-peer-id"
            if (pid, getattr(msg, "id", None)) in self._sent_ids:
                return "echo-sent"
        except Exception:
            pass
        return "unknown"

    async def _on_edited_event121(self, event):
        # Cycle 121: edits are conversation too. Telethon
        # delivers them via MessageEdited (never NewMessage),
        # so edited texts used to vanish silently. Forward
        # through the normal handler with _sylvie_edited:
        # serialize bypasses the sent-ids echo drop (own Saved
        # Messages edits are real input) and flags ev["edited"];
        # Worker claim-dedupe stops re-answers to edits of
        # already-answered messages.
        try:
            _msg121 = getattr(event, "message", None) or getattr(event, "msg", None)
            if _msg121 is None:
                return
            await self._on_event(_EditedShim121(event, _msg121))
        except Exception:
            pass

    async def _on_event(self, event):
        # Cycle 114: count EVERY handler invocation first — the
        # gap vs eventsSeen isolates where events die.
        self._updates_seen = getattr(self, "_updates_seen", 0) + 1
        try:
            if getattr(event, "out", False):
                # Cycle 114: BOUNDED wait for the send lock. A send
                # RPC that swallowed cancellation (Telethon zombie,
                # Cycles 98/111) can hold _sending() forever; the
                # old unbounded acquire then stalled this event's
                # handler task — every outgoing
                # (Saved Messages) event froze before serialize,
                # invisible to all counters, while frames kept
                # flowing. On timeout proceed anyway: the Worker's
                # echo gate is the backstop.
                _lk114 = self._sending()
                try:
                    await asyncio.wait_for(_lk114.acquire(), timeout=4)
                    _lk114.release()
                except (asyncio.TimeoutError, TimeoutError):
                    self._lock_timeouts = getattr(self, "_lock_timeouts", 0) + 1
                except Exception:
                    pass
            # Cycle 117: resolve chat/sender concurrently (was two
            # sequential relay RPCs up to 10s each on cache misses).
            _fetches117 = []
            for attr, getter in (("chat", "get_chat"), ("sender", "get_sender")):
                fetch = getattr(event, getter, None)
                if getattr(event, attr, None) is None and callable(fetch):
                    _fetches117.append(fetch())
            if _fetches117:
                try:
                    await asyncio.wait_for(asyncio.gather(*_fetches117, return_exceptions=True), timeout=6)
                except Exception:
                    pass
            ev = self.serialize_event(event)
            if ev is None:
                # Cycle 114: serialize drops counted + reasoned.
                self._serialize_dropped = getattr(self, "_serialize_dropped", 0) + 1
                self._serialize_drop_reason = self._serialize_drop_reason_for(event)
                return
            # Cycle 108 restored: inbound-event counters.
            self._events_seen = getattr(self, "_events_seen", 0) + 1
            self._last_event_at = time.time()
            try:
                self._last_event_chatId = ev.get("chatId")
            except Exception:
                pass
            _t0_117 = time.time()
            # Cycle 118: enrich+media finalize OFF-handler.
            # Telethon dispatches each update as its own task
            # (sequential_updates=False), so awaiting a 30s media
            # download here did not stall dispatch — but it DID
            # delay this event's queueing behind the download
            # and let later events overtake it in the queue. Now
            # the event queues (and wakes the poll) immediately;
            # a background finalizer enriches/fetches media
            # concurrently (same bounds) and drain_events waits
            # (bounded) for the slot, keeping FIFO end-to-end.
            _slot118 = {"done": threading.Event(), "finalize_ms": None}
            ev["_pending118"] = _slot118
            try:
                asyncio.ensure_future(self._finalize_event118(event, ev, _slot118))
            except Exception:
                _slot118["done"].set()
            try:
                self.events.put_nowait(ev)
                self._events_queued = getattr(self, "_events_queued", 0) + 1
                if callable(self._wake_callback):
                    try:
                        self._wake_callback()
                    except Exception:
                        pass
            except queue.Full:
                try:
                    self.events.get_nowait()
                    self.events.put_nowait(ev)
                    self._events_queued = getattr(self, "_events_queued", 0) + 1
                    if callable(self._wake_callback):
                        try:
                            self._wake_callback()
                        except Exception:
                            pass
                except Exception:
                    pass
            # Cycle 117/118: serialize->queue latency (enrich+media
            # now finalize off-handler; see _slot118 above).
            try:
                self._last_queue_ms = int((time.time() - _t0_117) * 1000)
            except Exception:
                pass
        except Exception:
            pass

    async def _finalize_event118(self, event, ev, slot):
        # Cycle 118: off-handler enrich+media (see _on_event).
        # Both keep their Cycle 114/117 bounds (enrich 3s total,
        # media 30s) but run concurrently with each other and
        # with other handlers/finalizers. Signals drain_events
        # via the slot; finalize_ms feeds /ubstatus telemetry.
        _t0 = time.time()
        try:
            async def _enrich118():
                try:
                    await asyncio.wait_for(self._enrich_event_identities(event, ev), timeout=3)
                except Exception:
                    pass

            async def _media118():
                try:
                    return await asyncio.wait_for(self._fetch_media(event), timeout=30)
                except Exception:
                    return None

            _r118 = await asyncio.gather(_enrich118(), _media118())
            if _r118[1]:
                ev.update(_r118[1])
        except Exception:
            pass
        finally:
            try:
                slot["finalize_ms"] = int((time.time() - _t0) * 1000)
            except Exception:
                pass
            try:
                slot["done"].set()
            except Exception:
                pass

    async def _fetch_media(self, event):
        # Cycle 81: pull inbound media bytes through MTProto so the
        # Worker can run its voice/vision pipelines on them. Capped
        # at 6 MiB (the sealed poll is the transport); oversize items
        # flow as text-only events and the Worker explains politely.
        msg = getattr(event, "message", None)
        if msg is None:
            return None
        # The Worker only consumes media from Saved Messages; never pull
        # (or upload) other people's files.
        if not getattr(event, "is_private", False):
            return None
        me_id = self.state.get("meId")
        chat_id = getattr(getattr(event, "chat", None), "id", None)
        if me_id is None or chat_id != me_id:
            return None
        f = getattr(msg, "file", None)
        photo = getattr(msg, "photo", None)
        if not f and not photo:
            return None
        size = getattr(f, "size", None) if f else None
        if size and size > 6 * 1024 * 1024:
            return None
        try:
            raw = await event.download_media(file=bytes)
        except Exception:
            return None
        if not raw or len(raw) > 6 * 1024 * 1024:
            return None
        import base64
        mime = (getattr(f, "mime_type", None) if f else None) or ""
        name = (getattr(f, "name", None) if f else None) or ""
        if photo:
            kind = "photo"
            mime = mime or "image/jpeg"
        elif mime.startswith("video/"):
            kind = "voice"  # STT ladder accepts video containers
        elif mime.startswith("audio/"):
            kind = "voice" if mime == "audio/ogg" and not name else "audio"
        else:
            kind = "document"
        return {"mediaB64": base64.b64encode(raw).decode(), "mediaKind": kind,
                "mediaMime": mime, "mediaName": name}

    def _peer_bot_id(self, peer):
        if peer is None:
            return None
        if isinstance(peer, int):
            return peer
        try:
            from telethon.utils import get_peer_id
            return get_peer_id(peer)
        except Exception:
            pass
        if getattr(peer, "user_id", None) is not None:
            return int(peer.user_id)
        if getattr(peer, "channel_id", None) is not None:
            return int("-100%s" % peer.channel_id)
        if getattr(peer, "chat_id", None) is not None:
            return -abs(int(peer.chat_id))
        return getattr(peer, "id", None)

    def _entity_summary(self, ent):
        if ent is None:
            return None
        eid = self._peer_bot_id(ent)
        if eid is None:
            return None
        title = getattr(ent, "title", None)
        fname = getattr(ent, "first_name", None) or ""
        lname = getattr(ent, "last_name", None) or ""
        name = (title or ("%s %s" % (fname, lname)).strip() or "")[:72]
        uname = getattr(ent, "username", None)
        is_bot = bool(getattr(ent, "bot", False))
        kind = "channel" if getattr(ent, "broadcast", False) else ("group" if (title or str(eid).startswith("-")) else "user")
        dc_id = getattr(getattr(ent, "photo", None), "dc_id", None)
        try:
            dc_id = int(dc_id) if isinstance(dc_id, int) and 1 <= dc_id <= 10 else None
        except Exception:
            dc_id = None
        p_count = getattr(ent, "participants_count", None)
        try:
            p_count = int(p_count) if isinstance(p_count, int) and p_count >= 0 else None
        except Exception:
            p_count = None
        out = {
            "id": eid,
            "name": name or (("@%s" % uname) if uname else ("Peer %s" % eid)),
            "username": uname,
            "isBot": is_bot,
            "kind": kind,
            "isPremium": bool(getattr(ent, "premium", False)),
            "isVerified": bool(getattr(ent, "verified", False)),
            "isScam": bool(getattr(ent, "scam", False)),
            "isFake": bool(getattr(ent, "fake", False)),
        }
        if dc_id is not None:
            out["dcId"] = dc_id
        if p_count is not None:
            out["memberCount"] = p_count
        return out

    def _extract_mentions_from_msg(self, msg, text):
        out = []
        ents = getattr(msg, "entities", None) or []
        for ent in ents:
            uid = getattr(ent, "user_id", None)
            offset = int(getattr(ent, "offset", 0) or 0)
            length = int(getattr(ent, "length", 0) or 0)
            slice_txt = str(text or "")[offset:offset + length] if length > 0 else ""
            if uid is not None:
                out.append({"id": int(uid), "name": slice_txt[:64] or ("User %s" % uid), "username": None})
            elif type(ent).__name__ == "MessageEntityMention" and slice_txt.startswith("@") and len(slice_txt) > 3:
                out.append({"id": None, "name": slice_txt[:64], "username": slice_txt[1:].strip()[:64]})
        return out[:12]

    async def _enrich_event_identities(self, event, ev):
        msg = getattr(event, "message", None)
        if msg is None:
            return
        # Enrich reply sender + reply forward metadata when replying
        if ev.get("replyTo") and callable(getattr(event, "get_reply_message", None)):
            try:
                rmsg = await asyncio.wait_for(event.get_reply_message(), timeout=1.5)
            except Exception:
                rmsg = None
            if rmsg is not None:
                rs = getattr(rmsg, "sender", None)
                if rs is None and callable(getattr(rmsg, "get_sender", None)):
                    try:
                        rs = await asyncio.wait_for(rmsg.get_sender(), timeout=1.5)
                    except Exception:
                        rs = None
                rs_sum = self._entity_summary(rs)
                if rs_sum:
                    ev["replyToFromId"] = rs_sum["id"]
                    ev["replyToFromName"] = rs_sum["name"]
                    ev["replyToUsername"] = rs_sum["username"]
                    ev["replyToIsBot"] = rs_sum["isBot"]
                elif getattr(rmsg, "sender_id", None) is not None:
                    ev["replyToFromId"] = getattr(rmsg, "sender_id", None)
                rfwd = getattr(rmsg, "fwd_from", None)
                if rfwd is not None:
                    rfid = self._peer_bot_id(getattr(rfwd, "from_id", None))
                    if rfid is not None:
                        ev["replyToFwdId"] = rfid
                    if getattr(rfwd, "from_name", None):
                        ev["replyToFwdHiddenName"] = str(rfwd.from_name)[:72]
                    if rfid is not None and self.client is not None:
                        try:
                            rent = await asyncio.wait_for(self.client.get_entity(rfid), timeout=1.5)
                            rsum = self._entity_summary(rent)
                            if rsum:
                                ev["replyToFwdName"] = rsum["name"]
                                ev["replyToFwdUsername"] = rsum["username"]
                        except Exception:
                            pass
        # Enrich direct forward origin display name/username when missing
        fwd = getattr(msg, "fwd_from", None)
        if fwd is not None and ev.get("forwardFromId") and not ev.get("forwardFromName") and self.client is not None:
            try:
                fent = await asyncio.wait_for(self.client.get_entity(ev["forwardFromId"]), timeout=1.5)
                fsum = self._entity_summary(fent)
                if fsum:
                    ev["forwardFromName"] = fsum["name"]
                    ev["forwardUsername"] = fsum["username"]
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
        if not getattr(event, "_sylvie_edited", False) and (bot_chat_id, getattr(msg, "id", None)) in self._sent_ids:
            return None
        self._entity_cache[bot_chat_id] = chat
        if getattr(event, "is_private", False):
            chat_type = "private"
        elif getattr(event, "is_group", False):
            chat_type = "group"
        elif getattr(event, "is_channel", False):
            chat_type = "channel"
        else:
            chat_type = "group"
        text = getattr(msg, "message", None) or getattr(msg, "text", None) or ""
        me_name = self.state.get("meUsername") or ""
        mentions = bool(me_name and re.search(
            r"(?<![A-Za-z0-9_])@%s(?![A-Za-z0-9_])" % re.escape(me_name), str(text), re.IGNORECASE))
        reply_to = getattr(msg, "reply_to_msg_id", None)
        first_n = str(getattr(sender, "first_name", "") or "")
        last_n = str(getattr(sender, "last_name", "") or "")
        full_n = ("%s %s" % (first_n, last_n)).strip()[:60]
        fwd = getattr(msg, "fwd_from", None)
        fwd_id = self._peer_bot_id(getattr(fwd, "from_id", None)) if fwd else None
        fwd_hidden = str(getattr(fwd, "from_name", "") or "")[:72] if (fwd and not fwd_id) else None
        ev_mentions = self._extract_mentions_from_msg(msg, text)
        out = {
            "chatId": bot_chat_id,
            "chatType": chat_type,
            "chatTitle": str(getattr(chat, "title", "") or "")[:80],
            "chatUsername": getattr(chat, "username", None),
            "fromId": getattr(sender, "id", None) or getattr(event, "sender_id", None),
            "fromName": full_n,
            "fromBot": bool(getattr(sender, "bot", False)),
            "username": getattr(sender, "username", None),
            "text": str(text)[:4000],
            "outgoing": bool(getattr(event, "out", False)),
            "forwarded": bool(fwd),
            "msgId": getattr(msg, "id", None),
            "replyTo": reply_to,
            "mentionsOwner": mentions,
            "replyToOwner": bool(reply_to and (bot_chat_id, reply_to) in self._sent_ids),
            "ts": int(time.time()),
            "hasMedia": bool(getattr(msg, "file", None) or getattr(msg, "photo", None)),
            "edited": bool(getattr(event, "_sylvie_edited", False)),
        }
        if fwd_id is not None:
            out["forwardFromId"] = fwd_id
        if fwd_hidden:
            out["forwardHiddenName"] = fwd_hidden
        if ev_mentions:
            out["mentions"] = ev_mentions
        return out

    def drain_events(self, limit=20):
        out = []
        while len(out) < limit:
            try:
                out.append(self.events.get_nowait())
            except queue.Empty:
                break
        # Cycle 118: wait (bounded) for off-handler finalizers so
        # enrich/media land before an event leaves the process.
        # Finalizers run concurrently, so sequential waits cost
        # ~max(finalize times), not the sum. The slot key never
        # leaves this process (popped here, before any JSON send).
        for _ev118 in out:
            _slot118 = _ev118.pop("_pending118", None)
            if _slot118 is None:
                continue
            try:
                _slot118["done"].wait(timeout=35)
            except Exception:
                pass
            try:
                _fms118 = _slot118.get("finalize_ms")
                if isinstance(_fms118, int):
                    self._last_finalize_ms = _fms118
            except Exception:
                pass
        if out:
            # Cycle 108 restored: delivered-event counter.
            self._events_drained = getattr(self, "_events_drained", 0) + len(out)
        return out

    def requeue_events(self, events):
        # A failed poll must not lose messages; retry each one only once
        # so a payload the Worker rejects cannot block the queue.
        for ev in events:
            if ev.pop("_retried", False):
                continue
            ev["_retried"] = True
            try:
                self.events.put_nowait(ev)
            except queue.Full:
                return

    # -- blocking job wrappers (called from the agent poll thread) ----------
    def _call(self, factory, timeout=35):
        if self.loop is None or self.client is None:
            _r113 = {"ok": False, "error": "userbot not running"}
            self._note_job_result(_r113)
            return _r113

        async def _guarded():
            self._active_rpc = getattr(self, "_active_rpc", 0) + 1
            try:
                return await factory()
            except asyncio.CancelledError:
                if _task_is_cancelling():
                    raise
                raise ConnectionError("userbot RPC cancelled by sender teardown (%s)" % self._login_diag()) from None
            finally:
                self._active_rpc = max(0, getattr(self, "_active_rpc", 1) - 1)

        _t0_117 = time.time()
        fut = asyncio.run_coroutine_threadsafe(_guarded(), self.loop)
        try:
            _res113 = fut.result(timeout=timeout)
            self._note_job_result(_res113)
            try:
                self._last_job_ms = int((time.time() - _t0_117) * 1000)
            except Exception:
                pass
            return _res113
        except (concurrent.futures.CancelledError, asyncio.CancelledError):
            fut.cancel()
            try:
                self._last_job_ms = int((time.time() - _t0_117) * 1000)
            except Exception:
                pass
            _r113 = {"ok": False, "error": "ConnectionError: userbot RPC cancelled (%s)" % self._login_diag()}
            self._note_job_result(_r113)
            return _r113
        except Exception as exc:
            fut.cancel()  # do not let an abandoned job act later
            try:
                self._last_job_ms = int((time.time() - _t0_117) * 1000)
            except Exception:
                pass
            # Cycle 98: a phase-tagged TimeoutError raised inside
            # the job keeps its message; only a BARE timeout (the
            # _call deadline itself / untagged inner waits, str()
            # empty) gets the generic snapshot text.
            if type(exc).__name__ == "TimeoutError" and not str(exc):
                _snap = _relay_stats_snapshot()
                _r113 = {"ok": False, "error": "timeout after %ss (stage=%s framesIn=%s framesOut=%s lastFrameAge=%ss)" % (timeout, self.state.get("stage") or "?", _snap["framesIn"], _snap["framesOut"], _snap["lastFrameAgeSec"])}
                self._note_job_result(_r113)
                return _r113
            msg = str(exc)[:160]
            if not msg and type(exc).__name__ == "CancelledError":
                _r113 = {"ok": False, "error": "ConnectionError: userbot RPC cancelled (%s)" % self._login_diag()}
                self._note_job_result(_r113)
                return _r113
            _r113 = {"ok": False, "error": "%s: %s" % (type(exc).__name__, msg)}
            self._note_job_result(_r113)
            return _r113

    def _can_reconnect_client(self):
        return (self.state.get("stage") != "idle"
                and self.client is not None
                and callable(getattr(self.client, "connect", None)))

    async def _ensure_live_client(self, wait_sec=5.0, phase="op"):
        # Wait briefly if a reconnect is already in flight.
        if getattr(self, "_login_reconnecting", False) or self.state.get("stage") in ("connecting", "reconnecting"):
            deadline = time.time() + wait_sec
            while time.time() < deadline:
                if self.state.get("stage") == "connected" and self._client_alive(self.client):
                    return True
                await asyncio.sleep(0.25)
        if not self._can_reconnect_client():
            return self._client_alive(self.client)
        if self._client_alive(self.client) and self.state.get("stage") == "connected" and not getattr(self, "_storm_reset_needed", False):
            return True
        await self._force_reconnect(disc_timeout=2, conn_timeout=10, proof=False, phase=phase + " preflight")
        return True

    async def _run_idempotent(self, coro_factory, phase="op", preflight=True):
        if preflight:
            await self._ensure_live_client(wait_sec=4.0, phase=phase)
        try:
            return await coro_factory()
        except asyncio.CancelledError:
            if _task_is_cancelling():
                raise
            if not self._can_reconnect_client():
                raise ConnectionError("%s cancelled by sender (%s)" % (phase, self._login_diag())) from None
        except _TRANSPORT_ERRORS as exc:
            if not self._can_reconnect_client():
                raise
            _log.info("%s transport error (%s), reconnecting...", phase, type(exc).__name__)
        await self._force_reconnect(disc_timeout=2, conn_timeout=10, proof=False, phase=phase + " retry")
        try:
            return await coro_factory()
        except asyncio.CancelledError:
            if _task_is_cancelling():
                raise
            raise ConnectionError("%s cancelled after reconnect (%s)" % (phase, self._login_diag())) from None

    async def _resolve(self, bot_id, username=None):
        bot_id = _peer_key(bot_id)
        if bot_id in self._entity_cache:
            return self._entity_cache[bot_id]
        candidates = []
        for cand in (bot_id, username and ("@%s" % username)):
            if cand is not None and cand not in candidates:
                candidates.append(cand)
        # No "positive twin" guesses: a positive number means a USER to
        # Telethon, so a group id could reach a stranger's private chat.
        for cand in candidates:
            try:
                ent = await self.client.get_entity(cand)
                self._entity_cache[bot_id] = ent
                return ent
            except asyncio.CancelledError:
                if _task_is_cancelling():
                    raise
                raise ConnectionError("resolve cancelled by sender (%s)" % self._login_diag()) from None
            except _TRANSPORT_ERRORS:
                raise
            except Exception:
                continue
        return None

    def _flood(self, exc):
        secs = getattr(exc, "seconds", None)
        return {"ok": False, "error": "floodwait %ss" % secs if secs else "floodwait", "floodWait": secs}

    async def _message_landed_recently(self, ent, plain_text):
        # Verify whether a timed-out/cancelled send actually reached the chat
        # before retrying, so we never deliver a duplicate copy.
        getter = getattr(self.client, "get_messages", None)
        if not callable(getter):
            return None  # unknown -> do not risk duplicate
        target_norm = re.sub(r"\s+", " ", str(plain_text or "")).strip()[:200]
        if not target_norm:
            return None
        try:
            recent = await asyncio.wait_for(getter(ent, limit=3), timeout=5)
        except Exception:
            return None
        now_ts = time.time()
        for msg in (recent or []):
            if not getattr(msg, "out", False):
                continue
            msg_dt = getattr(msg, "date", None)
            if msg_dt is not None:
                try:
                    if abs(now_ts - msg_dt.timestamp()) > 20:
                        continue
                except Exception:
                    pass
            m_txt = re.sub(r"\s+", " ", _strip_tags(getattr(msg, "message", None) or getattr(msg, "text", None) or "")).strip()[:200]
            if m_txt == target_norm:
                return getattr(msg, "id", 0) or 0
        return False

    def send_message(self, bot_id, text, reply_to=None, username=None):
        async def go():
            await self._ensure_live_client(wait_sec=5.0, phase="send_message")
            ent = await self._run_idempotent(
                lambda: self._resolve(bot_id, username),
                phase="send_message_resolve",
                preflight=False,
            )
            if ent is None:
                return {"ok": False, "error": "peer not resolvable: %s" % bot_id}

            async def _attempt_send():
                try:
                    return await self.client.send_message(ent, text, parse_mode="html", reply_to=reply_to)
                except asyncio.CancelledError:
                    if _task_is_cancelling():
                        raise
                    raise ConnectionError("send_message cancelled by sender (%s)" % self._login_diag()) from None
                except _TRANSPORT_ERRORS:
                    raise
                except Exception as exc:
                    if type(exc).__name__ == "FloodWaitError":
                        return {"_flood": self._flood(exc)}
                    try:
                        return await self.client.send_message(ent, _strip_tags(text), parse_mode=None, reply_to=reply_to)
                    except asyncio.CancelledError:
                        if _task_is_cancelling():
                            raise
                        raise ConnectionError("send_message plain cancelled by sender (%s)" % self._login_diag()) from None

            async with self._sending():
                frames_before = _RELAY_STATS["out"]
                try:
                    sent = await _attempt_send()
                except _TRANSPORT_ERRORS as exc:
                    if not self._can_reconnect_client():
                        raise
                    # Safe pre-wire retry: no outbound frame hit the relay yet.
                    if _RELAY_STATS["out"] == frames_before:
                        await self._force_reconnect(disc_timeout=2, conn_timeout=10, proof=False, phase="send_message retry")
                        ent_fresh = await self._resolve(bot_id, username)
                        if ent_fresh is not None:
                            ent = ent_fresh
                        sent = await _attempt_send()
                    else:
                        # A frame went out before the pipe dropped: reconnect
                        # and check recent history before deciding.
                        try:
                            await self._force_reconnect(disc_timeout=2, conn_timeout=10, proof=False, phase="send_message verify")
                            landed_id = await self._message_landed_recently(ent, _strip_tags(text))
                        except Exception:
                            landed_id = None
                        if landed_id:
                            self._remember_sent(bot_id, landed_id)
                            return {"ok": True, "messageId": int(landed_id)}
                        if landed_id is False:
                            sent = await _attempt_send()
                        else:
                            raise ConnectionError("send_message delivery unknown (%s: %s; %s)" % (
                                type(exc).__name__, str(exc)[:80], self._login_diag())) from None
                if isinstance(sent, dict) and "_flood" in sent:
                    return sent["_flood"]
                self._remember_sent(bot_id, getattr(sent, "id", None))
            return {"ok": True, "messageId": getattr(sent, "id", 0)}
        return self._call(go)

    def _remember_sent(self, bot_id, msg_id):
        if msg_id is None:
            return
        bot_id = _peer_key(bot_id)
        self._sent_ids[(bot_id, msg_id)] = True
        while len(self._sent_ids) > 1000:
            self._sent_ids.pop(next(iter(self._sent_ids)))
        # Cycle 121: persist (best-effort; small capped file).
        try:
            os.makedirs(self._sess_dir, exist_ok=True)
            with open(self._sent_ids_file, "w", encoding="utf-8") as _fh121:
                json.dump([[_c121, _m121] for (_c121, _m121) in list(self._sent_ids.keys())[-1000:]], _fh121)
        except Exception:
            pass

    def send_file(self, bot_id, data_b64, file_name, caption="", reply_to=None, username=None):
        import base64
        async def go():
            await self._ensure_live_client(wait_sec=5.0, phase="send_file")
            ent = await self._run_idempotent(
                lambda: self._resolve(bot_id, username),
                phase="send_file_resolve",
                preflight=False,
            )
            if ent is None:
                return {"ok": False, "error": "peer not resolvable: %s" % bot_id}
            raw_bytes = base64.b64decode(data_b64 or "")
            safe_name = os.path.basename(str(file_name or "")) or "file"
            async with self._sending():
                frames_before = _RELAY_STATS["out"]
                raw = io.BytesIO(raw_bytes)
                raw.name = safe_name
                try:
                    sent = await self.client.send_file(ent, raw, caption=caption or None,
                                                       parse_mode="html" if caption else None,
                                                       reply_to=reply_to)
                except asyncio.CancelledError:
                    if _task_is_cancelling():
                        raise
                    if self._can_reconnect_client() and _RELAY_STATS["out"] == frames_before:
                        await self._force_reconnect(disc_timeout=2, conn_timeout=10, proof=False, phase="send_file retry")
                        raw2 = io.BytesIO(raw_bytes)
                        raw2.name = safe_name
                        sent = await self.client.send_file(ent, raw2, caption=caption or None,
                                                           parse_mode="html" if caption else None,
                                                           reply_to=reply_to)
                    else:
                        raise ConnectionError("send_file cancelled by sender (%s)" % self._login_diag()) from None
                except Exception as exc:
                    if type(exc).__name__ == "FloodWaitError":
                        return self._flood(exc)
                    if isinstance(exc, _TRANSPORT_ERRORS) and self._can_reconnect_client() and _RELAY_STATS["out"] == frames_before:
                        await self._force_reconnect(disc_timeout=2, conn_timeout=10, proof=False, phase="send_file retry")
                        raw2 = io.BytesIO(raw_bytes)
                        raw2.name = safe_name
                        sent = await self.client.send_file(ent, raw2, caption=caption or None,
                                                           parse_mode="html" if caption else None,
                                                           reply_to=reply_to)
                    else:
                        raise
                self._remember_sent(bot_id, getattr(sent, "id", None))
            return {"ok": True, "messageId": getattr(sent, "id", 0)}
        return self._call(go, timeout=60)

    def edit_message(self, bot_id, msg_id, text, username=None):
        async def go():
            async def _do():
                ent = await self._resolve(bot_id, username)
                if ent is None:
                    return {"ok": False, "error": "peer not resolvable: %s" % bot_id}
                try:
                    await self.client.edit_message(ent, int(msg_id), text, parse_mode="html")
                except asyncio.CancelledError:
                    if _task_is_cancelling():
                        raise
                    raise ConnectionError("edit_message cancelled by sender (%s)" % self._login_diag()) from None
                except Exception as exc:
                    if type(exc).__name__ == "FloodWaitError":
                        return self._flood(exc)
                    if type(exc).__name__ == "MessageNotModifiedError":
                        return {"ok": True, "messageId": int(msg_id)}
                    if isinstance(exc, _TRANSPORT_ERRORS):
                        raise
                    await self.client.edit_message(ent, int(msg_id), _strip_tags(text), parse_mode=None)
                return {"ok": True, "messageId": int(msg_id)}
            return await self._run_idempotent(_do, phase="edit_message")
        return self._call(go)

    def action(self, bot_id, action="typing", username=None):
        async def go():
            async def _do():
                ent = await self._resolve(bot_id, username)
                if ent is None:
                    return {"ok": False, "error": "peer not resolvable: %s" % bot_id}
                name = {"typing": "typing", "record_voice": "record-voice",
                        "upload_voice": "voice", "upload_document": "document",
                        "upload_video": "video", "upload_photo": "photo"}.get(str(action or "typing"), "typing")
                key = (str(bot_id), name)
                old = self._action_tasks.pop(key, None)
                if old is not None:
                    old.cancel()
                async def _hold():
                    try:
                        async with self.client.action(ent, name):
                            await asyncio.sleep(6)
                    except (asyncio.CancelledError, Exception):
                        pass
                self._action_tasks[key] = asyncio.ensure_future(_hold())
                return {"ok": True}
            return await self._run_idempotent(_do, phase="action")
        return self._call(go, timeout=10)

    def delete_message(self, bot_id, msg_id, username=None):
        async def go():
            async def _do():
                ent = await self._resolve(bot_id, username)
                if ent is None:
                    return {"ok": False, "error": "peer not resolvable: %s" % bot_id}
                try:
                    await self.client.delete_messages(ent, [int(msg_id)])
                except asyncio.CancelledError:
                    if _task_is_cancelling():
                        raise
                    raise ConnectionError("delete_message cancelled by sender (%s)" % self._login_diag()) from None
                return {"ok": True}
            return await self._run_idempotent(_do, phase="delete_message")
        return self._call(go)

    def lookup_target(self, bot_id, query, group_only=False):
        q = str(query or "").strip()
        if not q:
            return {"ok": False, "error": "query required"}
        if not self.state.get("loggedIn"):
            return {"ok": False, "error": "userbot not logged in"}

        async def go():
            async def _do():
                matches = []
                # 1) Explicit @username -> resolve public entity via MTProto
                if q.startswith("@") and len(q) >= 4:
                    uname = q.lstrip("@").strip()
                    if not re.match(r"^[A-Za-z][A-Za-z0-9_]{2,63}$", uname):
                        return {"ok": False, "error": "invalid username"}
                    try:
                        ent = await self.client.get_entity("@" + uname)
                        rec = self._entity_summary(ent)
                        if rec:
                            matches.append(rec)
                    except asyncio.CancelledError:
                        if _task_is_cancelling():
                            raise
                        raise ConnectionError("lookup cancelled by sender (%s)" % self._login_diag()) from None
                    except _TRANSPORT_ERRORS:
                        raise
                    except Exception as exc:
                        if type(exc).__name__ == "FloodWaitError":
                            return self._flood(exc)
                # 1b) PV-only numeric ID lookup from owner's MTProto session cache
                elif not group_only and re.match(r"^-?\d{5,20}$", q):
                    try:
                        ent = await self.client.get_entity(int(q))
                        rec = self._entity_summary(ent)
                        if rec:
                            matches.append(rec)
                    except asyncio.CancelledError:
                        if _task_is_cancelling():
                            raise
                        raise ConnectionError("lookup cancelled by sender (%s)" % self._login_diag()) from None
                    except _TRANSPORT_ERRORS:
                        raise
                    except Exception as exc:
                        if type(exc).__name__ == "FloodWaitError":
                            return self._flood(exc)
                # 2) Scoped group participant search by display name (never searches owner's private contacts/DMs)
                elif bot_id is not None and str(bot_id).startswith("-"):
                    ent = await self._resolve(bot_id)
                    if ent is not None and callable(getattr(self.client, "get_participants", None)):
                        try:
                            parts = await self.client.get_participants(ent, search=q[:64], limit=8)
                            for p in (parts or []):
                                rec = self._entity_summary(p)
                                if rec:
                                    matches.append(rec)
                        except asyncio.CancelledError:
                            if _task_is_cancelling():
                                raise
                            raise ConnectionError("lookup cancelled by sender (%s)" % self._login_diag()) from None
                        except _TRANSPORT_ERRORS:
                            raise
                        except Exception as exc:
                            if type(exc).__name__ == "FloodWaitError":
                                return self._flood(exc)
                elif group_only:
                    return {"ok": False, "error": "group_only_restriction"}
                return {"ok": True, "matches": matches[:8]}
            return await self._run_idempotent(_do, phase="lookup_target")
        return self._call(go, timeout=15)

    async def _wait_connected(self, timeout=20):
        # Cycle 85: login jobs arriving while the client is still
        # connecting used to fail instantly ('Cannot send requests
        # while disconnected'). Give the connect loop its window
        # first; report a clean not-connected error if it never lands.
        deadline = time.time() + timeout
        while time.time() < deadline:
            if self.state.get("stage") == "connected":
                return True
            await asyncio.sleep(0.5)
        return self.state.get("stage") == "connected"

    # -- login flow ----------------------------------------------------------
    def login_step(self, step, value=""):
        step = str(step or "").strip().lower()

        async def go_start():
            phone = str(value or "").strip()
            if not phone:
                return {"ok": False, "stage": "error", "error": "phone required"}
            if not await self._wait_connected(5):
                return {"ok": False, "stage": "error", "error": "not connected (stage=%s)" % (self.state.get("stage") or "?")}
            # Cycle 99: already authorized? (a previous sign_in may
            # have landed server-side — the owner's session WAS
            # authorized when /ublogin raced a dying sender and
            # died with a bare ConnectionError). Sending a code to
            # an authorized session is wrong; short-circuit clean.
            if await self._probe_authorized(timeout=8):
                return await self._after_login()
            try:
                # 20s first budget: a +98 number usually triggers a DC
                # migration (new socket + key exchange over the relay);
                # cancelling it half way leaves the sender down.
                _code_res = await self._invoke_retry(lambda: self.client.send_code_request(phone),
                                                     timeout=20, retry_timeout=10, phase="send_code",
                                                     is_done=lambda: self._probe_authorized(timeout=4),
                                                     disc_timeout=2, conn_timeout=10, probe_timeout=4)
            except Exception as exc:
                return {"ok": False, "stage": "error", "error": "%s: %s" % (type(exc).__name__, str(exc)[:200])}
            if _code_res is True:  # probe: already authorized
                return await self._after_login()
            self._pending_phone = phone
            # Cycle 98: keep the hash on the MANAGER — a monitor
            # client rebuild between /ublogin and /ubcode loses
            # Telethon's per-client copy, and sign_in then dies
            # with "You also need to provide a phone_code_hash."
            # (sender-mock-reproduced).
            self._pending_hash = getattr(_code_res, "phone_code_hash", None)
            return {"ok": True, "stage": "code_sent"}

        async def go_code():
            if not self._pending_phone:
                return {"ok": False, "stage": "error", "error": "no pending login; send /ublogin <phone> first"}
            if not await self._wait_connected(4):
                return {"ok": False, "stage": "error", "error": "not connected (stage=%s)" % (self.state.get("stage") or "?")}
            # Cycle 100: already authorized? (an earlier attempt may
            # have landed server-side with its response lost —
            # resubmitting the consumed code only earns
            # PhoneCodeInvalid). Probe first, like go_start.
            if await self._probe_authorized(timeout=5):
                return await self._after_login()
            # Telegram expires a code typed verbatim into a chat, so the
            # owner sends 1-2-3-4-5; keep only the digits (any script).
            code = "".join(str(int(c)) for c in str(value or "") if c.isdecimal())
            if not code:
                return {"ok": False, "stage": "error", "error": "code required"}
            try:
                # Cycle 100: raw single-invoke SignInRequest (see
                # _sign_in_code_raw). Composition fits the ~55s
                # worker wait: 4 + 5 + 10 + 5 + (3+10) + 5 + 12 = 54;
                # the healthy path is ~2-3s total.
                _si_user = await self._invoke_retry(
                    lambda: self._sign_in_code_raw(self._pending_phone, self._pending_hash, code),
                    timeout=10, retry_timeout=12, phase="sign_in",
                    is_done=lambda: self._probe_authorized(),
                    disc_timeout=3, conn_timeout=10, probe_timeout=5)
            except Exception as exc:
                if type(exc).__name__ == "SessionPasswordNeededError":
                    return {"ok": True, "stage": "password_needed"}
                return {"ok": False, "stage": "error", "error": "%s: %s" % (type(exc).__name__, str(exc)[:200])}
            # Cycle 98/100: True = the probe found the session
            # already authorized (attempt 1 landed server-side, its
            # response was lost) — never resubmit the single-use code.
            if _si_user is not True and getattr(_si_user, "id", None) is None:
                return {"ok": False, "stage": "error", "error": "sign_in returned no user (%s)" % self._login_diag()}
            return await self._after_login()

        async def go_password():
            if not await self._wait_connected(4):
                return {"ok": False, "stage": "error", "error": "not connected (stage=%s)" % (self.state.get("stage") or "?")}
            if await self._probe_authorized(timeout=5):
                return await self._after_login()
            try:
                # Cycle 100: GetPassword (read-only, own retry) +
                # local SRP compute_check (Cycle 98 g=2 patch) +
                # raw CheckPassword with probe recovery — each a
                # single bounded invoke instead of Telethon's
                # bundled sign_in(password=…) chain.
                functions, _types100, pwd_mod100 = _telethon_tl()
                pwd = await self._invoke_retry(
                    lambda: self.client(functions.account.GetPasswordRequest()),
                    timeout=6, retry_timeout=8, phase="sign_in_password_get",
                    disc_timeout=2, conn_timeout=8)
                secret = pwd_mod100.compute_check(pwd, str(value or ""))
            except Exception as exc:
                return {"ok": False, "stage": "error", "error": "%s: %s" % (type(exc).__name__, str(exc)[:200])}
            try:
                _pw_user = await self._invoke_retry(
                    lambda: self._check_password_raw(secret),
                    timeout=8, retry_timeout=10, phase="sign_in_password",
                    is_done=lambda: self._probe_authorized(),
                    disc_timeout=2, conn_timeout=8, probe_timeout=5)
            except Exception as exc:
                return {"ok": False, "stage": "error", "error": "%s: %s" % (type(exc).__name__, str(exc)[:200])}
            if _pw_user is not True and getattr(_pw_user, "id", None) is None:
                return {"ok": False, "stage": "error", "error": "sign_in(password) returned no user (%s)" % self._login_diag()}
            return await self._after_login()

        async def go_logout():
            try:
                done = await self.client.log_out()
            except Exception as exc:
                return {"ok": False, "stage": "error", "error": "logout failed: %s: %s" % (type(exc).__name__, str(exc)[:160])}
            if done is False:
                return {"ok": False, "stage": "error", "error": "logout failed: Telegram rejected the request"}
            self._entity_cache.clear()
            self._sent_ids.clear()
            try:  # Cycle 121: forget persisted sent-ids on logout
                _sf121 = getattr(self, "_sent_ids_file", None)
                if _sf121 and os.path.isfile(_sf121):
                    os.unlink(_sf121)
            except Exception:
                pass
            self.state["loggedIn"] = False
            self.state["meId"] = None
            self.state["meUsername"] = None
            self._pending_phone = None
            self._pending_hash = None
            return {"ok": True, "stage": "logged_out"}

        runners = {"start": go_start, "code": go_code, "password": go_password, "logout": go_logout}
        fn = runners.get(step)
        if fn is None:
            return {"ok": False, "stage": "error", "error": "unknown login step"}
        if self.loop is None or self.client is None:
            # Login can also bootstrap the connection on demand.
            if not self.start() and not (self.thread is not None and self.thread.is_alive()):
                return {"ok": False, "stage": "error", "error": "userbot cannot start (telethon/credentials missing)"}
            for _ in range(50):
                if self.client is not None and self.loop is not None:
                    break
                time.sleep(0.2)
            if self.client is None:
                return {"ok": False, "stage": "error", "error": "userbot client not ready yet; retry in a few seconds"}
        async def owned():
            # let a pending reconnect land before pausing the monitor
            if step != "logout":
                await self._wait_connected(5)
            self._login_busy += 1
            try:
                result = await fn()
            finally:
                self._login_busy -= 1
            if not result.get("ok"):
                _log.warning("login %s failed: %s | telethon: %s", step,
                             result.get("error"), " || ".join(_recent_logs(15)))
            return result

        return self._call(owned, timeout=60)

    async def _after_login(self):
        try:
            me = await asyncio.wait_for(self.client.get_me(), timeout=15)
            self.state["loggedIn"] = True
            self.state["meId"] = getattr(me, "id", None)
            self.state["meUsername"] = getattr(me, "username", None)
        except Exception:
            pass
        self._pending_phone = None
        self._pending_hash = None
        self._protect_session()
        return {"ok": True, "stage": "logged_in", "meUsername": self.state.get("meUsername")}
