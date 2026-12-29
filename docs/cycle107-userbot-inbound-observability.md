# Cycle 107 — userbot no-reply: inbound observability

## Owner live-fire

«جواب نمیده یوزربات» with `/ubstatus` showing: logged in ✅, connected ✅, Cloudflare relay ✅, frames moving (send 94 / receive 53, last frame 32s ago), account 9230279480 — and a bare `TimeoutError:` as the recent error. Saved Messages got no replies.

## What was proven offline (real Telethon 1.46 objects)

- `events.NewMessage()` with no arguments is **not** incoming-only: `incoming=None, outgoing=None` → `_no_check` — the filter passes outgoing messages too (telethon/events/newmessage.py). The obvious-suspect theory died on source inspection.
- A real `types.Message(out=True, peer=PeerUser(self))` wrapped in `NewMessage.Event` serializes and queues correctly through `UserbotManager._on_event` (chatType private, fromId=self). Handler registration (`_new_client`), the Worker gate (`SYLVIE_OWNER_CHAT_ID` is provisioned by deploy.yml), delivery marking (`ubMark80` → `ubShould80`), and poll drain are all code-correct.
- Telethon's `_update_loop` (client/updates.py): dispatch runs as tasks (`sequential_updates=False` default), `catch_up=False` default — but the loop is single-threaded: while it awaits a `get_difference`/`get_channel_difference` invoke (no internal timeout), **no queued update dispatches**. On this slow relay pipe (post-connect `get_me` probe timed out at 15s in the owner's paste), a stalled difference fetch wedges dispatch while sender-level pings/invokes keep `/ubstatus` green. A *finished* loop task is the other silent-death shape.

So the break lives in live dispatch/delivery state that previously reported nothing. Guessing again would just cycle blind — instrument first, then strike precisely.

## Fixes

- **Agent counters**: `_events_seen`/`_events_queued` in `_on_event`, `lastEventAt`/`lastEventChat` stamped per queued event; heartbeat fields `eventsSeen/eventsQueued/lastEventAgeSec/lastEventChatId`.
- **Loop liveness**: monitor checks `client._updates_handle.done()` each tick; a dead loop task forces rebuild and records `_updates_error` into `state.error` («update loop died: …») instead of idling behind `stage=connected`.
- **Last job error**: `_call` records `lastJobError` (timeout snapshot/transport/not-running) — send failures stop being masked into silence downstream.
- **Stale error hygiene**: monitor ping success clears `state.error` (the bare `TimeoutError:` from a slow probe used to stick forever).
- **Worker**: passthrough + fail-soft keys; `/ubstatus` renders «رویدادهای یوزربات: دریافتی N · در صف M · آخرین رویداد …» and «آخرین خطای کار یوزربات: …»; poll handler bumps `ub_events_seen`/`ub_event_dropped` diag counters (gate drops become countable).

Versions: Worker 1.99.0, agent 1.40.0. Coverage: agent unit checks (dispatch counting, echo suppression still counted, group queueing, lastJobError), pipeline Test 107, handler-smoke `/ubstatus` rendering.

## Reading the next `/ubstatus` (decision table)

| Signal after a test message in Saved Messages | Broken layer |
|---|---|
| `دریافتی` (eventsSeen) does not increase | Telethon dispatch never fires (loop wedge/box) — attack with sender-mock gap scenario |
| eventsSeen ↑, eventsQueued stays | serialize/queue drop (echo-suppression false positive) |
| eventsQueued ↑, no reply, `آخرین خطای کار` shows send timeout | reply job failing on agent (pipe/invoke) |
| eventsQueued ↑, no error, no reply | Worker gate/pipeline (check `ub_event_dropped` counter / 🐛 bug reports in Saved Messages) |

## Lesson

- Verify library semantics in the installed source before theorizing: two of three initial suspects (`NewMessage` incoming-only default, forced catch-up) were disproven by reading telethon 1.46.
- When every static link checks out, the missing capability is observability at the layer boundary — counters at dispatch, queue, gate, and job-result turn the next failure into a one-screenshot diagnosis.
- A green `stage` that only proves the sender is connected is not liveness. Liveness = updates dispatched + round trips proven.
