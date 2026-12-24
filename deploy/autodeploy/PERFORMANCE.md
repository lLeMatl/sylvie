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
