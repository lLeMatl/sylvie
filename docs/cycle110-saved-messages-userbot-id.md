# Cycle 110 — Saved Messages answered at the userbot account id

## Owner clarification (live-fire)

«مال یوزربات: 9230279480 — مال مالک: 8987218679» — the userbot account id and `SYLVIE_OWNER_CHAT_ID` are **different accounts**. The owner set the `SYLVIE_USERBOT_ID` GitHub secret (9230279480) and asked: reply in Saved Messages to this id; merge.

## Root cause

`handleUserbotEvent80`'s private gate accepted only `chatId === SYLVIE_OWNER_CHAT_ID` (8987218679). Every Saved Messages event from the userbot account carries `chatId === 9230279480`, so the gate dropped them all at the `owner-mismatch` stage — silently, with the event counter on the agent happily incrementing (Cycle 108 saw seen=1/queued=1). The relay/VPS/filtering theory was never involved: the message arrived, queued, drained — and was refused at the Worker gate because the two ids differ.

## Fix

- **Gate**: private self-chat also accepted when `chatId === fromId === <userbot account id>`, id from (a) the agent-asserted `meId` event field, or (b) env `SYLVIE_USERBOT_ID` / `SYLVIE_USERBOT_ME_ID` / `USERBOT_ID`. Still strictly owner-only: an incoming private chat from anyone else has `chatId === fromId === that person`, which can never equal our own account id.
- **Agent**: `serialize_event` now includes `meId` (account id from manager state) so the Worker never has to guess which account dispatched the event.
- **Deploy**: `deploy.yml` passes the four userbot-id secrets to the Worker (step env, MASTER_ENV allow-list, injection loop) — whichever name the owner used, it arrives.
- **`/ubstatus`**: the owner-match line now also matches via the userbot-id secret; bug-report target falls back to the same env chain before the hardcoded default.

Versions: Worker 1.102.0, agent 1.43.0. Coverage: agent unit check (serialized `meId`), pipeline Test 110 (gate code, secret wiring in deploy.yml), handler-smoke (self-chat event with `meId` ≠ owner is answered at the account id; the older negative fixture — private chat from a stranger with no meId — still never triggers a reply).

## Lesson

- Two "owner" identities existed (bot-chat account vs userbot account) and the gate conflated them. Identity checks must name *which* account they mean; when in doubt, accept the account's own self-chat by its own id — that relation needs no secret at all.
- The Cycle 109 gate-stage trace (`owner-mismatch`) plus the owner's two-number clarification closed this in one round: instrumentation first, then the one-line fix.
