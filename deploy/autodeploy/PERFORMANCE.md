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
