# Pending single-gateway relay cutover

This is a plan, not an executable deployment procedure. The live gateway has
not been cut over. Do not run the legacy `deploy.sh` on this VPS.

## Evidence and boundaries

* A candidate, not the live checkout, passed adapter `getMe` with a private
  tmpfs copy of the current config and a proposed relay environment, without
  starting polling. The probe deliberately omitted external secret providers
  and user plugins; it is not equivalent to production gateway startup.
* The active user's systemd manager supports a no-op transient service and a
  scheduled/cancelled timer. A subsequent synthetic-service watchdog probe
  restored a fake file before replacement in some runs, but recovery was not
  reliable: systemctl calls remained pending during the probe. For example,
  [run 51669515601](https://github.com/lLeMatl/sylvie/actions/runs/51669515601)
  failed with its synthetic service inactive while the watchdog was waiting to
  restart it. This does not establish a production rollback; do not cut over
  on the strength of this probe. The real gateway was subsequently checked
  [active](https://github.com/lLeMatl/sylvie/actions/runs/51669756693).
* `pre-cutover-51664994530.zip` is a private, **unencrypted** full local backup
  whose ZIP entries and required config/state entries were checked. Its archived
  state database was extracted to a disposable directory and passed SQLite
  `quick_check` ([run](https://github.com/lLeMatl/sylvie/actions/runs/51665573524)).
  A newer private unencrypted backup was created in
  [run 51666741986](https://github.com/lLeMatl/sylvie/actions/runs/51666741986),
  and its archived SQLite passed the same check in
  [run 51666874238](https://github.com/lLeMatl/sylvie/actions/runs/51666874238).
  A real Hermes restore has not been tested. Later changes are not in either backup.
* The main checkout on the VPS has a local tracked change. Its path and data
  are intentionally not disclosed here, and must be preserved. The production
  gateway is currently one user service; no second poller was started.

## Required before a real cutover

1. Inspect the current service, checkout, dotenv layers, webhook and relay
   readiness again immediately before transition; fail closed on drift. Verify
   candidate source bytes and dependencies against the successful preflight.
2. Test an actual restoration in a sandbox that cannot access production paths
   or services. `hermes import` can restore external provider paths and can
   revive a gateway, so merely changing `HERMES_HOME` is **not** enough to prove
   isolation. Take and verify a fresh backup immediately before transition.
3. Implement and test a durable, exclusive transaction with ownership and
   symlink checks. `transaction_files.py` and `transaction_control.py` are
   unit-tested prototypes only: the latter uses fake service/watchdog adapters,
   with no real systemd integration or active deployment entrypoint. Its
   eventual independent watchdog must recover from SSH/runner loss;
   a passing no-op timer test alone does not prove this. Keep private backups
   of every file to be changed and never overwrite unrelated local changes.
4. Stop the existing gateway and prove its poller has exited before starting
   the replacement. Do not start an independent manual poller or drain/drop
   pending updates. On failure, restore only files still matching the
   transaction's expected bytes; refuse conflicting manual edits.
5. If replacement code may have handled any message or written state, do not
   silently restore an older database snapshot: doing so could lose new data or
   duplicate work. File rollback and state recovery must be separately judged.
6. Confirm the actual gateway reaches Telegram polling through the relay, then
   obtain a fresh user message and confirm its real response. `getMe`, a sent
   test message, active systemd and an intact ZIP are not proof of this.
   Investigate model/provider response failures only after an actual turn exists.

Credentials used by the gateway and relay remain sensitive. Keep them out of
logs, CI annotations, command arguments and publicly readable backup files.
