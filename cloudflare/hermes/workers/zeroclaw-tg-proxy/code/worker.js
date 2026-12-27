--7d364d25e1f75a1d45485d393f3a95fc61f3ec0e64e32339b690c16545f7
Content-Disposition: form-data; name="worker.js"

var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/intake.js
var INTAKE_PAGE = /* @__PURE__ */ __name((code) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ZeroClaw key intake</title>
<style>
 body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:2rem;background:#101014;color:#eee}
 form{max-width:34rem;margin:0 auto;display:grid;gap:.75rem}
 h1{font-size:1.15rem;margin:0 0 .5rem}
 p{color:#bbb;margin:0 0 1rem}
 input,button{font:inherit;padding:.7rem;border-radius:.5rem;border:1px solid #3a3a44;background:#181820;color:#eee}
 button{background:#2b6cb0;border-color:#2b6cb0;font-weight:600}
 code{background:#1b1b22;padding:.1rem .3rem;border-radius:.25rem}
</style></head>
<body><form method="POST" action="/intake">
<h1>ZeroClaw \u2014 model API key</h1>
<p>Paste the API key. It is written to this Worker's KV store, read once by the
deploy workflow, then deleted. Nothing is echoed back.</p>
<input type="hidden" name="code" value="${code}">
<input name="key" type="password" placeholder="sk-..." autocomplete="off" required
       autocapitalize="off" autocorrect="off" spellcheck="false">
<button type="submit">Store key</button>
</form></body></html>`, "INTAKE_PAGE");
async function handleIntake(request, env, url) {
  const store = env.STORAGE;
  if (!store) {
    return text("Intake storage is not configured on this Worker.", 503);
  }
  const expected = await store.get("INTAKE_CODE");
  if (!expected) {
    return text("Intake is not set up yet. Run the deploy workflow once.", 503);
  }
  if (request.method === "GET") {
    const provided = url.searchParams.get("code") ?? "";
    if (!constantTimeEqual(provided, expected)) {
      return text("Bad or missing code.", 403);
    }
    return new Response(INTAKE_PAGE(provided), {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
    });
  }
  if (request.method !== "POST") {
    return text("Method not allowed.", 405);
  }
  const form = new URLSearchParams(await request.text());
  if (!constantTimeEqual(form.get("code") ?? "", expected)) {
    return text("Bad or missing code.", 403);
  }
  const key = (form.get("key") ?? "").trim();
  if (key.length < 8 || /\s/.test(key)) {
    return text("That does not look like an API key (too short, or contains spaces).", 400);
  }
  await store.put("AI_API_KEY", key);
  return text("Stored. The next deploy run installs it and deletes it from KV.", 200);
}
__name(handleIntake, "handleIntake");
function text(body, status) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }
  });
}
__name(text, "text");
function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}
__name(constantTimeEqual, "constantTimeEqual");

// src/worker.js
var TELEGRAM_UPSTREAM = "https://api.telegram.org";
var MAX_LONG_POLL_SECS = 20;
var worker_default = {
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
        intake_enabled: Boolean(env.STORAGE)
      });
    }
    if (url.pathname === "/intake") {
      return handleIntake(request, env, url);
    }
    if (url.pathname.startsWith("/llm/")) {
      return llmProxy(request, url, env);
    }
    return botApiProxy(request, url, env);
  }
};
async function botApiProxy(request, url, env) {
  const expectedToken = env.TELEGRAM_BOT_TOKEN;
  if (!expectedToken) {
    return jsonResponse(
      { ok: false, error: "proxy_misconfigured", detail: "TELEGRAM_BOT_TOKEN secret is not set" },
      500
    );
  }
  const match = url.pathname.match(/^\/(?:file\/)?bot([^/]+)(\/.*)?$/);
  if (!match) {
    return jsonResponse({ ok: false, error: "unsupported_path" }, 404);
  }
  const presentedToken = match[1];
  const suffix = match[2] ?? "";
  if (!constantTimeEqual2(presentedToken, expectedToken)) {
    return jsonResponse({ ok: false, error: "forbidden" }, 403);
  }
  const upstream = new URL(url.pathname + url.search, TELEGRAM_UPSTREAM);
  const init = {
    method: request.method,
    headers: forwardedRequestHeaders(request.headers),
    redirect: "follow"
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    const body = await request.arrayBuffer();
    init.body = capLongPollTimeout(body, suffix, request.headers.get("content-type"));
  }
  const upstreamResponse = await fetch(upstream.toString(), init);
  const response = new Response(upstreamResponse.body, upstreamResponse);
  response.headers.set("cache-control", "no-store");
  return response;
}
__name(botApiProxy, "botApiProxy");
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
__name(capLongPollTimeout, "capLongPollTimeout");
function forwardedRequestHeaders(source) {
  const headers = new Headers();
  for (const name of ["content-type", "accept", "accept-encoding"]) {
    const value = source.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("user-agent", "zeroclaw-tg-proxy/1");
  return headers;
}
__name(forwardedRequestHeaders, "forwardedRequestHeaders");
async function llmProxy(request, url, env) {
  const upstreamBase = env.PROVIDER_UPSTREAM;
  const sharedSecret = env.PROXY_SHARED_SECRET;
  if (!upstreamBase || !sharedSecret) {
    return jsonResponse({ ok: false, error: "llm_route_disabled" }, 404);
  }
  if (!constantTimeEqual2(request.headers.get("x-proxy-key") ?? "", sharedSecret)) {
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
    "anthropic-beta"
  ]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const init = { method: request.method, headers, redirect: "follow" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
  }
  const upstreamResponse = await fetch(target, init);
  const response = new Response(upstreamResponse.body, upstreamResponse);
  response.headers.set("cache-control", "no-store");
  return response;
}
__name(llmProxy, "llmProxy");
function constantTimeEqual2(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}
__name(constantTimeEqual2, "constantTimeEqual");
function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}
__name(jsonResponse, "jsonResponse");
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map

--7d364d25e1f75a1d45485d393f3a95fc61f3ec0e64e32339b690c16545f7
Content-Disposition: form-data; name="worker.js.map"; filename="worker.js.map"
Content-Type: application/source-map

{"version":3,"file":"worker.js","sources":["src/intake.js","src/worker.js"],"sourcesContent":["/**\n * One-time key intake.\n *\n * The agent cannot receive its own model key over Telegram: it needs a model to\n * process a message at all, and ZeroClaw's channel commands (/bind, /model,\n * /new, /stop) never write provider credentials. So the key arrives through a\n * page on this Worker instead, and the deploy workflow reads it from KV.\n *\n * GET  /intake?code=\u003ccode\u003e   a two-field form (the code is embedded)\n * POST /intake               code + key, stored under AI_API_KEY in KV\n *\n * The code lives in KV (`INTAKE_CODE`), not in a Worker secret, so the same URL\n * stays valid across deploys. It only gates a one-shot write of a value the\n * workflow consumes and deletes; the page never echoes the key back.\n */\n\nconst INTAKE_PAGE = (code) =\u003e `\u003c!doctype html\u003e\n\u003chtml lang=\"en\"\u003e\u003chead\u003e\u003cmeta charset=\"utf-8\"\u003e\n\u003cmeta name=\"viewport\" content=\"width=device-width,initial-scale=1\"\u003e\n\u003ctitle\u003eZeroClaw key intake\u003c/title\u003e\n\u003cstyle\u003e\n body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:2rem;background:#101014;color:#eee}\n form{max-width:34rem;margin:0 auto;display:grid;gap:.75rem}\n h1{font-size:1.15rem;margin:0 0 .5rem}\n p{color:#bbb;margin:0 0 1rem}\n input,button{font:inherit;padding:.7rem;border-radius:.5rem;border:1px solid #3a3a44;background:#181820;color:#eee}\n button{background:#2b6cb0;border-color:#2b6cb0;font-weight:600}\n code{background:#1b1b22;padding:.1rem .3rem;border-radius:.25rem}\n\u003c/style\u003e\u003c/head\u003e\n\u003cbody\u003e\u003cform method=\"POST\" action=\"/intake\"\u003e\n\u003ch1\u003eZeroClaw — model API key\u003c/h1\u003e\n\u003cp\u003ePaste the API key. It is written to this Worker's KV store, read once by the\ndeploy workflow, then deleted. Nothing is echoed back.\u003c/p\u003e\n\u003cinput type=\"hidden\" name=\"code\" value=\"${code}\"\u003e\n\u003cinput name=\"key\" type=\"password\" placeholder=\"sk-...\" autocomplete=\"off\" required\n       autocapitalize=\"off\" autocorrect=\"off\" spellcheck=\"false\"\u003e\n\u003cbutton type=\"submit\"\u003eStore key\u003c/button\u003e\n\u003c/form\u003e\u003c/body\u003e\u003c/html\u003e`;\n\nexport async function handleIntake(request, env, url) {\n  const store = env.STORAGE;\n  if (!store) {\n    return text(\"Intake storage is not configured on this Worker.\", 503);\n  }\n\n  const expected = await store.get(\"INTAKE_CODE\");\n  if (!expected) {\n    return text(\"Intake is not set up yet. Run the deploy workflow once.\", 503);\n  }\n\n  if (request.method === \"GET\") {\n    const provided = url.searchParams.get(\"code\") ?? \"\";\n    if (!constantTimeEqual(provided, expected)) {\n      return text(\"Bad or missing code.\", 403);\n    }\n    return new Response(INTAKE_PAGE(provided), {\n      headers: { \"content-type\": \"text/html; charset=utf-8\", \"cache-control\": \"no-store\" },\n    });\n  }\n\n  if (request.method !== \"POST\") {\n    return text(\"Method not allowed.\", 405);\n  }\n\n  const form = new URLSearchParams(await request.text());\n  if (!constantTimeEqual(form.get(\"code\") ?? \"\", expected)) {\n    return text(\"Bad or missing code.\", 403);\n  }\n\n  const key = (form.get(\"key\") ?? \"\").trim();\n  if (key.length \u003c 8 || /\\s/.test(key)) {\n    return text(\"That does not look like an API key (too short, or contains spaces).\", 400);\n  }\n\n  await store.put(\"AI_API_KEY\", key);\n  return text(\"Stored. The next deploy run installs it and deletes it from KV.\", 200);\n}\n\nfunction text(body, status) {\n  return new Response(body, {\n    status,\n    headers: { \"content-type\": \"text/plain; charset=utf-8\", \"cache-control\": \"no-store\" },\n  });\n}\n\nfunction constantTimeEqual(a, b) {\n  if (typeof a !== \"string\" || typeof b !== \"string\") return false;\n  if (a.length !== b.length) return false;\n  let difference = 0;\n  for (let index = 0; index \u003c a.length; index += 1) {\n    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);\n  }\n  return difference === 0;\n}\n","/**\n * ZeroClaw \u003c-\u003e Telegram proxy on Cloudflare Workers.\n *\n * Why this exists\n * ---------------\n * The ZeroClaw host lives in Iran, where `api.telegram.org` is filtered. This\n * Worker sits on Cloudflare's edge and forwards the Telegram Bot API calls the\n * agent makes, so the agent only ever talks to a hostname that is reachable\n * from inside Iran.\n *\n * ZeroClaw is pointed at us with one config/env value:\n *\n *   ZEROCLAW_channels__telegram__home__api_base_url=https://\u003cthis-worker\u003e\n *\n * The runtime then builds these URLs (verified against\n * crates/zeroclaw-channels/src/telegram.rs):\n *\n *   POST  {api_base}/bot\u003ctoken\u003e/\u003cmethod\u003e          e.g. getUpdates, sendMessage\n *   GET   {api_base}/file/bot\u003ctoken\u003e/\u003cfile_path\u003e  attachment + voice downloads\n *\n * so this Worker only has to preserve the path and stream the body back.\n *\n * Security\n * --------\n * - Only the configured bot token is accepted: the token embedded in the path\n *   is compared to the `TELEGRAM_BOT_TOKEN` secret in constant time. Without\n *   that check the deployment would be an open relay for anyone's bot token\n *   (and Telegram would rate-limit your Worker).\n * - Nothing secret is ever logged. Do not add logging of `url.pathname`: it\n *   carries the bot token.\n *\n * Long polling\n * ------------\n * ZeroClaw long-polls `getUpdates` with `timeout: 30`. Cloudflare closes idle\n * responses earlier than that on some plans, and a proxy-killed poll looks like\n * a network error to the agent. We therefore cap the long-poll window (default\n * 20s, `MAX_LONG_POLL_SECS`). ZeroClaw re-polls immediately, so the only cost\n * is a slightly more frequent request.\n *\n * Optional model-provider route\n * -----------------------------\n * When `PROVIDER_UPSTREAM` is set, `/llm/*` is forwarded to that upstream with\n * the same path suffix, so the agent can reach a model API that is also\n * filtered. It requires the shared secret in `PROXY_SHARED_SECRET` (sent as\n * `x-proxy-key`) and is disabled when the variable is unset.\n */\n\nimport { handleIntake } from \"./intake.js\";\n\nconst TELEGRAM_UPSTREAM = \"https://api.telegram.org\";\nconst MAX_LONG_POLL_SECS = 20;\n\nexport default {\n  async fetch(request, env) {\n    const url = new URL(request.url);\n\n    if (url.pathname === \"/\" || url.pathname === \"/healthz\") {\n      return jsonResponse({\n        ok: true,\n        service: \"zeroclaw-tg-proxy\",\n        bot_api_configured: Boolean(env.TELEGRAM_BOT_TOKEN),\n        telegram_upstream: TELEGRAM_UPSTREAM,\n        long_poll_cap_secs: MAX_LONG_POLL_SECS,\n        llm_route: Boolean(env.PROVIDER_UPSTREAM),\n        intake_enabled: Boolean(env.STORAGE),\n      });\n    }\n\n    if (url.pathname === \"/intake\") {\n      return handleIntake(request, env, url);\n    }\n\n    if (url.pathname.startsWith(\"/llm/\")) {\n      return llmProxy(request, url, env);\n    }\n\n    return botApiProxy(request, url, env);\n  },\n};\n\n/* ------------------------------------------------------------------ */\n/* Telegram Bot API passthrough                                        */\n/* ------------------------------------------------------------------ */\n\nasync function botApiProxy(request, url, env) {\n  const expectedToken = env.TELEGRAM_BOT_TOKEN;\n  if (!expectedToken) {\n    return jsonResponse(\n      { ok: false, error: \"proxy_misconfigured\", detail: \"TELEGRAM_BOT_TOKEN secret is not set\" },\n      500,\n    );\n  }\n\n  // `/bot\u003ctoken\u003e/\u003cmethod\u003e` and `/file/bot\u003ctoken\u003e/\u003cfile_path\u003e`; anything else is\n  // not part of the Bot API surface this proxy serves.\n  const match = url.pathname.match(/^\\/(?:file\\/)?bot([^/]+)(\\/.*)?$/);\n  if (!match) {\n    return jsonResponse({ ok: false, error: \"unsupported_path\" }, 404);\n  }\n\n  const presentedToken = match[1];\n  const suffix = match[2] ?? \"\";\n\n  if (!constantTimeEqual(presentedToken, expectedToken)) {\n    return jsonResponse({ ok: false, error: \"forbidden\" }, 403);\n  }\n\n  const upstream = new URL(url.pathname + url.search, TELEGRAM_UPSTREAM);\n  const init = {\n    method: request.method,\n    headers: forwardedRequestHeaders(request.headers),\n    redirect: \"follow\",\n  };\n\n  if (request.method !== \"GET\" \u0026\u0026 request.method !== \"HEAD\") {\n    const body = await request.arrayBuffer();\n    init.body = capLongPollTimeout(body, suffix, request.headers.get(\"content-type\"));\n  }\n\n  const upstreamResponse = await fetch(upstream.toString(), init);\n\n  // Stream the body straight back (attachment downloads can be tens of MB).\n  const response = new Response(upstreamResponse.body, upstreamResponse);\n  response.headers.set(\"cache-control\", \"no-store\");\n  return response;\n}\n\n/**\n * Shrink the `timeout` field of a `getUpdates` long poll so Cloudflare never\n * has to hold the connection for Telegram's full 30s window.\n */\nfunction capLongPollTimeout(body, suffix, contentType) {\n  if (!suffix.endsWith(\"/getUpdates\")) return body;\n  if (contentType \u0026\u0026 !contentType.toLowerCase().includes(\"application/json\")) return body;\n  if (body.byteLength === 0) return body;\n\n  let payload;\n  try {\n    payload = JSON.parse(new TextDecoder().decode(body));\n  } catch {\n    return body;\n  }\n  if (!payload || typeof payload !== \"object\") return body;\n\n  const requestedTimeout = Number(payload.timeout ?? 0);\n  if (!Number.isFinite(requestedTimeout) || requestedTimeout \u003c= MAX_LONG_POLL_SECS) {\n    return body;\n  }\n\n  payload.timeout = MAX_LONG_POLL_SECS;\n  return new TextEncoder().encode(JSON.stringify(payload));\n}\n\n/**\n * Only content negotiation and auth pass through; hop-by-hop and\n * Cloudflare-injected headers stay behind.\n */\nfunction forwardedRequestHeaders(source) {\n  const headers = new Headers();\n  for (const name of [\"content-type\", \"accept\", \"accept-encoding\"]) {\n    const value = source.get(name);\n    if (value) headers.set(name, value);\n  }\n  // Telegram answers better with a plain UA than with the runtime default.\n  headers.set(\"user-agent\", \"zeroclaw-tg-proxy/1\");\n  return headers;\n}\n\n/* ------------------------------------------------------------------ */\n/* Optional model-provider passthrough                                 */\n/* ------------------------------------------------------------------ */\n\nasync function llmProxy(request, url, env) {\n  const upstreamBase = env.PROVIDER_UPSTREAM;\n  const sharedSecret = env.PROXY_SHARED_SECRET;\n\n  if (!upstreamBase || !sharedSecret) {\n    return jsonResponse({ ok: false, error: \"llm_route_disabled\" }, 404);\n  }\n  if (!constantTimeEqual(request.headers.get(\"x-proxy-key\") ?? \"\", sharedSecret)) {\n    return jsonResponse({ ok: false, error: \"forbidden\" }, 403);\n  }\n\n  const suffix = url.pathname.slice(\"/llm\".length);\n  const target = upstreamBase.replace(/\\/+$/, \"\") + suffix + url.search;\n\n  const headers = new Headers();\n  for (const name of [\n    \"authorization\",\n    \"content-type\",\n    \"accept\",\n    \"openai-beta\",\n    \"anthropic-version\",\n    \"anthropic-beta\",\n  ]) {\n    const value = request.headers.get(name);\n    if (value) headers.set(name, value);\n  }\n\n  const init = { method: request.method, headers, redirect: \"follow\" };\n  if (request.method !== \"GET\" \u0026\u0026 request.method !== \"HEAD\") {\n    // Streamed so server-sent events are not buffered end to end.\n    init.body = request.body;\n  }\n\n  const upstreamResponse = await fetch(target, init);\n  const response = new Response(upstreamResponse.body, upstreamResponse);\n  response.headers.set(\"cache-control\", \"no-store\");\n  return response;\n}\n\n/* ------------------------------------------------------------------ */\n/* Helpers                                                             */\n/* ------------------------------------------------------------------ */\n\nfunction constantTimeEqual(a, b) {\n  if (typeof a !== \"string\" || typeof b !== \"string\") return false;\n  if (a.length !== b.length) return false;\n  let difference = 0;\n  for (let index = 0; index \u003c a.length; index += 1) {\n    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);\n  }\n  return difference === 0;\n}\n\nfunction jsonResponse(payload, status = 200) {\n  return new Response(JSON.stringify(payload), {\n    status,\n    headers: {\n      \"content-type\": \"application/json; charset=utf-8\",\n      \"cache-control\": \"no-store\",\n    },\n  });\n}\n"],"names":["constantTimeEqual"],"mappings":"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"}
--7d364d25e1f75a1d45485d393f3a95fc61f3ec0e64e32339b690c16545f7--
