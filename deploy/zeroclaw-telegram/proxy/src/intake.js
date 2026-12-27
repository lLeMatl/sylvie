/**
 * One-time key intake.
 *
 * The agent cannot receive its own model key over Telegram: it needs a model to
 * process a message at all, and ZeroClaw's channel commands (/bind, /model,
 * /new, /stop) never write provider credentials. So the key arrives through a
 * page on this Worker instead, and the deploy workflow reads it from KV.
 *
 * GET  /intake?code=<code>   a two-field form (the code is embedded)
 * POST /intake               code + key, stored under AI_API_KEY in KV
 *
 * The code lives in KV (`INTAKE_CODE`), not in a Worker secret, so the same URL
 * stays valid across deploys. It only gates a one-shot write of a value the
 * workflow consumes and deletes; the page never echoes the key back.
 */

const INTAKE_PAGE = (code) => `<!doctype html>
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
<h1>ZeroClaw — model API key</h1>
<p>Paste the API key. It is written to this Worker's KV store, read once by the
deploy workflow, then deleted. Nothing is echoed back.</p>
<input type="hidden" name="code" value="${code}">
<input name="key" type="password" placeholder="sk-..." autocomplete="off" required
       autocapitalize="off" autocorrect="off" spellcheck="false">
<button type="submit">Store key</button>
</form></body></html>`;

export async function handleIntake(request, env, url) {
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
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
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

function text(body, status) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}
