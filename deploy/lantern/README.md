# Experimental Lantern headless proxy

**Research only: do not deploy or run on the VPS.** The wrapper is unproven;
compilation does not establish that it connects, keeps working, avoids route
changes, or protects the host. In particular, upstream `UserData()` currently
returns a non-nil zero value even when no account state exists, so its bootstrap
behavior requires further investigation before any run. Proxy authentication,
DNS behavior, logging, resource use, restarts, and integration with Hermes are
also unverified. No production configuration or service is changed here.

The compile-only workflow clones GPL-3.0 Radiance at
`de2b85ca383875771fb9ece0396f9af6ac6ecc66`, the version used by Lantern
v11.0.1. It includes `novpn`, which replaces the TUN inbound with a mixed
HTTP/SOCKS inbound, and compiles the small GPL wrapper into that source tree.
It neither runs the result nor uploads a binary. Compile-only run
[51660772341](https://github.com/lLeMatl/sylvie/actions/runs/51660772341)
succeeded; it did not test networking. The intended listener is loopback-only;
this alone does not establish isolation. Review the upstream source and license
before redistributing a derivative binary.

Hermes resolves `TELEGRAM_PROXY` for its Telegram HTTPX requests, including the
separate getUpdates request. The mixed inbound also supports HTTP CONNECT, so a
loopback HTTP proxy may avoid an additional SOCKS dependency, but neither mode
has been exercised against this build. A relay URL and a proxy can interact;
select and verify one delivery path explicitly rather than combining them by
assumption.

The usual daemon is deliberately not used: it removes a fixed system-wide IPC
socket during startup and its package install registers a system service.
The existing Telegram relay has separately passed non-polling connectivity
checks from the VPS but has not been cut over to the production gateway. No
second poller should be started while that gateway is active.
