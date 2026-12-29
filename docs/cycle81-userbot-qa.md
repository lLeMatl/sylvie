# Cycle 81 — userbot completeness: persona QA record

Two scripted walks over the Cycle 80 userbot surfaces, complaints kept
honest, fixes mapped to code. (Same ritual as `docs/cycle80-group-qa.md`.)

## UI walk — غلام حسین عسکری complains to امیر زارعی

1. «/ubstatus می‌گه Telethon نصب است؟ کاربر که برنامه‌نویس نیست؛
   این کلمهٔ فنی سر خط اول چسبیده به چشم.» → برچسب فارسی‌محور شد:
   «موتور یوزربات نصب است» و شناسهٔ عددی اکانت هم اضافه شد.
2. «وقتی کد ورود اشتباهه، متن خام خطای Telethon انگلیسی
   (PhoneCodeInvalidError) میاد جلو چشم کاربر.» → خطاهای لاگین در
   Worker به پیام فارسی راهنما نگاشت می‌شوند (کد اشتباه/منقضی، رمز
   دومرحله‌ای اشتباه، flood، کلید API نامعتبر).
3. «/vpsstatus هیچ ردی از یوزربات نداره؛ باید بری /ubstatus جدا
   بزنی تا بفهمی وصل هستی یا نه.» → خط «یوزربات (MTProto)» با
   وضعیت اتصال و راهنمای قدم بعد به /vpsstatus اضافه شد.

## UX walk — محمد جمشیدی complains to حسین کرمی

1. «توی گروه، به بات می‌شد با اسم «سیلوی» خطاب کرد، ولی یوزربات
   فقط @منشن می‌فهمید؛ کاربر عادت داشت با اسم صدا بزند و سکوت
   می‌دید.» → گیت گروه یوزربات حالا @منشن، ریپلای به پیام خودِ
   اکانت، یا خطاب با نام (همان `isSylvieAddressed` بات) را می‌پذیرد.
2. «تایپینگِ «در حال نوشتن…» روی یوزربات نمی‌آمد؛ انگار مرده.» →
   `postChatAction80` اندیکاتورهای typing/record/upload را روی
   همان ترانسپورتی که چت دارد می‌فرستد (MTProto action از ایجنت،
   coalesce‌شده هر ۵ ثانیه تا صف جاب‌ها چرن نکنند).
3. «عکس/ویس می‌فرستادی به اکانت، سیلوی سکوت می‌کرد — بدترین حس.»
   → مدیای ورودی MTProto دانلود و وارد پایپلاین می‌شود: عکس به
   بینایی ماشین (بایت مستقیم، بدون file_id بات)، ویس/صوت به
   Whisper روی VPS از مسیر blob+relay موجود. فایل بالای ۶ مگابایت
   هم سکوت نمی‌گیرد: پیام راهنما می‌آید که از راه بات بفرستد.
4. «رسانه‌ای که لینک داشت (عکس تولیدشده و…) اول می‌رفت سراغ بات
   که اصلاً توی چت نیست، بعد تازه fallback می‌شد.» → روی مسیر
   یوزربات، تلاش URL-فرستادن بات رد می‌شود و مستقیم بایت از راه
   اکانت آپلود می‌شود؛ سقف payload هم از ۱.۵ به ۶ مگابایت بایت
   (base64) رفت.

## Deliberately not done

- Cloud-first STT برای مدیای MTProto: file_id بات وجود ندارد؛
  مسیر VPS Whisper امن‌تر هم هست و relay موجود همان را کامل
  پوشش می‌دهد (transcript → پایپلاین، پاسخ صوتی طبق pref).
- ویدیوی بزرگ از راه یوزربات (بالای ~۴.۵MB باینری): سقف KV صف؛
  fallback بات تلاش می‌کند و در نبود بات، پیام خطای موجود مسیر
  رسانه می‌آید. سقف ۶MB برای مدیای ورودی هم همین‌جا صادقانه
  اعلام شده.
- `disable_notification` روی MTProto معادل ندارد (silent جداگانه
  در Telethon نیازمند پارامتر جداست)؛ تلاش اول بات روی مسیر
  یوزربات رد می‌شود و پیام عادی از اکانت می‌رود.

## Cycle 82 follow-up (live-fire: «جواب نمیده»)

The first real deploy exposed two stacked bugs the test suites could
not see (fake Telethon client + string needles):

1. **Venv mismatch:** Telethon lived in `/opt/sylvie-agent/venv`
   while the unit runs `/usr/bin/python3` — import failed, userbot
   inert. Fixed by guarded self re-exec into the venv interpreter
   plus a system-wide install in the deploy workflow.
2. **Bootstrap chicken-and-egg:** `/ublogin` was only handled in
   userbot events, but an unauthorized client receives no events.
   Fixed by sharing the ub commands with the bot surface
   (owner-only), which is where the first login now happens.

Lesson recorded: string-needle tests prove presence, not runtime
wiring; the venv/system-python split and the event-availability
ordering are exactly the class of bug only a live login catches.

## Cycle 83 follow-up (live-fire: «userbot unavailable»)

`/ublogin` answered with VPS errors `userbot unavailable` — the
manager was `None` because `import userbot` failed on the VPS:
**`agent/userbot.py` was missing from the deploy workflow's scp
list** and had never been synced since Cycle 80. Local tests could
not see it (the file exists in the repo). Fixes: sync list now
includes `userbot.py` (needle-pinned), the manager retries a failed
import every 60s instead of caching the failure forever, and job
errors carry the import diagnostic, mapped to Persian guidance.

Lesson #3: any new agent module must join the deploy sync list in
the same commit — presence in the repo proves nothing about the VPS.

## Cycle 84 follow-up (live-fire: bare `TimeoutError:`)

With the module finally present, `/ublogin` hung: the direct
VPS→Telegram-DC connection never completed inside the job budget
and the error surfaced as an empty `TimeoutError:`. Fixes: MTProto
rides `SYLVIE_AGENT_PROXY` (python-socks via `telethon[socks]`,
credentials parsed away), connect is `wait_for`-bounded with
backoff retries and a heartbeat-visible stage, login calls are
time-bounded, and timeouts return stage-tagged diagnostics that
`/ubstatus` explains in Persian.

Lesson #4: every network call needs a budget AND a visible stage —
a hang without state looks identical to a hang in code, and only
one of them is fixed by editing code.

## Cycle 85 follow-up (live-fire: stage=connecting, proxyUsed=false)

`/ubstatus` finally told the whole story at once: module present,
keys configured, but no proxy configured and the connect loop
spinning — the VPS's direct path to Telegram DCs simply hangs.
The owner asked for Cloudflare itself as the intermediary bridge.
Implemented as **Cloudflare WARP in proxy mode** on the VPS
(127.0.0.1:40000), verified by a Telegram reachability smoke
before being wired into `SYLVIE_AGENT_PROXY`; proxy mode never
touches the default route or SSH. Login jobs also wait out the
connection window now instead of dying on Telethon's
disconnected error.

Lesson #5: when direct egress is the problem, diagnostics must
distinguish *which hop* fails (stage + proxyUsed did exactly
that) — and the fix should reuse the egress machinery the agent
already trusts rather than inventing a second path.

## Cycle 86 follow-up (owner: «کل یوزربات روی خود کلودفلر باشه»)

WARP never verified on this VPS (proxyUsed stayed false), and the
owner escalated: the whole userbot should ride Cloudflare. Built
the real thing: a Durable-Object WebSocket↔TCP relay
(`/telegram/mtproto-relay`, token-gated, IPv4+MTProto-port targets)
with a custom Telethon transport on the agent (FullPacketCodec
framing verified against real Telethon 1.46 with a local mock
relay). Automatic fallback to proxy/direct after repeated relay
failures; `/ubstatus` shows the live transport. The same cycle
adds the bug-report self-loop (exact errors to the userbot's own
Saved Messages + self-repair notice to the affected user) and the
mother/owner distinctness guard (fail-closed if the ids collide,
role no longer mentioned in guest-facing copy).

Lesson #6: when the transport path itself is the bug, move the
path — don't keep tuning the broken one. And verify transports
against the real library, not a stub of your own imagination.

## Cycle 87 follow-up (owner live-fire: transport=direct, login «ایجنت پاسخ نداد»)

Two independent bugs hid behind one symptom pair. (1) The relay
transport was never even chosen: `websockets` never made it into
the agent venv — it rode along at the END of a best-effort 300s
voice-stack pip (`|| true`), while the system-python gate tested
only `import telethon` and short-circuited. Agent re-execs into
the venv ⇒ relay silently unavailable ⇒ direct ⇒ hang. (2) Even a
healthy login would have failed: Worker login wait was 12s vs the
agent's legitimate ~45s budget (20s wait-connected + 25s
send-code) ⇒ manufactured «ایجنت پاسخ نداد», identical in Cycles
84/85/86 and misread as a transport problem each time.

Fixes: critical pair installs first/separately + joint import
gate; post-start verify in the running interpreter with
self-heal install + service restart; a REAL relay handshake smoke
at deploy time that fails the run loudly; 55s login wait under
`ctx.waitUntil`; heartbeat diagnostics (relayEnv/wsLib/
relayFailures) surfaced in /ubstatus; URL normalization;
`open_timeout=10`.

Lesson #7: wait budgets must nest (webhook ∞ via waitUntil >
Worker wait 55s > agent call 60s budget, ~45s real > stage waits
20+25s), provisioning only counts when verified in the
interpreter that actually runs, and a transport must report WHY
it is not engaged — env/lib/failures — not just what it picked.

## Cycle 88 follow-up (two red deploys: heartbeat frozen at 1.28.0, age 1767s)

The Cycle 87.1 diagnosis earned its keep on the very next run:
`storeWriteOk=false; agentVersion='1.28.0'; heartbeatAgeSec=1767`.
Polls were healthy (journal), yet the KV heartbeat record never
moved — every `kv.put` in touchAgentHeartbeat was failing inside
`catch {}` (with the failure counter's own put failing too).
Prime suspect class: KV writes are a budgeted resource (free
plan: 1,000/day), and the heartbeat writer spent them on
volatile-field flap — stage/error changed every connect-attempt
cycle (~30-90s), each change forcing a put, plus diag bumps and
results. Once the budget died, the failure became invisible
precisely because the error reporting shared the same dead store.

Fixes: stable-projection change-detection (volatile fields never
trigger writes), `/agent/status` surfaces `kvPutError` +
`touchError` (the probe error is computed live in-request, no
storage needed to report storage death), normalizer fail-soft,
per-kind 60s coalescing on diag-counter writes.

Lesson #8: storage writes are a budget, not a free side effect —
audit every put for flap-driven frequency, and NEVER let the
error channel live on the same silently-failing store without a
live-computed fallback signal in the status body.

## Cycle 89 follow-up (kvPutError: "KV put() limit exceeded for the day.")

Confirmed by the Cycle 88 probe: KV's free-plan daily write
budget (1,000 puts/day) was exhausted — heartbeat frozen, queue
writes silently dropped, all inside `catch {}`. The drip was
structural (flap-driven heartbeat puts until Cycle 88, plus
queue/results/presence/diag/probe writes sharing one tiny
budget). Reads were unaffected, which made the failure look like
agent/network trouble for three cycles.

Fix: the store flips DO-preferred (`doFusedKv`): writes to the
Durable Object (no daily cap, strong consistency — the probe now
always reads back), reads DO→KV fallback (lazy migration),
deletes both, `SYLVIE_STORE_DO=off` kill-switch. The Cycle 88
write-frugality remains as defense in depth.

Lesson #9: know every backend's budget before it knows you —
KV writes, KV reads (the 1.2s poll alone is ~72k/day of the
100k read budget), DO requests. Prefer the store whose limits
match the workload shape, and make the *current* error text
visible in the status body — "limit exceeded for the day" ended
a three-cycle mystery in one glance.

## Cycle 90 follow-up (storeKind=do but probe false, kvPutError null)

The fused store flipped production to DO (`storeKind:"do"`, KV
quota errors gone) yet writes still didn't land: probe false,
heartbeat age still growing. The DO adapter's RPC calls were
failing and being swallowed (`catch -> false/null`) — invisible
by construction, and never exercised in production before
because raw KV always took precedence. Test fakes implement
kvGet/kvPut as plain functions; they cannot reproduce RPC-shape
failures.

Fix before understanding: record the real error
(`lastDoAdapterError90`) in every adapter catch, treat
`put() === false` as failure in the status probe, surface
`storeAdapterError` in `/agent/status`. One deploy later the
exact RPC error text is in the annotations.

Lesson #10: an adapter that catches everything must at least
remember what it caught. `catch -> false/null` without keeping
the error is a blackout machine — and untested-in-production
paths (however well faked in tests) stay guilty until proven.

## Cycle 91 follow-up (storeAdapterError names it: plain class, no RPC)

Cycle 90's `storeAdapterError` delivered the exact runtime error
on the first deploy that carried it: the DO class "was not
declared with `extends DurableObject`". Direct RPC method calls
on a stub require the base class; a plain class silently turns
every RPC into a thrown error — which the adapter then swallowed
for years (harmless while the DO path was a dormant fallback,
fatal the moment Cycle 89 made it primary). One-line fix +
global fallback for Node harnesses.

Lesson #11: know your runtime's magic requirements — RPC needs
`extends DurableObject`, sockets need `cloudflare:sockets`,
SQLite DOs need migrations. And keep the error-recording
instrumentation: it converted a three-cycle mystery into a
one-deploy diagnosis, twice.

## Cycle 92 follow-up ("Cannot perform I/O on behalf of a different request")

Cycle 91 unblocked RPC and immediately exposed the next layer:
the adapter/fused store were WeakMap-cached by binding, so a DO
stub born in one request handler was reused in later requests —
which the runtime forbids for I/O objects. Fixed by building the
adapter fresh per `withStore` call and making fusion idempotent
per request (`__sylvieDoStore` guard). Node fakes never reproduce
request-scoped I/O rules; only production did, twice in a row,
each time named precisely by the Cycle 90 error recorder.

Lesson #12: in Workers, request-scoped objects (stubs, streams,
request bodies) must never be cached across handlers. Fresh per
request is cheap; stale across requests is a runtime error —
and, if caught-and-swallowed, a silent store freeze.

## Cycle 93 follow-up ("Must call super constructor in derived class")

Layer four of the DO path, again named verbatim by
`storeAdapterError`: derived-class constructors must call
`super()` before accessing `this`. The full chain of
production-only requirements for the DO store path:
(1) KV daily write quota → DO-preferred store (89);
(2) RPC needs `extends DurableObject` (91);
(3) stubs cannot cross request handlers — fresh per request (92);
(4) derived constructors need `super(ctx, env)` first (93).
Node fakes reproduce none of these; production named each in
one deploy because the adapter finally recorded its errors.

Lesson #13: when a dormant fallback becomes primary, expect a
chain of latent runtime-shape bugs; instrument the adapter to
record errors and fix layer by layer — each deploy buys the
next exact error message.

## Cycle 94 follow-up (globalThis.DurableObject is not the base)

Production proves again (1.85.0 body): the extends expression
degraded to a plain class because module Workers don't put the
DurableObject base on globalThis. The canonical source is
`import { DurableObject } from "cloudflare:workers"`; a dynamic
import with catch-fallback keeps Node smoke harnesses working
while production resolves the real base. Bundle inspection
confirmed wrangler preserves the runtime dynamic import (the
relay DO's `cloudflare:sockets` already depends on the same
mechanism and its handshakes succeeded in production).

Lesson #14: verify runtime-shape assumptions in the actual
bundled artifact and the actual runtime's globals — `globalThis.X`
presence differs between Node, service-worker format, and
module Workers, and a fallback that silently degrades in prod
is worse than a loud failure.

## Cycle 95 follow-up (relay CONNECTED — send_code wedged behind stale stage)

Owner live-fire after the green deploy: `/ubstatus` =
transport=relay ✅, stage=connected ✅ — the Cloudflare relay
carries real MTProto (auth-key DH + is_user_authorized over WS
worked). But `/ublogin` → `timeout after 60s (stage=connected)`:
`_run` parked forever after first connect, so an idle-dead pipe
(DO/DC eviction) kept reporting "connected", fooled
`_wait_connected`, and wedged the invoke with no diagnostics.

Fixes: post-connect monitor (5s `is_connected` + 45s invoke
keepalive, fresh client on death, honest stages), login invoke
retry-once-after-forced-reconnect (monitor yields via
`_login_reconnecting`), relay frame counters + Telethon log
tail in heartbeat/status, diagnostics-bearing timeout errors.

Lesson #15: "connected" must be a monitored invariant, not a
one-time event — park-forever on first success is how stale
state lies to every downstream timeout. Watch the pipe, keep
it warm, and ship its vital signs in every heartbeat.

## Cycle 96 follow-up (code_sent ✅, sign_in wedged — two reconnect authorities)

Live-fire: send_code worked over the relay (code arrived), then
sign_in timed out; status showed frames flowing but stage stuck
reconnecting and Telethon logging "Not disconnecting (already
have no connection)". Two reconnect owners raced: Telethon's
sender auto-reconnect (default on) vs the manager watchdog +
forced reconnect — disconnect/connect interleavings wedged the
sender mid-reconnect.

Fix: `auto_reconnect=False` (manager is the only lifecycle
authority; dead invokes fail fast), connection class made
re-connect-safe (teardown remnants, bounded sends, our-side-first
disconnect), forced reconnect verifies with a real invoke.

Lesson #16: exactly one owner per lifecycle. Two reconnect
authorities don't add robustness — they add races. And library
connections reused across reconnects must tear down their own
remnants, or yesterday's pump feeds tomorrow's reader.

## Cycle 97 follow-up (relay abandoned after 2 failures → direct death)

Post-96 live-fire: /ublogin failed fast with bare
IncompleteReadError; /ubstatus showed transport=direct,
relayFailures=2, stage connecting. Telethon source + sender-level
mock findings: (1) _relay_failures never reset, so after 2
cumulative transient failures the relay was abandoned for the
process lifetime and the manager fell back to direct — unreachable
from the VPS. (2) connection_retries=5 → retry_range yields 6
attempts inside one client.connect() (~10s handshake budget each),
blowing the manager's 30s wait_for, which cancelled Telethon
mid-loop and counted a manufactured failure. (3) With
auto_reconnect=False, pipe death delivers IncompleteReadError to
pending invokes via _disconnect(error) — and IncompleteReadError
is an EOFError, not an OSError, so _invoke_retry never retried.
Also verified: auto_reconnect does NOT gate the initial-connect
loop (identical 6 attempts), and the relay DO uses classic
accept() (no hibernation) but swallowed socket write errors.

Fixes: relay-when-configured (never abandon; counter diagnostic,
reset on success), connection_retries=0 (manager-owned cadence),
EOFError in the retry catch, DO write-error → WS close, logged
handshake failures.

Lesson #17: a fallback to a transport that cannot work is not a
fallback — it's a coffin. Retry budgets must compose: library
attempts × per-attempt timeout must fit inside the supervisor's
bound, or the supervisor manufactures failures. And test at the
real seam (sender-level with the real library), not only at the
socket below it.

## Cycle 98 follow-up (code_sent ✅, sign_in bare TimeoutError on a slow pipe)

Post-97 live-fire: /ublogin → code_sent; /ubcode → bare
"TimeoutError: " while /ubstatus showed transport=relay, stage
connected, frames flowing, and the engine log showed "Received
response without parent request" (a late response orphaned by an
abandoned invoke). Built a sender-level fake-Telegram mock (real
TelegramClient via prod login_step against an MTProtoState-mirror
server over the relay connection class) and reproduced TWO modes:
S2a — 9s-per-response pipe: sign_in (get_me + SignIn = 2 RTTs)
exceeded the 15s invoke timeout, forced-reconnect proof (8s)
timed out on GetState, bare TimeoutError escaped. S5 — pipe drop
→ monitor rebuilds client (Telethon phone_code_hash is
per-client-instance) → sign_in ValueError. Also discovered:
Telethon check_prime_and_good fast-paths the standard prime only
for g in (3,4,5,7); Telegram's real g=2 falls into Pollard-rho
factorization of a prime with no iteration cap — sign_in(
password=) hangs forever inside compute_check and wedges the
manager loop thread.

Fixes: manager-held phone_code_hash passed explicitly;
already-authorized probe (get_me, cache-bypassing) before any
sign_in resubmit; asymmetric composed budgets fitting the 55s
worker wait (probe first on the live pipe —
reconnecting destroys the in-flight response); phase-tagged timeouts (+framesIn= diagnostics);
_call preserves tagged messages; sha256-pinned g=2 short-circuit.

Lesson #18: timeouts are a budget-composition problem across
layers (worker wait, _call deadline, invoke timeout, reconnect
bounds, proof bounds) — and library-internal hangs (a factorization
with no cap) are indistinguishable from network hangs until you
profile the actual seam. Test the login flow end-to-end against a
scripted peer at the protocol level, including slow and dying
transports — socket-level mocks keep missing exactly this.

## Cycle 99 follow-up (session authorized ✅; /ublogin raced a dying sender)

Live-fire: /ubstatus showed loggedIn ✅ (id 9230279480) — earlier
sign_in attempts had landed server-side. But /ublogin failed with
bare "ConnectionError: Cannot send requests while disconnected":
stage said connected (monitor lag), send_code hit a sender whose
_user_connected was False (recv-error _disconnect under
auto_reconnect=False), and the forced reconnect's wait_for budget
had cancelled Telethon disconnect() mid-teardown, corrupting
sender state so even the retry failed the same way.
Fixes: probe-before-send_code short-circuit (authorized sessions
skip code sends entirely); _force_reconnect skips disconnect when
the client is already down (_client_alive gate — disconnect is a
no-op then, and bound-cancelling it corrupts state); attempt-2
transport errors phase-tagged; disconnect bound 2s→4s. Mock S6
covers the authorized-session /ublogin path (logged_in, zero
codes sent).

Lesson #19: cancelling a teardown is not free — bounded
disconnects must only run when there is something to tear down.
And every entry-point operation should be idempotent against the
already-done state: /ublogin on an authorized session is a
success, not an error path.

## Cycle 100 follow-up (frames flowed, sign_in still timed out)

Live-fire: /ubcode → "TimeoutError: sign_in timed out after 18s
(attempts=2, stage=connected framesIn=24 framesOut=53 ...)"; the
last engine log was "Received response without parent request".
Reading Telethon 1.46 source: client.sign_in(phone, code) =
await get_me() → await self(SignInRequest) → await _on_login(user),
and _on_login awaits updates.GetStateRequest AND
updates.GetDifferenceRequest. Four sequential invokes inside ONE
await — our wait_for(10s/18s) bounded the bundle, not the
operation that matters. On a slow pipe the tail (GetState/
GetDifference) alone could eat the budget after authorization
had already succeeded; probe recovery then raced a dying pipe
and lost. Mock S7 (GetState/GetDifference delayed 30s) reproduced
the signature exactly: pre-fix elapsed=10.0s (full first-attempt
budget) before probe luck.

Fix: raw single-invoke login. _sign_in_code_raw issues one
auth.SignInRequest; _check_password_raw one
auth.CheckPasswordRequest; GetPassword gets its own retry and
compute_check stays local (Cycle 98 patch). Authorization is
marked synchronously on the raw response (entity cache +
_authorized, the two sync lines of _on_login); the updates tail
runs detached in _finish_login_bg with a hard 45s bound —
failure there is harmless because connect-time init and the
update loop recover the message box. Code step also pre-probes
authorization so a landed-but-lost sign-in is never resubmitted.

Lesson #20: never bound a library convenience method — bound the
raw operations you actually need, one budget each. Convenience
wrappers hide multi-invoke tails (pre-calls AND post-login
awaits) that turn successful operations into apparent timeouts,
with the response arriving orphaned right behind them.

## Cycle 101 follow-up (owner-supplied improvement zip, reviewed + applied)

The owner delivered a full-tree improvement pass as
sylvie-userbot-final.zip (Worker 1.93.0 / agent 1.36.0, based on
Cycle 100 HEAD). Every differing hunk was reviewed before
applying; nothing was overwritten blindly.

Headline: LOGIN OWNS ITS CLIENT. The monitor now yields while a
login step runs (_login_busy), and a forced reconnect that does
not bring the SAME client back replaces it with a fresh one
(_new_client + _connect_and_check) instead of declaring a dead
sender "connected" — the exact signature behind the Cycle 99
live-fire error. Liveness proof/keepalive use a real
help.getNearestDc round trip because is_user_authorized() is
cached after its first answer and proves nothing. send_code's
first budget is 20s: a first-touch +98 number usually triggers a
DC migration (new socket + key exchange over the relay), and
cancelling that mid-migration leaves the sender down.

Also in this pass: group speakers are never treated as the
owner (real speakerId + sensitive-request gate + threaded
refusal — previously EVERY group speaker inherited owner
privileges); channels silent for non-owners; forwarded messages
never run as commands; Saved Messages slash commands dispatch
through the normal webhook handler (same owner gates); the
group-id→"positive twin" user-id guess is deleted (a group id
could resolve to a stranger's private chat); no double-send
after transport errors (send lock held until the echo id is
recorded); media only from Saved Messages, only once the
account id is known, downloaded in memory via file=bytes (the
old code saved a path string and "delivered" it nowhere);
.session really chmod 0600 (dir 0700); failed logout reported;
dead userbot thread restarts; abandoned jobs cancelled on
timeout; a failed poll requeues drained events exactly once;
/ubcode accepts separated digits in any script (1-2-3-4-5,
Persian digits normalized); failed login steps journal the
recent Telethon log tail.

Lesson #21: a stage that says "connected" is a claim, not a
fact — prove every reconnect with a real round trip, and when
the proof fails on the same object, replace the object. And:
identity must come from the event, never from a default — the
owner-as-default speaker id silently granted every group member
owner-level trust.

## Cycle 103 follow-up (logged in ✅ but no replies — string vs int chatId)

Live-fire: /ublogin → /ubcode (dashed) → logged_in; /ubstatus
healthy. Then: "جواب نمیده" (no replies). Inbound delivery was
proven fine in the sender mock (S10/S11: account updates reach
the queue even with a stuck _on_login tail). The reply path was
the broken link — Worker enqueueAgentJob payloads carry
chatId: String(chatId), but the agent caches entities and sent
ids under INT keys from get_peer_id. _resolve("9230279480")
missed the int-keyed cache, Telethon treated the numeric string
as a username, resolution failed, and every reply job died
"peer not resolvable" (bug-report DMs to Saved Messages were
the only visible symptom). _remember_sent had the mirror bug:
echo suppression keyed by string vs int never matched.

Fix: _peer_key() normalizes digit-string ids to int at the
manager boundary in _resolve and _remember_sent. Mock S12
(string-id send_message + outgoing echo) failed pre-fix on both
counts and passes post-fix.

Lesson #22: JSON round-trips do not preserve int/str identity —
normalize ids at every trust boundary, on BOTH the lookup and
the store side, or caches silently miss by type. Fake-client
tests that accept any candidate type will hide exactly this.
