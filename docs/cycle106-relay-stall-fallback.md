# Cycle 106 — relay half-open black hole + proxy fallback

## Owner live-fire

The VPS agent errored on userbot jobs:

```
timeout after 35s (stage=connected framesIn=92 framesOut=150 lastFrameAge=34s)
```

while `/ubstatus` showed connected. Owner: «چرا ایجنت vps ارور میده — برطرفش کن شده باشه روش vpn وصل کن — Vps باید به تلگرام وصل بشه» (fix it by any means; connect a VPN if needed; the VPS must reach Telegram).

## Diagnosis — two stacked blind spots, one corpse pipe

1. **DO side.** `MtprotoRelayDO` pumped `socket.readable` with no liveness bound. When the TCP socket to the Telegram DC dies half-open (no FIN/RST — DC-side eviction or path death), `reader.read()` hangs forever. Agent frames keep vanishing into the socket's write buffer (Cycle 97 already fails fast on write *errors*), and WS ping/pong at the Cloudflare edge stays green because it never traverses the DO's socket. Perfect black hole: `framesOut` grows, `framesIn` freezes, stage stays `connected`.
2. **Agent side.** `_pump_frames` used unbounded `async for msg in _ws`, so the same half-open WS never produced EOF and Telethon invokes burned their full 35s job budget before the watchdog's 45s ping noticed. Worse, `_relay_failures` reset on bare WS handshake success, so repeated deaths never accumulated — and `_transport_kind` (Cycle 97) could never leave the relay, even with a working proxy bypass configured in env.

Verified against installed Telethon 1.46 source: `_keepalive_loop` (client/updates.py) pings every ~60s and the manager watchdog pings every 45s, so >150s of inbound silence on a healthy pipe is impossible — silence that long *is* death.

## Fixes (three independent layers)

- **DO watchdog** (`worker/index.js`, `MtprotoRelayDO`): each socket read races a 15s tick; 180s without a read closes the WS (`socket.closed` fast-paths FIN/error). The agent reconnects onto a fresh DC socket.
- **Agent pump stall teardown** (`agent/userbot.py`): every `ws.recv()` is bounded by `_RELAY_STALL_SEC` (150s default, `SYLVIE_MT_STALL_SEC` env). Silence tears the pipe down (EOF in `finally`), so pending invokes fail fast and `_invoke_retry`/watchdog rebuild immediately instead of burning job budgets.
- **Proxy fallback — the "VPN" path**: `_relay_failures` now resets only on proven round trips (authorized probe / monitor ping success). After 3 consecutive relay failures, `_transport_kind` switches to a proxy: `SYLVIE_AGENT_PROXY` env (already provisioned by deploy-agent.yml from `$PROXY`) or the egress pool's healthy pick via injected `proxy_provider=_ub_proxy_provider`. If the proxy dies too, the counter resets and the two paths alternate under backoff. Direct is still never chosen while a relay is configured (Cycle 97). `relayDown`/`proxyFallback` ride the heartbeat; `/ubstatus` names the fallback state honestly.

Versions: Worker 1.98.0, agent 1.39.0. Coverage: transport-selection matrix + pump stall-EOF unit tests (`agent/test_agent.py` Cycle 106 block, fake-telethon safe), DO watchdog/fallback strings + version pins (pipeline Test 106), `/ubstatus` fallback rendering (handler smoke).

## Lesson

- A tunnel is only as healthy as its farthest socket. Liveness must be proven end-to-end (a real MTProto round trip), never inferred from any single layer's handshake — WS open ≠ DO alive ≠ DC socket alive.
- Every unbounded `recv()`/`read()` on a network path eventually becomes a silent black hole; bound it, or the failure mode is "connected forever, delivers nothing".
- A fallback that can never engage is decoration. The Cycle-97 "never abandon the relay" rule was correct against *direct* (unreachable from this VPS) but wrong against *proxy*: keep the primary path sacred, give the failed state somewhere real to go.
