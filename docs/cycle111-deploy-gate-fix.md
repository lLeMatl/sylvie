# Cycle 111 — strict deploy gate refused every deploy-bot run

## Symptom

After PR #302 (strict-privacy quarantine) merged, deploy-bot failed on every run with the annotation: `strict mode requires SYLVIE_E2E_KEY; refusing deployment`. Production Worker stayed on the previous release (Cycle 110's 1.102.0 never deployed).

## Root cause

The gate in `deploy.yml` required `SYLVIE_E2E_KEY` (and `SYLVIE_DATA_KEY`) to be present as GitHub secrets or MASTER_ENV markers. But `SYLVIE_E2E_KEY` is *generated* by `deploy-agent.yml` on each dispatch and provisioned directly onto the Worker (`wrangler secret put SYLVIE_E2E_KEY`), where it persists across deploys. It normally does not exist as a GitHub secret at all — so the gate could never pass in the real deployment topology. The gate checked the wrong source of truth.

## Fix

The strict gate now accepts a key from any of: step env (GitHub secret), MASTER_ENV marker file, or an already-provisioned Worker secret (`wrangler secret list`). It still refuses deployment when the key exists nowhere — the fail-closed intent is preserved; only the lookup locations were corrected.

## Lesson

- A guard that checks a copy of a value instead of the value's actual home will eventually refuse correct operations forever. Provisioning topology (who writes the secret, where it persists) is part of the guard's contract.
- Workflow-only changes still deserve a test marker (pipeline Test 111) — deploy.yml is executed rarely and its failures are silent until someone notices production is stale.
