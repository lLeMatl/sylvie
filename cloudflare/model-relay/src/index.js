// Authenticated, fixed-destination OpenAI-compatible proxy. No request or
// response contents, credentials, or upstream error bodies are logged.
const MAX_BODY = 2_000_000;
const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const ROUTES = Object.freeze({
  'crow/nemotron-ultra': { url: 'https://crowllm.com/v1/chat/completions', key: 'CROWLLM_API_KEY', model: 'nemotron-3-ultra-550b-a55b-uncensored:free' },
  'crow/nemotron-lightning': { url: 'https://crowllm.com/v1/chat/completions', key: 'CROWLLM_API_KEY', model: 'nemotron-3.5-lightning-30b-a3b-uncensored:free' },
  'crow/particle': { url: 'https://crowllm.com/v1/chat/completions', key: 'CROWLLM_API_KEY', model: 'particle-1-uncensored:free' },
  'kitani/qwen-35b': { url: 'https://api.kitani.ai/v1/chat/completions', key: 'KITANI_API_KEY', model: 'qwen/qwen4-35b-a3b-uncensored' },
  'kitani/qwen-27b': { url: 'https://api.kitani.ai/v1/chat/completions', key: 'KITANI_API_KEY', model: 'qwen/qwen3.8-27b-uncensored' },
  'groq/gpt-oss-20b': { url: 'https://api.groq.com/openai/v1/chat/completions', key: 'GROQ_API_KEY', model: 'openai/gpt-oss-20b' },
  'infercom/gpt-oss-120b': { url: 'https://api.infercom.ai/v1/chat/completions', key: 'INFERCOM_API_KEY', model: 'gpt-oss-120b' },
  'ahura/puta': { url: 'https://ahura.site/v1/chat/completions', key: 'AI_API_KEY', model: 'puta' },
});

function json(status, value) {
  return new Response(JSON.stringify(value), { status, headers: { ...HEADERS, 'Content-Type': 'application/json' } });
}
function fail(status, message) { return json(status, { error: { message, type: 'relay_error' } }); }

async function authorized(header, secret) {
  if (typeof secret !== 'string' || secret.length < 32 || !header?.startsWith('Bearer ')) return false;
  const enc = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(header.slice(7))), crypto.subtle.digest('SHA-256', enc.encode(secret)),
  ]);
  const a = new Uint8Array(left), b = new Uint8Array(right);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

async function readLimited(request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BODY) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const part of chunks) { data.set(part, offset); offset += part.length; }
  return data;
}

export async function handle(request, env, upstreamFetch = fetch) {
  const url = new URL(request.url);
  if (url.pathname === '/health' && !url.search && request.method === 'GET') return json(200, { ok: true });
  if (!await authorized(request.headers.get('authorization'), env.MODEL_RELAY_SECRET)) return fail(401, 'Unauthorized');
  if (url.search) return fail(404, 'Not found');
  if (url.pathname === '/v1/models' && request.method === 'GET') {
    const data = Object.entries(ROUTES).filter(([, route]) => typeof env[route.key] === 'string' && env[route.key].length > 0)
      .map(([id]) => ({ id, object: 'model', owned_by: 'configured-relay' }));
    return json(200, { object: 'list', data });
  }
  if (url.pathname !== '/v1/chat/completions') return fail(404, 'Not found');
  if (request.method !== 'POST') return fail(405, 'Method not allowed');
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) return fail(415, 'JSON required');
  if (request.headers.has('content-encoding')) return fail(415, 'Encoded bodies are not supported');
  let payload;
  try {
    const data = await readLimited(request);
    if (!data) return fail(413, 'Request missing or too large');
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch { return fail(400, 'Invalid request'); }
  if (!payload || Array.isArray(payload) || typeof payload !== 'object' || typeof payload.model !== 'string') return fail(400, 'Invalid request');
  const route = Object.hasOwn(ROUTES, payload.model) ? ROUTES[payload.model] : null;
  if (!route) return fail(400, 'Unknown model');
  const apiKey = env[route.key];
  if (typeof apiKey !== 'string' || !apiKey || /[\r\n]/.test(apiKey)) return fail(503, 'Provider not configured');
  payload.model = route.model;
  try {
    const upstream = await upstreamFetch(route.url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(180_000),
      headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream', 'authorization': 'Bearer ' + apiKey },
      body: JSON.stringify(payload),
    });
    if (upstream.status >= 300 && upstream.status < 400) return fail(502, 'Upstream redirect refused');
    if (!upstream.ok) {
      const status = [400, 401, 403, 404, 408, 413, 422, 429, 500, 502, 503, 504].includes(upstream.status) ? upstream.status : 502;
      const out = fail(status, 'Provider request failed');
      const retry = upstream.headers.get('retry-after');
      if (retry && /^\d{1,5}$/.test(retry)) out.headers.set('Retry-After', retry);
      return out;
    }
    const headers = new Headers(HEADERS);
    const type = upstream.headers.get('content-type');
    if (type && /^(application\/json|text\/event-stream)(?:\s*;|$)/i.test(type)) headers.set('content-type', type);
    else return fail(502, 'Unexpected upstream response');
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch { return fail(502, 'Provider unavailable'); }
}

export default { fetch: (request, env) => handle(request, env) };
