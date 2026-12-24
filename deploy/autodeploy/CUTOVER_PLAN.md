# Gateway relay cutover status

The existing VPS user gateway was switched to the Telegram relay in
[run 51670533804](https://github.com/lLeMatl/sylvie/actions/runs/51670533804).
The job stopped the original service, installed four relay source files and a
private relay dotenv configuration, then started the same service. Its journal
reported `Connected to Telegram (polling mode)` and the operation committed.
A subsequent [diagnostic](https://github.com/lLeMatl/sylvie/actions/runs/51670700262)
reported the gateway active and no polling conflict in its bounded journal.
A read-only [post-cutover relay check](https://github.com/lLeMatl/sylvie/actions/runs/51670992995)
reported no webhook, no pending updates and successful VPS relay `getMe`.
This is not yet proof that a user message received a successful agent reply.

The live checkout remains at its original commit and contains the original
unrelated local modification plus the four relay overlay modifications. Do not
run the legacy `deploy.sh`, `git reset --hard`, or an updater that overwrites
local changes. The automatic VPS deployment job remains disabled. Future code
updates must explicitly preserve or incorporate the live edits and verify the
actual user-service layout.

## Recovery and data

* A fresh private, **unencrypted** full backup was created in
  [run 51670371141](https://github.com/lLeMatl/sylvie/actions/runs/51670371141)
  at `~/.local/share/hermes-relay-backups/pre-cutover-51670371141.zip`.
  It contains credentials. An earlier archive's SQLite passed `quick_check`;
  a full Hermes restore has not been tested.
* Private preimages and postimages for the five changed files are retained at
  `~/.local/share/hermes-relay-cutovers/51670533804/transaction`. These include
  the original token and the relay secret. Protect the directory and do not
  delete it while it is the recovery source. The successful transaction wrote
  a committed marker and requested cancellation of its user timer.
* The transaction never restores `state.db`. Restoring an old database after
  updates have been handled can lose messages or duplicate work. If rollback is
  needed, first stop the single gateway, preserve current data, and compare each
  file to the recorded pre/post image before changing it; never overwrite an
  unrelated later edit. Review state compatibility and start exactly one service.
* Synthetic systemd watchdog recovery was not reliable in earlier probes; the
  deployed controller uses non-blocking systemd requests and an independent
  watchdog, but a full production rollback was not exercised. This is not a
  guarantee of recovery after every failure or reboot.

## Remaining verification

Ask the user to send a new message and confirm the actual reply. If it fails,
inspect only recent sanitized gateway/model error categories; do not start a
second poller or drop pending updates. The old relay diagnostic's direct-token
comparison must be skipped when the home dotenv contains the relay placeholder.
