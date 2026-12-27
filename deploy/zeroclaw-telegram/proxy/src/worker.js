/**
 * ZeroClaw <-> Telegram proxy on Cloudflare Workers.
 *
 * Why this exists
 * ---------------
 * The ZeroClaw host lives in Iran, where `api.telegram.org` is filtered. This
 * Worker sits on Cloudflare's edge and forwards the Telegram Bot API calls the
 * agent makes, so the agent only ever talks to a hostname that is reachable
 * from inside Iran.
 *
 * ZeroClaw is pointed at us with one config/env value:
 *
 *   ZEROCLAW_channels__telegram__home__api_base_url=https://<this-worker>
 *
 * The runtime then builds these URLs (verified against
 * crates/zeroclaw-channels/src/telegram.rs):
 *
 *   POST  {api_base}/bot<token>/<method>          e.g. getUpdates, sendMessage
 *   GET   {api_base}/file/bot<token>/<file_path>  attachment + voice downloads
 *
 * so this Worker only has to preserve the path and stream the body back.
 *
 * Security
 * --------
 * - Only the configured bot token is accepted: the token embedded in the path
 *   is compared to the `TELEGRAM_BOT_TOKEN` secret in constant time. Without
 *   that check the deployment would be an open relay for anyone's bot token
 *   (and Telegram would rate-limit your Worker).
 * - Nothing secret is ever logged. Do not add logging of `url.pathname`: it
 *   carries the bot token.
 *
 * Long polling
 * ------------
 * ZeroClaw long-polls `getUpdates` with `timeout: 30`. Cloudflare closes idle
 * responses earlier than that on some plans, and a proxy-killed poll looks like
 * a network error to the agent. We therefore cap the long-poll window (default
 * 20s, `MAX_LONG_POLL_SECS`). ZeroClaw re-polls immediately, so the only cost
 * is a slightly more frequent request.
 *
 * Optional model-provider route
 * -----------------------------
 * When `PROVIDER_UPSTREAM` is set, `/llm/*` is forwarded to that upstream with
 * the same path suffix, so the agent can reach a model API that is also
 * filtered. It requires the shared secret in `PROXY_SHARED_SECRET` (sent as
 * `x-proxy-key`) and is disabled when the variable is unset.
 */

import { handleIntake } from "./intake.js";

const TELEGRAM_UPSTREAM = "https://api.telegram.org";
const MAX_LONG_POLL_SECS = 20;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/" || url.pathname === "/healthz") {
      return jsonResponse({
        ok: true,
        service: "zeroclaw-tg-proxy",
        bot_api_configured: Boolean(env.TELEGRAM_BOT_TOKEN),
        telegram_upstream: TELEGRAM_UPSTREAM,
        long_poll_cap_secs: MAX_LONG_POLL_SECS,
        llm_route: Boolean(env.PROVIDER_UPSTREAM),
        intake_enabled: Boolean(env.STORAGE),
      });
    }

    if (url.pathname === "/intake") {
      return handleIntake(request, env, url);
    }

    if (url.pathname.startsWith("/llm/")) {
      return llmProxy(request, url, env);
    }

    return botApiProxy(request, url, env);
  },
};

/* ------------------------------------------------------------------ */
/* Telegram Bot API passthrough                                        */
/* ------------------------------------------------------------------ */

async function botApiProxy(request, url, env) {
  const expectedToken = env.TELEGRAM_BOT_TOKEN;
  if (!expectedToken) {
    return jsonResponse(
      { ok: false, error: "proxy_misconfigured", detail: "TELEGRAM_BOT_TOKEN secret is not set" },
      500,
    );
  }

  // `/bot<token>/<method>` and `/file/bot<token>/<file_path>`; anything else is
  // not part of the Bot API surface this proxy serves.
  const match = url.pathname.match(/^\/(?:file\/)?bot([^/]+)(\/.*)?$/);
  if (!match) {
    return jsonResponse({ ok: false, error: "unsupported_path" }, 404);
  }

  const presentedToken = match[1];
  const suffix = match[2] ?? "";

  if (!constantTimeEqual(presentedToken, expectedToken)) {
    return jsonResponse({ ok: false, error: "forbidden" }, 403);
  }

  const upstream = new URL(url.pathname + url.search, TELEGRAM_UPSTREAM);
  const init = {
    method: request.method,
    headers: forwardedRequestHeaders(request.headers),
    redirect: "follow",
  };

  if (request.method !== "GET" && request.method !== "HEAD") {
    const body = await request.arrayBuffer();
    init.body = capLongPollTimeout(body, suffix, request.headers.get("content-type"));
  }

  const upstreamResponse = await fetch(upstream.toString(), init);

  // Stream the body straight back (attachment downloads can be tens of MB).
  const response = new Response(upstreamResponse.body, upstreamResponse);
  response.headers.set("cache-control", "no-store");
  return response;
}

/**
 * Shrink the `timeout` field of a `getUpdates` long poll so Cloudflare never
 * has to hold the connection for Telegram's full 30s window.
 */
function capLongPollTimeout(body, suffix, contentType) {
  if (!suffix.endsWith("/getUpdates")) return body;
  if (contentType && !contentType.toLowerCase().includes("application/json")) return body;
  if (body.byteLength === 0) return body;

  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return body;
  }
  if (!payload || typeof payload !== "object") return body;

  const requestedTimeout = Number(payload.timeout ?? 0);
  if (!Number.isFinite(requestedTimeout) || requestedTimeout <= MAX_LONG_POLL_SECS) {
    return body;
  }

  payload.timeout = MAX_LONG_POLL_SECS;
  return new TextEncoder().encode(JSON.stringify(payload));
}

/**
 * Only content negotiation and auth pass through; hop-by-hop and
 * Cloudflare-injected headers stay behind.
 */
function forwardedRequestHeaders(source) {
  const headers = new Headers();
  for (const name of ["content-type", "accept", "accept-encoding"]) {
    const value = source.get(name);
    if (value) headers.set(name, value);
  }
  // Telegram answers better with a plain UA than with the runtime default.
  headers.set("user-agent", "zeroclaw-tg-proxy/1");
  return headers;
}

/* ------------------------------------------------------------------ */
/* Optional model-provider passthrough                                 */
/* ------------------------------------------------------------------ */

async function llmProxy(request, url, env) {
  const upstreamBase = env.PROVIDER_UPSTREAM;
  const sharedSecret = env.PROXY_SHARED_SECRET;

  if (!upstreamBase || !sharedSecret) {
    return jsonResponse({ ok: false, error: "llm_route_disabled" }, 404);
  }
  if (!constantTimeEqual(request.headers.get("x-proxy-key") ?? "", sharedSecret)) {
    return jsonResponse({ ok: false, error: "forbidden" }, 403);
  }

  const suffix = url.pathname.slice("/llm".length);
  const target = upstreamBase.replace(/\/+$/, "") + suffix + url.search;

  const headers = new Headers();
  for (const name of [
    "authorization",
    "content-type",
    "accept",
    "openai-beta",
    "anthropic-version",
    "anthropic-beta",
  ]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const init = { method: request.method, headers, redirect: "follow" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    // Streamed so server-sent events are not buffered end to end.
    init.body = request.body;
  }

  const upstreamResponse = await fetch(target, init);
  const response = new Response(upstreamResponse.body, upstreamResponse);
  response.headers.set("cache-control", "no-store");
  return response;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
