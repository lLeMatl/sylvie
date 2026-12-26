/**
 * Offline smoke test for the Worker: no Cloudflare account, no network.
 *
 *   node test/worker.test.mjs
 *
 * The upstream `fetch` is stubbed so the assertions can look at exactly what
 * the Worker would send to api.telegram.org - URL shape, method, forwarded
 * headers, and the capped long-poll timeout.
 */

import worker from "../src/worker.js";

const BOT_TOKEN = "123456:AAH-test-token";

let captured = [];
globalThis.fetch = async (url, init = {}) => {
  captured.push({
    url: new URL(url).toString(),
    method: init.method,
    headers: Object.fromEntries(new Headers(init.headers).entries()),
    body: init.body == null ? null : new TextDecoder().decode(
      init.body instanceof ArrayBuffer || init.body instanceof Uint8Array
        ? init.body
        : new TextEncoder().encode(String(init.body)),
    ),
  });
  return new Response(JSON.stringify({ ok: true, result: [] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

const ENV = { TELEGRAM_BOT_TOKEN: BOT_TOKEN };
const LLM_ENV = { ...ENV, PROVIDER_UPSTREAM: "https://openrouter.ai", PROXY_SHARED_SECRET: "s3cret" };

const request = (path, init = {}) =>
  new Request(`https://proxy.example.workers.dev${path}`, init);

const jsonPost = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

let failures = 0;
function check(name, condition, detail = "") {
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

/* health ------------------------------------------------------------- */
const health = await worker.fetch(request("/healthz"), ENV);
const healthBody = await health.json();
check("healthz answers 200 + ok", health.status === 200 && healthBody.ok === true);
check("healthz reports the llm route as off", healthBody.llm_route === false);
check("healthz reports the bot gate as armed", healthBody.bot_api_configured === true);

const unarmed = await (await worker.fetch(request("/healthz"), {})).json();
check("healthz reports an unarmed gate", unarmed.bot_api_configured === false);

/* bot token gate ------------------------------------------------------ */
captured = [];
let response = await worker.fetch(request("/bot999:wrong/sendMessage", jsonPost({})), ENV);
check("a foreign bot token gets 403", response.status === 403);
check("a foreign bot token never reaches Telegram", captured.length === 0);

response = await worker.fetch(request(`/bot${BOT_TOKEN}/getMe`), { TELEGRAM_BOT_TOKEN: "" });
check("an unconfigured Worker answers 500", response.status === 500);

/* method passthrough -------------------------------------------------- */
captured = [];
response = await worker.fetch(
  request(`/bot${BOT_TOKEN}/sendMessage`, jsonPost({ chat_id: 1, text: "hi" })),
  ENV,
);
check("sendMessage is answered", response.status === 200);
check(
  "sendMessage hits the official Bot API path",
  captured[0]?.url === `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
  captured[0]?.url,
);
check("sendMessage keeps POST", captured[0]?.method === "POST");
check("sendMessage body passes through", captured[0]?.body?.includes('"text":"hi"'));
check("the inbound host header is not forwarded", !("host" in (captured[0]?.headers ?? {})));

/* long-poll cap ------------------------------------------------------- */
captured = [];
await worker.fetch(
  request(`/bot${BOT_TOKEN}/getUpdates`, jsonPost({ offset: 5, timeout: 30, allowed_updates: ["message"] })),
  ENV,
);
let upstreamBody = JSON.parse(captured[0].body);
check("a 30s getUpdates long poll is capped", upstreamBody.timeout === 20, captured[0].body);
check(
  "capping keeps offset and allowed_updates",
  upstreamBody.offset === 5 && upstreamBody.allowed_updates[0] === "message",
);

captured = [];
await worker.fetch(request(`/bot${BOT_TOKEN}/getUpdates`, jsonPost({ timeout: 5 })), ENV);
check("a short poll is left alone", JSON.parse(captured[0].body).timeout === 5);

/* attachment downloads ------------------------------------------------ */
captured = [];
await worker.fetch(request(`/file/bot${BOT_TOKEN}/documents/file_1.pdf`), ENV);
check(
  "file downloads keep the /file/bot<token> shape",
  captured[0]?.url === `https://api.telegram.org/file/bot${BOT_TOKEN}/documents/file_1.pdf`,
  captured[0]?.url,
);

/* paths outside the Bot API ------------------------------------------- */
response = await worker.fetch(request("/bot" + BOT_TOKEN + "/../etc/passwd"), ENV);
check("non Bot API paths are refused", response.status === 404 || response.status === 403, String(response.status));

/* model-provider route ------------------------------------------------ */
response = await worker.fetch(request("/llm/v1/chat/completions", jsonPost({})), ENV);
check("the llm route is 404 while disabled", response.status === 404);

captured = [];
response = await worker.fetch(request("/llm/v1/chat/completions", jsonPost({})), LLM_ENV);
check("the llm route refuses a missing proxy key", response.status === 403);
check("a refused llm call never reaches the upstream", captured.length === 0);

captured = [];
response = await worker.fetch(
  request("/llm/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-proxy-key": "s3cret", authorization: "Bearer sk-or-xxx" },
    body: JSON.stringify({ model: "example/model" }),
  }),
  LLM_ENV,
);
check("an authorized llm call is forwarded", response.status === 200);
check(
  "the llm route maps /llm/* onto the upstream",
  captured[0]?.url === "https://openrouter.ai/v1/chat/completions",
  captured[0]?.url,
);
check("the provider authorization header survives", captured[0]?.headers?.authorization === "Bearer sk-or-xxx");
check("the proxy key is not leaked upstream", !("x-proxy-key" in (captured[0]?.headers ?? {})));

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
