import worker from "../src/worker.js";

const TOKEN = "123456:AAH-test-token";
globalThis.fetch = async () => new Response("{}", { status: 200 });

function makeStore(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    async get(k) { return data.has(k) ? data.get(k) : null; },
    async put(k, v) { data.set(k, v); },
  };
}

const CODE = "abc123code";
const env = { TELEGRAM_BOT_TOKEN: TOKEN, STORAGE: makeStore({ INTAKE_CODE: CODE }) };
const req = (p, init) => new Request("https://w.example.dev" + p, init);

let failures = 0;
const check = (n, c, d = "") => { if (c) console.log("PASS  " + n); else { failures++; console.log("FAIL  " + n + " " + d); } };

// disabled without KV
let r = await worker.fetch(req("/intake?code=x"), { TELEGRAM_BOT_TOKEN: TOKEN });
check("intake is disabled without KV", r.status === 503);

// disabled before setup
r = await worker.fetch(req("/intake?code=x"), { TELEGRAM_BOT_TOKEN: TOKEN, STORAGE: makeStore({}) });
check("intake is disabled before INTAKE_CODE exists", r.status === 503);

// bad code
r = await worker.fetch(req("/intake?code=wrong"), env);
check("a wrong code gets 403", r.status === 403);

// good code renders the form with the code embedded
r = await worker.fetch(req(`/intake?code=${CODE}`), env);
const html = await r.text();
check("the form renders", r.status === 200 && html.includes('name="key"'));
check("the code is embedded, not the key", html.includes(`value="${CODE}"`));

// POST with a bad code
r = await worker.fetch(req("/intake", { method: "POST", body: "code=wrong&key=sk-abcdefgh" }), env);
check("a wrong POST code gets 403", r.status === 403);
check("no key stored on a bad code", env.STORAGE.data.get("AI_API_KEY") === undefined);

// POST with a garbage key
r = await worker.fetch(req("/intake", { method: "POST", body: `code=${CODE}&key=short` }), env);
check("a too-short key is rejected", r.status === 400);

r = await worker.fetch(req("/intake", { method: "POST", body: `code=${CODE}&key=${encodeURIComponent("sk-with space")}` }), env);
check("a key with a space is rejected", r.status === 400);

// POST with a good key
r = await worker.fetch(req("/intake", { method: "POST", body: `code=${CODE}&key=sk-ahura-abcdefgh` }), env);
const body = await r.text();
check("a valid key is stored", r.status === 200 && env.STORAGE.data.get("AI_API_KEY") === "sk-ahura-abcdefgh");
check("the response never echoes the key", !body.includes("sk-ahura-abcdefgh"));

// the Bot API still refuses a foreign token, and healthz reports intake
r = await worker.fetch(req("/bot999:wrong/getMe"), env);
check("the Bot API gate still holds", r.status === 403);
const health = await (await worker.fetch(req("/healthz"), env)).json();
check("healthz reports intake_enabled", health.intake_enabled === true);

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
