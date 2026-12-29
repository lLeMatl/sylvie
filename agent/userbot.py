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
import html
import io
import logging
import os
import queue
import re
import threading
import time
from collections import deque


def _env(name, default=""):
    return os.environ.get(name, default).strip()


def _strict_privacy():
    return (
        _env("SYLVIE_VPS_PRIVACY_MODE").lower() in {"1", "true", "yes", "on", "strict", "zero-knowledge", "zero_knowledge"}
        or _env("SYLVIE_PRIVACY_MODE").lower() in {"strict", "zero-knowledge", "zero_knowledge"}
        or _env("SYLVIE_STRICT_PRIVACY").lower() in {"1", "true", "yes", "on"}
    )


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
    if _strict_privacy():
        raise RuntimeError("Telethon disabled by strict privacy mode")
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
_RELAY_STATS = {"in": 0, "out": 0, "lastIn": 0.0, "lastOut": 0.0, "opens": 0}


def _relay_stats_snapshot():
    last = max(_RELAY_STATS["lastIn"], _RELAY_STATS["lastOut"])
    return {
        "framesIn": int(_RELAY_STATS["in"]),
        "framesOut": int(_RELAY_STATS["out"]),
        "lastFrameAgeSec": int(time.time() - last) if last else None,
        "relayOpens": int(_RELAY_STATS["opens"]),
    }


_RECENT_LOGS = deque(maxlen=40)


class _RecentLogHandler(logging.Handler):
    def emit(self, record):
        try:
            msg = record.getMessage()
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
    if _strict_privacy():
        return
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
    if _strict_privacy():
        return []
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
    if _strict_privacy():
        return False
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
    if _strict_privacy():
        raise RuntimeError("Telethon relay disabled by strict privacy mode")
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
                try:
                    self._log.warning("relay ws open to %s failed: %s: %s",
                                      _where97, type(_exc97).__name__, str(_exc97)[:120])
                except Exception:
                    pass
                raise
            self._ws = ws
            _RELAY_STATS["opens"] += 1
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
                try:
                    self._log.warning("relay pump silent %.0fs — tearing down dead pipe", _RELAY_STALL_SEC)
                except Exception:
                    pass
            except asyncio.CancelledError:
                raise
            except Exception:
                pass
            finally:
                try:
                    _reader.feed_eof()
                except Exception:
                    pass

        async def _send_loop(self):
            try:
                while self._connected:
                    data = await self._send_queue.get()
                    # Cycle 96: bounded send — a dead peer must fail
                    # the loop fast, never wedge the queue forever.
                    await asyncio.wait_for(self._ws.send(self._codec.encode_packet(data)), timeout=15)
                    _RELAY_STATS["out"] += 1
                    _RELAY_STATS["lastOut"] = time.time()
            except asyncio.CancelledError:
                pass
            except Exception as exc:
                try:
                    self._log.info("relay send loop ended: %s", exc)
                except Exception:
                    pass
                await self.disconnect()

        async def disconnect(self):
            # Cycle 96: kill our side first (pump + socket), then let
            # Telethon cancel its send/recv tasks — the old order
            # raced feed-after-EOF between the two.
            await self._teardown_ws()
            try:
                await super().disconnect()
            except Exception:
                pass

    _RELAY_CONN_CLS = _RelayWsConnection
    return _RELAY_CONN_CLS


class UserbotManager:
    def __init__(self, workspace, client_factory=None, proxy_provider=None, on_event=None):
        self.workspace = workspace
        self.strict_privacy = _strict_privacy()
        # A Telethon session is an account credential and a datastore of
        # dialog metadata. Strict mode disables it before any path is
        # created or any Telethon log handler is installed.
        self.enabled = not self.strict_privacy and _env("SYLVIE_USERBOT", "on").lower() != "off"
        self.api_id = "" if self.strict_privacy else (_env("TELEGRAM_API_ID") or _env("SYLVIE_TELEGRAM_API_ID"))
        self.api_hash = "" if self.strict_privacy else (_env("TELEGRAM_API_HASH") or _env("SYLVIE_TELEGRAM_API_HASH"))
        sess_dir = os.path.join(str(workspace), ".userbot")
        self.session_path = os.path.join(sess_dir, "sylvie-session")
        self._sess_dir = sess_dir
        self.events = queue.Queue(maxsize=200)
        self.thread = None
        self.loop = None
        self.client = None
        self._client_factory = client_factory
        self._proxy_provider = proxy_provider  # Cycle 106: harvested-proxy fallback source (callable or None)
        self._wake_callback = on_event  # Instant wake callback for adaptive free-tier polling
        self._pending_phone = None
        self._pending_hash = None  # Cycle 98: survives client rebuilds
        self._entity_cache = {}
        # (chat_id, message_id) of messages WE sent through the account:
        # their NewMessage echoes must never re-enter the pipeline
        # (self-chat loop prevention, agent-side layer).
        self._sent_ids = {}  # insertion-ordered
        self._events_seen = 0  # Cycle 108: inbound dispatch observability
        self._events_queued = 0
        self._action_tasks = {}
        self._send_lock = None  # created on the userbot loop
        self._relay_failures = 0
        self._login_reconnecting = False
        # >0 while a login step owns the client: the monitor must not
        # replace or disconnect it (e.g. during Telethon's DC switch,
        # when is_connected() is legitimately False for a while).
        self._login_busy = 0
        if not self.strict_privacy:
            _ensure_log_capture()
        self._proxy = None if self.strict_privacy else self._proxy_tuple()
        self.state = {"started": False, "loggedIn": False, "meId": None,
                      "meUsername": None, "error": None, "stage": "idle",
                      "transport": None, "lastEventAt": None, "lastEventChat": None, "lastJobError": None, "lastJobOkAt": None}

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

    # -- capability probes -------------------------------------------------
    @property
    def configured(self):
        return bool(self.enabled and self.api_id and self.api_hash)

    @property
    def available(self):
        if self.strict_privacy:
            return False
        if self._client_factory is not None:
            return True
        try:
            import telethon  # noqa: F401
            return True
        except Exception:
            return False

    def status(self):
        if self.strict_privacy:
            return {
                "strictPrivacy": True, "available": False, "configured": False,
                "loggedIn": False, "meId": None, "meUsername": None,
                "error": "disabled by strict privacy mode", "stage": "disabled",
                "proxyUsed": False, "transport": None, "relayEnv": False,
                "wsLib": False, "relayFailures": 0, "connAlive": False,
                "framesIn": 0, "framesOut": 0, "lastFrameAgeSec": None, "lastLog": [],
            }
        return {
            "strictPrivacy": bool(self.strict_privacy),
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
            "proxyFallback": bool(getattr(self, "_proxy", None) or getattr(self, "_proxy_provider", None)),
            "stallSec": _RELAY_STALL_SEC,
            # Cycle 108: inbound-event vital signs — did the
            # owner's Saved Messages even dispatch?
            "eventsSeen": int(getattr(self, "_events_seen", 0) or 0),
            "eventsQueued": int(getattr(self, "_events_queued", 0) or 0),
            "eventsDrained": int(getattr(self, "_events_drained", 0) or 0),  # Cycle 109
            "lastJobOkAgeSec": (int(time.time() - self.state["lastJobOkAt"]) if self.state.get("lastJobOkAt") else None),
            "lastEventAgeSec": (int(time.time() - self.state["lastEventAt"]) if self.state.get("lastEventAt") else None),
            "lastEventChatId": self.state.get("lastEventChat"),
            "lastJobError": self.state.get("lastJobError"),
            # Cycle 95: pipe vital signs (is the relay actually
            # flowing? is the stage honest? what did Telethon say?)
            "connAlive": (self.state.get("stage") == "connected"
                          and (self.client is None or self._client_alive(self.client))),
            "framesIn": _relay_stats_snapshot()["framesIn"],
            "framesOut": _relay_stats_snapshot()["framesOut"],
            "lastFrameAgeSec": _relay_stats_snapshot()["lastFrameAgeSec"],
            "lastLog": _recent_logs(3),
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
        relay_ok = bool(_env("SYLVIE_MT_RELAY")) and _ws_lib_ok()
        if relay_ok and int(getattr(self, "_relay_failures", 0) or 0) < 3:
            return "relay"
        if self._active_proxy():
            return "proxy"
        if relay_ok:
            return "relay"
        return "direct"

    def _protect_session(self):
        if self.strict_privacy:
            return
        # Telethon stores the account key in "<session_path>.session".
        for path, mode in ((self._sess_dir, 0o700), (self.session_path + ".session", 0o600)):
            try:
                if os.path.exists(path):
                    os.chmod(path, mode)
            except OSError:
                pass

    def _make_client(self):
        if self.strict_privacy:
            raise RuntimeError("userbot disabled by strict privacy mode")
        kind = self._transport_kind()
        self.state["transport"] = kind
        if self._client_factory is not None:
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
                      auto_reconnect=False)
        if kind == "relay":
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
        except Exception:
            pass
        self.client = client
        return client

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
        # connected.
        self._login_reconnecting = True
        self.state["stage"] = "reconnecting"
        try:
            # Cycle 99: only disconnect a LIVE client. Bound-cancelling
            # disconnect() on a down sender corrupts Telethon state.
            if self.client is not None and self._client_alive(self.client):
                await self._quiet_disconnect(self.client, disc_timeout)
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
        disc = getattr(client, "disconnect", None)
        if callable(disc):
            try:
                await asyncio.wait_for(disc(), timeout=timeout)
            except Exception:
                pass

    def _login_diag(self):
        # Cycle 98: one-line diagnostics for tagged login errors.
        # Contains "framesIn=" so the Worker's diagnostics branch
        # surfaces the detail verbatim to the owner.
        snap = _relay_stats_snapshot()
        return ("stage=%s framesIn=%s framesOut=%s lastFrameAge=%ss transport=%s" % (
            self.state.get("stage") or "?", snap["framesIn"], snap["framesOut"],
            snap["lastFrameAgeSec"], self.state.get("transport") or "?"))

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
        if self.strict_privacy:
            return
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
                    self.state["error"] = None
                except Exception as exc:
                    self.state["error"] = "%s: %s" % (type(exc).__name__, str(exc)[:160])
                last_keep = time.time()
                while True:
                    await asyncio.sleep(5)
                    if self._login_busy or self._login_reconnecting:
                        continue
                    if self.client is not client:
                        client = self.client  # login swapped in a fresh one
                    if not self._client_alive(client):
                        died = True
                        break
                    # Cycle 108: a dead Telethon update loop (task
                    # done) stops ALL dispatch while the sender
                    # still looks connected — rebuild instead of
                    # idling forever behind a healthy stage.
                    _uh108 = getattr(client, "_updates_handle", None)
                    try:
                        _uh_done108 = _uh108 is not None and hasattr(_uh108, "done") and _uh108.done()
                    except Exception:
                        _uh_done108 = False
                    if _uh_done108:
                        _uerr108 = getattr(client, "_updates_error", None)
                        self.state["error"] = ("update loop died: %s: %s" % (type(_uerr108).__name__, str(_uerr108)[:140])) if _uerr108 is not None else "update loop ended while connected (Cycle 108)"
                        died = True
                        break
                    if time.time() - last_keep >= 45:
                        last_keep = time.time()
                        try:
                            await self._ping(client, 10)
                            self._relay_failures = 0  # Cycle 106: round trip proven
                            self.state["error"] = None  # Cycle 108: pipe proven — clear stale probe errors
                        except _TRANSPORT_ERRORS:
                            if self._login_busy or self.client is not client:
                                continue  # a login took over meanwhile
                            died = True
                            break
                        except Exception:
                            pass
                        if self.state.get("meId") is None:
                            await self._refresh_identity(client)
                    self.state["stage"] = "connected"
            except Exception as exc:
                self.state["error"] = "%s: %s" % (type(exc).__name__, str(exc)[:160])
                self.state["stage"] = "connect_failed"
                if self.state.get("transport") == "relay":
                    # Cycle 106: count toward the proxy-fallback
                    # threshold (3 straight failures; resets only on
                    # a proven round trip — see _transport_kind).
                    self._relay_failures = getattr(self, "_relay_failures", 0) + 1
                elif self.state.get("transport") == "proxy":
                    # the fallback died too — fresh relay chance next
                    # round; the backoff below paces the alternation.
                    self._relay_failures = 0
                await asyncio.sleep(delay)
                delay = min(delay * 2, 60)
            if died:
                self.state["stage"] = "disconnected"
                self.state["error"] = "connection lost (watchdog); reconnecting"
                if self.state.get("transport") == "relay":
                    self._relay_failures = getattr(self, "_relay_failures", 0) + 1
                elif self.state.get("transport") == "proxy":
                    self._relay_failures = 0
                await asyncio.sleep(delay)
                delay = min(delay * 2, 60)
            try:
                _disc = getattr(client, "disconnect", None)
                if callable(_disc):
                    await asyncio.wait_for(_disc(), timeout=10)
            except Exception:
                pass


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
    async def _on_event(self, event):
        if getattr(self, "strict_privacy", _strict_privacy()):
            return
        try:
            self._events_seen = getattr(self, "_events_seen", 0) + 1  # Cycle 108
            if getattr(event, "out", False):
                async with self._sending():
                    pass
            for attr, getter in (("chat", "get_chat"), ("sender", "get_sender")):
                fetch = getattr(event, getter, None)
                if getattr(event, attr, None) is None and callable(fetch):
                    try:
                        await asyncio.wait_for(fetch(), timeout=10)
                    except Exception:
                        pass
            ev = self.serialize_event(event)
            if ev is None:
                return
            try:
                await self._enrich_event_identities(event, ev)
            except Exception:
                pass
            try:
                media = await self._fetch_media(event)
                if media:
                    ev.update(media)
            except Exception:
                pass
            _put108 = False
            try:
                self.events.put_nowait(ev)
                _put108 = True
            except queue.Full:
                try:
                    self.events.get_nowait()
                    self.events.put_nowait(ev)
                    _put108 = True
                except Exception:
                    pass
            if _put108:
                self._events_queued = getattr(self, "_events_queued", 0) + 1
                self.state["lastEventAt"] = time.time()
                self.state["lastEventChat"] = ev.get("chatId")
                if callable(getattr(self, "_wake_callback", None)):
                    try:
                        self._wake_callback()
                    except Exception:
                        pass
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
        if (bot_chat_id, getattr(msg, "id", None)) in self._sent_ids:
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
            "meId": self.state.get("meId"),  # Cycle 110: account id for the Worker self-chat gate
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
        }
        if fwd_id is not None:
            out["forwardFromId"] = fwd_id
        if fwd_hidden:
            out["forwardHiddenName"] = fwd_hidden
        if ev_mentions:
            out["mentions"] = ev_mentions
        return out

    def drain_events(self, limit=20):
        if getattr(self, "strict_privacy", _strict_privacy()):
            while True:
                try:
                    self.events.get_nowait()
                except queue.Empty:
                    break
            return []
        out = []
        while len(out) < limit:
            try:
                out.append(self.events.get_nowait())
            except queue.Empty:
                break
        if out:
            self._events_drained = getattr(self, "_events_drained", 0) + len(out)  # Cycle 109
        return out

    def requeue_events(self, events):
        if self.strict_privacy:
            return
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
        if self.strict_privacy:
            return {"ok": False, "error": "userbot disabled by strict privacy mode"}
        if self.loop is None or self.client is None:
            self.state["lastJobError"] = "userbot not running"  # Cycle 108
            return {"ok": False, "error": "userbot not running"}
        fut = asyncio.run_coroutine_threadsafe(factory(), self.loop)
        try:
            _res109 = fut.result(timeout=timeout)
            # Cycle 109: ok:False RETURNS (peer not resolvable,
            # floodwait, ...) used to vanish silently — only
            # exceptions were recorded, so /ubstatus looked
            # clean while every userbot_send failed.
            try:
                if isinstance(_res109, dict):
                    if _res109.get("ok") is True:
                        self.state["lastJobOkAt"] = time.time()
                    elif _res109.get("ok") is False and _res109.get("error"):
                        self.state["lastJobError"] = str(_res109["error"])[:160]
            except Exception:
                pass
            return _res109
        except Exception as exc:
            fut.cancel()  # do not let an abandoned job act later
            # Cycle 98: a phase-tagged TimeoutError raised inside
            # the job keeps its message; only a BARE timeout (the
            # _call deadline itself / untagged inner waits, str()
            # empty) gets the generic snapshot text.
            if type(exc).__name__ == "TimeoutError" and not str(exc):
                _snap = _relay_stats_snapshot()
                _msg108 = "timeout after %ss (stage=%s framesIn=%s framesOut=%s lastFrameAge=%ss)" % (timeout, self.state.get("stage") or "?", _snap["framesIn"], _snap["framesOut"], _snap["lastFrameAgeSec"])
                self.state["lastJobError"] = _msg108  # Cycle 108
                return {"ok": False, "error": _msg108}
            _msg108 = "%s: %s" % (type(exc).__name__, str(exc)[:160])
            self.state["lastJobError"] = _msg108  # Cycle 108
            return {"ok": False, "error": _msg108}

    async def _resolve(self, bot_id, username=None):
        if self.strict_privacy:
            return None
        bot_id = _peer_key(bot_id)
        if bot_id in self._entity_cache:
            return self._entity_cache[bot_id]
        # Cycle 109: sending to ourselves (Saved Messages) must
        # never depend on session-cache luck — get_me always
        # resolves the self peer.
        try:
            _me_id109 = self.state.get("meId")
        except Exception:
            _me_id109 = None
        if _me_id109 is not None and str(bot_id) == str(_peer_key(_me_id109)):
            try:
                _me109 = await self.client.get_me()
                if _me109 is not None:
                    self._entity_cache[bot_id] = _me109
                    return _me109
            except Exception:
                pass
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
            async with self._sending():
                try:
                    sent = await self.client.send_message(ent, text, parse_mode="html", reply_to=reply_to)
                except Exception as exc:
                    if type(exc).__name__ == "FloodWaitError":
                        return self._flood(exc)
                    if isinstance(exc, _TRANSPORT_ERRORS):
                        raise  # it may have been delivered: never send twice
                    sent = await self.client.send_message(ent, _strip_tags(text), parse_mode=None,
                                                          reply_to=reply_to)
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

    def send_file(self, bot_id, data_b64, file_name, caption="", reply_to=None, username=None):
        import base64
        async def go():
            ent = await self._resolve(bot_id, username)
            if ent is None:
                return {"ok": False, "error": "peer not resolvable: %s" % bot_id}
            raw = io.BytesIO(base64.b64decode(data_b64 or ""))
            raw.name = os.path.basename(str(file_name or "")) or "file"
            async with self._sending():
                try:
                    sent = await self.client.send_file(ent, raw, caption=caption or None,
                                                       parse_mode="html" if caption else None,
                                                       reply_to=reply_to)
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
                if type(exc).__name__ == "MessageNotModifiedError":
                    return {"ok": True, "messageId": int(msg_id)}
                if isinstance(exc, _TRANSPORT_ERRORS):
                    raise
                await self.client.edit_message(ent, int(msg_id), _strip_tags(text), parse_mode=None)
            return {"ok": True, "messageId": int(msg_id)}
        return self._call(go)

    def action(self, bot_id, action="typing", username=None):
        async def go():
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
                except Exception:
                    pass
            self._action_tasks[key] = asyncio.ensure_future(_hold())
            return {"ok": True}
        return self._call(go, timeout=10)

    def delete_message(self, bot_id, msg_id, username=None):
        async def go():
            ent = await self._resolve(bot_id, username)
            if ent is None:
                return {"ok": False, "error": "peer not resolvable: %s" % bot_id}
            await self.client.delete_messages(ent, [int(msg_id)])
            return {"ok": True}
        return self._call(go)

    def lookup_target(self, bot_id, query, group_only=False):
        q = str(query or "").strip()
        if not q:
            return {"ok": False, "error": "query required"}
        if not self.state.get("loggedIn"):
            return {"ok": False, "error": "userbot not logged in"}

        async def go():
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
                    except Exception as exc:
                        if type(exc).__name__ == "FloodWaitError":
                            return self._flood(exc)
            elif group_only:
                return {"ok": False, "error": "group_only_restriction"}
            return {"ok": True, "matches": matches[:8]}
        return self._call(go, timeout=15)

    async def _wait_connected(self, timeout=20):
        if self.strict_privacy:
            return False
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
        if self.strict_privacy:
            return {"ok": False, "stage": "error", "error": "userbot disabled by strict privacy mode"}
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
        if self.strict_privacy:
            return {"ok": False, "stage": "error", "error": "userbot disabled by strict privacy mode"}
        try:
            me = await asyncio.wait_for(self.client.get_me(), timeout=15)
            self.state["loggedIn"] = True
            self.state["meId"] = getattr(me, "id", None)
            self.state["meUsername"] = getattr(me, "username", None)
            try:
                if getattr(me, "id", None) is not None:
                    self._entity_cache[me.id] = me  # Cycle 109: seed self peer
            except Exception:
                pass
        except Exception:
            pass
        self._pending_phone = None
        self._pending_hash = None
        self._protect_session()
        return {"ok": True, "stage": "logged_in", "meUsername": self.state.get("meUsername")}
