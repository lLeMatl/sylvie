# Gateway response performance (2026-12-24)

The user confirmed an actual Telegram reply after the relay cutover. A
privacy-preserving [VPS diagnostic](https://github.com/lLeMatl/sylvie/actions/runs/51674574551)
reported low host load, adequate available memory and a relay `/health` response
in about 268 ms. The most recent 12 persisted Telegram user-to-final-assistant
intervals averaged about 31 seconds, with a maximum of 93 seconds. These are
approximate persistence timestamps, not exact end-to-end network timings.

The agent log contained 23 recent model API calls averaging 10 seconds each,
maximum 21 seconds, with about 17,042 input tokens per call on average. These
are calls in the shared agent log, not necessarily all from Telegram. The latest
Telegram session had 14 user messages and seven tool-result messages; its
stored conversation text was much smaller than the model's average token
input. This does not establish which system prompts, tools, or other inputs are
responsible for the difference. Do not remove tools, context, or memories on
that basis alone.

The configured custom provider uses model alias `puta` with medium reasoning.
A [synthetic request](https://github.com/lLeMatl/sylvie/actions/runs/51673207283)
showed its streaming endpoint accepts the protocol. Streaming was enabled in
`~/.hermes/config.yaml` in [run 51673517179](https://github.com/lLeMatl/sylvie/actions/runs/51673517179),
and the same single gateway reconnected to Telegram. This is a **global gateway
streaming switch**; existing platform overrides still apply. Its private config
preimage is retained at `~/.local/share/hermes-streaming-changes/51673517179/transaction`.

A later [longer synthetic response](https://github.com/lLeMatl/sylvie/actions/runs/51674255654)
arrived in a **single content chunk**, with the first and final text both at
about 8.7 seconds. Thus enabling streaming does not establish an earlier first
visible response with this provider; actual behavior must be verified with the
user. This switch does not improve model reasoning quality or reduce provider
computation time.

The provider's model catalog also contained `gemini-3-flash-preview`. On one
small Persian JSON instruction, the current alias passed the narrow format and
answer check in about 25 seconds, while that alternative returned in about 11
seconds but failed the same check ([run](https://github.com/lLeMatl/sylvie/actions/runs/51674041101)).
This tiny synthetic comparison cannot establish either model's general quality
or cost. No model or reasoning level was changed. Obtain a representative weak
answer and the desired behavior before deciding how to improve quality; assess
any model change for provider routing, cost and user data handling.

## Follow-up diagnosis

In [run 51675591303](https://github.com/lLeMatl/sylvie/actions/runs/51675591303),
13 estimated Telegram user-to-final-message intervals averaged 56 seconds. Five
turns without recorded tools averaged 17 seconds; eight with recorded tools
averaged 80 seconds. The samples are small, not controlled, and affected by one
long outlier. Matching timestamps to the shared agent log, the slowest recorded
turn lasted approximately 357 seconds and two log entries within that interval
accounted for approximately 326 seconds. The shared agent log may include
other sessions; matching timestamps is suggestive, not a trace proving request
identity. One logged model call took 324 seconds. The relay health request took
275 ms and host load was low. This points to a major upstream model/API delay,
but does not isolate the provider's internal cause or prove that tools cause it.

Additional six-call synthetic comparisons used paired requests against the
current alias and alternatives on three narrow tasks (strict Persian JSON, a
small arithmetic answer and a mock weather-tool call). The current alias passed
all three each time. `gemini-3-flash-preview` failed JSON and arithmetic;
`gemini-3.1-flash-lite-preview` failed JSON and was slower on two tasks;
`gemini-3.1-pro-preview` returned no content on the first two and HTTP 503 on
the tool task ([run 51675771874](https://github.com/lLeMatl/sylvie/actions/runs/51675771874),
[run 51676072720](https://github.com/lLeMatl/sylvie/actions/runs/51676072720),
[run 51676268171](https://github.com/lLeMatl/sylvie/actions/runs/51676268171)).
These are small, potentially billable synthetic requests and do not establish
quality or costs generally. None of the alternatives was installed as a replacement.
The large outlier has not been fixed; replacing a slow successful request with a
timeout/error or an unvalidated model would not demonstrate faster answers.

On a subsequent repeat using a larger 1,024-token completion allowance, the
lightweight model still failed the strict JSON task but passed the arithmetic
and mock tool tasks ([run 51684080729](https://github.com/lLeMatl/sylvie/actions/runs/51684080729)).
The pro model returned empty content with `finish_reason=stop` on the first two
tasks and HTTP 503 on the mock tool task ([run 51684239705](https://github.com/lLeMatl/sylvie/actions/runs/51684239705)).
This rules out the smaller output allowance as the sole cause of these particular
failures, not as a general assessment of either model. The user has not provided
a representative quality failure, and a reliable faster production replacement
has not been demonstrated. Do not claim the performance or quality issues fixed.

## Model fallback added

[Run 51692951266](https://github.com/lLeMatl/sylvie/actions/runs/51692951266)
added `infercom/gpt-oss-120b` via the authenticated Cloudflare model relay as a
fallback in the private gateway config. The existing Ahura/`puta` primary and
streaming settings were left unchanged; no gateway restart was needed. The
relay client credential is present in that private config, and the private
pre/post images at `~/.local/share/hermes-model-fallback/51692951266/transaction`
contain credentials. Keep them private.

The selected gateway-mapped Python environment and Hermes' fallback route
resolver passed synthetic JSON and tool-call requests to the installed entry
([run 51693347494](https://github.com/lLeMatl/sylvie/actions/runs/51693347494)).
[Run 51693503716](https://github.com/lLeMatl/sylvie/actions/runs/51693503716)
confirmed the service active and the fallback configured. A real production
failure and automatic failover were not induced. This improves the available
recovery path but does not establish a latency or answer-quality improvement:
the primary is unchanged, timeout/retry policy is unchanged, and the prior long
outlier remains unresolved. Other configured providers have mixed synthetic
results and are not automatic fallbacks.

## Compressed route preparation

The VPS disconnected on unauthenticated 50 KB uploads to the model Worker while
a GitHub runner reached the same endpoint. Smaller TCP MSS and chunked request
writes did not fix the measured path. An additive Worker gzip protocol was
merged in PR #34 and deployed with existing bindings preserved. Synthetic
compressed short, long and tool requests from the VPS passed in
[run 51751628834](https://github.com/lLeMatl/sylvie/actions/runs/51751628834).
A loopback bridge was started as `hermes-model-compression.service` without
stopping the gateway in [run 51753304811](https://github.com/lLeMatl/sylvie/actions/runs/51753304811).
Its compressed wire limit is 24 KB; it does not truncate and cannot guarantee
large incompressible requests will fit. Infercom intermittently returned HTTP
429 in that run, so it was not selected as the primary.

The Kitani `kitani/qwen-27b` route passed short and long Persian JSON, a tool
call, and a tool-result follow-up via the bridge using the gateway-mapped SDK
([run 51753608892](https://github.com/lLeMatl/sylvie/actions/runs/51753608892)).
The prospective primary and Ahura fallback each passed a synthetic request via
Hermes' route resolver in [run 51754061367](https://github.com/lLeMatl/sylvie/actions/runs/51754061367),
without changing the gateway configuration. These small tests do not establish
general answer quality, actual end-to-end Telegram latency, or automatic
failover. `configure_fast_route.py` requires the expected old route and stores
private pre/post images before installing the new route; it does not restart the
gateway or touch history. Its recovery cannot eliminate races with unrelated
config writers. Keep the private transaction images confidential.

The reversible route was subsequently installed without a gateway restart in
[run 51754321564](https://github.com/lLeMatl/sylvie/actions/runs/51754321564).
The gateway and bridge were active, and the old Ahura route was configured as a
fallback using its existing environment reference. The installed primary config
resolved to the intended loopback endpoint, model and credential in an isolated
run of the gateway-mapped runtime ([run 51754782902](https://github.com/lLeMatl/sylvie/actions/runs/51754782902)).
The private pre/post images are in
`~/.config/hermes-model-relay/switches/51754321564/transaction`. They contain
credentials and must not be published. Real Telegram behavior, session-specific
model overrides and automatic failover remain unverified until exercised; the
24 KB compressed limit can route longer/incompressible requests to fallback
and may cause retries. A model switch alone does not establish answer quality.

## Diagnosis of a real long turn

[Run 51755647524](https://github.com/lLeMatl/sylvie/actions/runs/51755647524)
identified Ahura as the model recorded for the most recent Telegram turn, with
no stored per-session model override. In
[run 51755772356](https://github.com/lLeMatl/sylvie/actions/runs/51755772356),
journal entries in that turn's time window contained the bridge's compressed
request limit error and a Kitani-to-Ahura fallback. The journal is shared, so
the timing is strong evidence but not an end-to-end request trace. This explains
why the configured faster route did not serve that long turn; neither the cause
of all slow answers nor answer quality is established.

The additive Worker with ephemeral chunk assembly was deployed in
[run 51756387755](https://github.com/lLeMatl/sylvie/actions/runs/51756387755),
preserving the existing bindings. The new bridge was started alongside the old
bridge in [run 51756650727](https://github.com/lLeMatl/sylvie/actions/runs/51756650727).
An installed-bridge synthetic request with compressed data over 24 KB returned
the expected streamed JSON in 5.5 seconds in
[run 51756793107](https://github.com/lLeMatl/sylvie/actions/runs/51756793107).
The config was switched to the parallel bridge without restarting the gateway
in [run 51756961734](https://github.com/lLeMatl/sylvie/actions/runs/51756961734);
the old bridge remains active for in-flight requests and rollback. Private
pre/post images containing credentials are at
`~/.config/hermes-model-relay/switches/51756961734/transaction`.

The upload object holds parts in bounded ephemeral memory, does not persist
conversation text, and rejects uploads after 120 seconds; cleanup is best-effort
if the runtime remains alive. A lost or expired part fails the request rather
than silently dropping context; requests over 2 MB raw or 1,024,000 bytes
compressed still fail. Provider outages, per-session overrides, actual
Telegram latency and answer quality are not established by these synthetic
checks. An actual Telegram turn after the switch is still needed.
The installed primary configuration also resolved to the new bridge in the
running gateway's mapped SDK environment
([run 51757100990](https://github.com/lLeMatl/sylvie/actions/runs/51757100990));
this is not proof of the model used for any individual live Telegram message.

## Follow-up: real-turn timeout and screenshot handling

A real post-switch Telegram turn recorded both Kitani and Ahura usage; the user
also reported a Kitani HTTP 429 and a multi-minute wait. These are not proof
that all latency has been fixed. A gateway-mapped runtime inspection found the
loopback relay was treated as a local model and inherited a 900-second stream
idle threshold ([run 51760363435](https://github.com/lLeMatl/sylvie/actions/runs/51760363435)).
A model-specific 60-second **idle-between-chunks** threshold was installed
without restarting the gateway in
[run 51761006184](https://github.com/lLeMatl/sylvie/actions/runs/51761006184).
It resolved to 60 seconds in the mapped runtime in
[run 51761123160](https://github.com/lLeMatl/sylvie/actions/runs/51761123160);
the fallback model has no new model-specific timeout. This can abort a slow but
healthy stream and incur retries or partial-delivery handling. It is not a
60-second end-to-end guarantee and does not remove provider rate limits. The
private config pre/post images, which contain credentials, are at
`~/.config/hermes-model-relay/switches/51761006184/transaction`.

The screenshot request invoked `capture_screenshot` without printing its return
value and did not record an image path or a media directive. An isolated test
confirmed the installed Chromium and browser tool can create a PNG, but a bare
helper call did not reliably surface the path to the tool's stdout scanner.
The helper was updated to print its saved path as documented, and an isolated
bare-call screenshot test passed against the installed file without opening any
user tabs or restarting the gateway
([run 51762225899](https://github.com/lLeMatl/sylvie/actions/runs/51762225899)).
The previous code is retained at
`~/.config/hermes-model-relay/switches/51762225899/transaction`. This verifies
creation and path detection in a synthetic browser, **not** sending an actual
screenshot in Telegram or the model's ability to choose a requested page.

## Follow-up: screenshot retest and latency remain unresolved

The user's subsequent real Telegram retest took approximately 470 seconds and
fell back from Kitani to Ahura. A read-only inspection of the turn found that
the second `browser_exec` result reported success and included a screenshot
path. Without logging the path or image, a later check found that the file
existed and had a PNG/JPEG/WebP image header
([run 51764900047](https://github.com/lLeMatl/sylvie/actions/runs/51764900047)).
This does not verify the depicted page, full image integrity, or a Telegram
upload. No `MEDIA:` directive was found in the stored tool/assistant messages;
the available journal also contained no `sendPhoto` or `sendDocument` match
([run 51764406400](https://github.com/lLeMatl/sylvie/actions/runs/51764406400)).
Absence in these logs does not establish an upload failure: a delivery may not
have been attempted. Browser screenshots are not among the producer tools whose
outputs the gateway automatically appends to replies; automatically sending all
browser screenshots would risk exposing intermediate pages. The existing
Telegram prompt tells the model how to emit `MEDIA:` but did not prevent this
omission. The delivery problem remains unresolved.

The gateway environment did not set `HERMES_STREAM_RETRIES`, whose default is
two retries per stream request; the 60-second idle threshold is not a total turn
deadline. The shared journal includes other sessions, so its stale-stream count
cannot be assigned to this turn, and the precise delay breakdown is unproven.
A synthetic four-case comparison through the installed chunk bridge saw Kitani
pass and Infercom return HTTP 429 on all four cases
([run 51764632543](https://github.com/lLeMatl/sylvie/actions/runs/51764632543)).
This is a small snapshot, not a general model ranking or production latency
fix. Neither routing nor retry configuration was changed during this follow-up.

### Further timing and media diagnostics

Read-only categorization of the same 470-second turn located the first
assistant tool call at +432 seconds, its first browser result at +439, the
screenshot browser result at +444, a vision tool call at +462 and the final
reply at +470. The vision call referenced the screenshot path and returned
`success: false` with an explicit HTTP 422 and the generic text `Provider
request failed` ([run 51765760569](https://github.com/lLeMatl/sylvie/actions/runs/51765760569)).
The config file did not explicitly set an auxiliary vision provider or model;
this does not identify the effective runtime route. The generic error does not
explain why the request was rejected, and is not evidence of a Telegram upload
failure.

In the same time window the shared gateway journal contains six Kitani stale
stream kills at offsets +78, +144, +210, +277, +342 and +409 seconds, each with
a 60-second threshold, in two sets of three retry records; fallback was logged
at +411 seconds. The records do not include the session identifier, so their
alignment with this turn is strong circumstantial evidence, not a uniquely
attributed trace. The code has both stream-level retries and an outer API retry
loop; changing one limit alone is not a verified total deadline.

A local, no-network regression test exercises the real media collector and
extractor. It confirms that a `browser_exec` screenshot path is not
implicitly attached, while an explicit `MEDIA:` directive is extracted and a
separate image-generation producer is auto-attached. It does not test actual
Telegram upload. Automatically appending every browser screenshot would risk
sending private intermediate page contents; no such behavior was enabled.

## Capability selection and Cloudflare vision probe

An isolated preflight passed without changing the configuration in
[run 51769132021](https://github.com/lLeMatl/sylvie/actions/runs/51769132021).
The reviewed Telegram toolset selection and manual-approval policy were then
installed transactionally without a gateway restart in
[run 51769230414](https://github.com/lLeMatl/sylvie/actions/runs/51769230414).
The private preimage is under
`~/.config/hermes-model-relay/switches/51769230414/transaction` and contains
credentials. A separate mapped-runtime resolver check passed in
[run 51769320515](https://github.com/lLeMatl/sylvie/actions/runs/51769320515).
These checks do **not** establish that the running gateway reloaded the config,
or that external credentials and services work. The renderer declines to
replace existing tool restrictions or approval configuration. At that time its sensitive
operations were set to ask, and unattended, cron and single-query approval modes
to deny (see the later autonomous-policy change); the approval implementation can cache an identical invocation within
a session. Existing skill compatibility checks are not bypassed: 38 of 43
bundled skills were visible and enabled in the inspected environment.

The user confirmed the Cloudflare Workers account is on Free; a separate API
subscription check was inconclusive. A synthetic red image, not a user image,
was submitted to Cloudflare Workers AI in
[run 51769586694](https://github.com/lLeMatl/sylvie/actions/runs/51769586694)
and returned HTTP 403, code 5016. Cloudflare's
[error reference](https://developers.cloudflare.com/workers-ai/platform/errors/)
identifies this as the Llama 3.2 model agreement not being accepted. The test
therefore did not establish inference, image-schema compatibility, or a fix for
the existing vision provider's unrelated HTTP 422. No terms were accepted, no
Worker AI binding was added, and no user image was transmitted to this model.
The [Workers AI pricing documentation](https://developers.cloudflare.com/workers-ai/platform/pricing/)
lists a daily free allowance; paid-plan overage and model-specific restrictions
must be checked independently before any future deployment. Cloudflare's
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
and [Browser Rendering limits](https://developers.cloudflare.com/browser-run/limits/)
also constrain offloading. Preserve existing Worker bindings and test actual
privacy, access, quota, image input and end-to-end delivery before routing real
screenshots through a cloud vision service.

## Candidate: explicitly requested browser screenshot delivery

The repository includes a candidate opt-in `browser_exec` argument,
`deliver_screenshot`. It defaults to false and is intended only for a screenshot
the user explicitly asks to receive. The gateway collector associates the flag
with the matching tool-call ID and extracts only a successful structured image
path; it rejects malformed flags, failed calls, unstructured page text, duplicate
call IDs and unsafe path delimiters. It does not auto-attach ordinary browser
captures. A compressed message list without a trustworthy history boundary is
not rescanned for browser captures. Existing history-path deduplication can
still suppress a reused path, and the model must elect to set the flag; this is
not a guarantee of delivery. A model-generated flag, like an explicit `MEDIA:`
directive, is not proof of the user's intent: existing approval and media-path
security checks remain necessary.

Local regression tests exercise the collector, the turn runner and the media
extractor, including a native-vision result. They do not exercise an actual
Telegram upload, the deployed gateway, or a real model's choice of the flag.
At the time of this candidate test the user-service checkout had not been modified or restarted;
see the later activation and verification below. An end-to-end user test is still required. This candidate does
not change model retry/timeout settings or provision Cloudflare vision.
The 14 screenshot-helper integration tests also passed locally with the pinned
`browser-harness==0.1.16` installed under Python 3.11 using an explicit
`--ignore-requires-python` override. This unsupported test environment does not
replace verification against the gateway's supported runtime.

## One-time delivery of the reported screenshot

The user explicitly approved one send to the same private Telegram chat. A
read-only check matched the reported PNG path, capture time, latest browser
result and private chat routing without logging image or conversation content
([run 51772084342](https://github.com/lLeMatl/sylvie/actions/runs/51772084342)).
The first attempt stopped before `sendPhoto`: the default Python HTTP client
received HTTP 403 on the preceding `getChat` check. A read-only fence check
confirmed no image-send attempt had been recorded
([run 51773583735](https://github.com/lLeMatl/sylvie/actions/runs/51773583735)).
A preflight with the Telegram client's user-agent succeeded, and one guarded
`sendPhoto` request returned a Telegram message receipt in
[run 51774034698](https://github.com/lLeMatl/sylvie/actions/runs/51774034698).
A private digest-based fence was written before that send, so an ambiguous
failure cannot be retried automatically. Neither the screenshot contents nor
whether it depicts the intended page were examined. A receipt is not the
user's confirmation of seeing the correct image.

This one-time out-of-band send did **not** deploy the screenshot opt-in code to
the gateway, prove automatic delivery in a later turn, or fix vision analysis
or the model retry latency. The temporary send/inspection workflow and scripts
were removed after use; no gateway service was restarted by this action.
The user subsequently confirmed that the one-time image arrived and showed the
intended page. This is an end-to-end confirmation of that **manual** send,
not of automatic gateway delivery on a new screenshot request.


## Guarded screenshot activation and independent verification

The isolated candidate preflight passed on the VPS runtime in
[run 51776534272](https://github.com/lLeMatl/sylvie/actions/runs/51776534272).
Readiness passed in [run 51776915838](https://github.com/lLeMatl/sylvie/actions/runs/51776915838).
The guarded activation in [run 51777155282](https://github.com/lLeMatl/sylvie/actions/runs/51777155282)
reported a committed installation and reconnected Telegram polling. It installed
three pinned files using exact preimages, a bounded graceful restart, a watchdog
and private rollback material under
`~/.local/share/hermes-screenshot-delivery/51777155282/transaction`. That
material can contain secrets; a full production restore has not been tested,
and the watchdog is best effort.

A separate, non-sending isolated verification
([run 51777560208](https://github.com/lLeMatl/sylvie/actions/runs/51777560208))
checked installed file hashes, the commit marker, gateway/bridge service state,
the mapped capability/approval resolver, and synthetic browser capture plus
collector and runner behavior. Two earlier verification attempts failed at the
synthetic image step; the final probe removed the inherited Telegram approval
context **only from the isolated synthetic capture**, not from the production
gateway or the policy resolver. The verification neither tests an interactive
approval nor establishes the readiness of every external service.

No new real Telegram screenshot has been requested since activation. Therefore
automatic end-to-end delivery, model selection of `deliver_screenshot`, and
intent security remain unproven. The one-time manual upload above must not be
repeated as a substitute. The model-selected flag is not a hard authorization
boundary. Vision HTTP 422, provider 429s and the reported long latency also
remain unresolved; no paid Cloudflare service was enabled.

## Autonomous approval policy (operator-requested)

At the operator's request, an isolated gateway-runtime preflight
([run 51779327057](https://github.com/lLeMatl/sylvie/actions/runs/51779327057))
checked a policy with `approvals.mode: off` and no per-tool `ask` rules. The
transactional change was installed without a restart in
[run 51779403447](https://github.com/lLeMatl/sylvie/actions/runs/51779403447).
An independent mapped-runtime process checked the installed config and guard
verdicts without running a command or sending a message. The config loader is
mtime-aware; this is not proof that an existing pending approval card was
resolved, or that a new real Telegram turn succeeds. The private preimage is
`~/.config/hermes-model-relay/switches/51779403447/transaction` and can contain
credentials. The installer refuses unexpected prior policy, preserves other
config, checks preimages and attempts rollback on failure; it cannot prevent all
races with non-cooperating writers or recover all process crashes.

This setting is global to the Hermes config, **not** proof that a request came
from the operator. It affects every admitted user/platform using the config;
external content or prompt injection can influence the model. In this runtime,
`mode: off` bypasses the regular approval gate before the cron, single-query,
and unattended deny decisions in several paths, so leaving those deny values
in the config does not guarantee that unattended operations are blocked.
Hardline command blocks, unreadable-scan refusals, explicitly configured deny
rules, protected instruction files and other subsystem-specific safeguards may
still block or prompt. This does not guarantee every integration or OS action
will work without a prompt. Review gateway access and enabled integrations.
Neither screenshot delivery nor the earlier latency and vision errors were
retested by this change.
