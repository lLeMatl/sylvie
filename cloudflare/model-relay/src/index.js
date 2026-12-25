// Authenticated, fixed-destination OpenAI-compatible proxy. No request or
// response contents, credentials, or upstream error bodies are logged.
import { HermesUploadSession, CHUNK_SIZE, MAX_CHUNKS } from './upload_session.js';
export { HermesUploadSession };
const MAX_BODY = 2_000_000;
const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const routes = {
  'crow/nemotron-ultra': { url: 'https://crowllm.com/v1/chat/completions', key: 'CROWLLM_API_KEY', model: 'nemotron-3-ultra-550b-a55b-uncensored:free' },
  'crow/nemotron-lightning': { url: 'https://crowllm.com/v1/chat/completions', key: 'CROWLLM_API_KEY', model: 'nemotron-3.5-lightning-30b-a3b-uncensored:free' },
  'crow/particle': { url: 'https://crowllm.com/v1/chat/completions', key: 'CROWLLM_API_KEY', model: 'particle-1-uncensored:free' },
  'kitani/qwen-35b': { url: 'https://api.kitani.ai/v1/chat/completions', key: 'KITANI_API_KEY', model: 'qwen/qwen4-35b-a3b-uncensored' },
  'kitani/qwen-27b': { url: 'https://api.kitani.ai/v1/chat/completions', key: 'KITANI_API_KEY', model: 'qwen/qwen3.8-27b-uncensored' },
  'kitani/qwen-35b-abliterated': { url: 'https://api.kitani.ai/v1/chat/completions', key: 'KITANI_API_KEY', model: 'qwen/qwen4-35b-a3b-abliterated' },
  'groq/gpt-oss-20b': { url: 'https://api.groq.com/openai/v1/chat/completions', key: 'GROQ_API_KEY', model: 'openai/gpt-oss-20b' },
  'infercom/gpt-oss-120b': { url: 'https://api.infercom.ai/v1/chat/completions', key: 'INFERCOM_API_KEY', model: 'gpt-oss-120b' },
  'ahura/puta': { url: 'https://ahura.site/v1/chat/completions', key: 'AI_API_KEY', model: 'puta' },
  'gemini/flash-lite': { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', key: 'GEMINI_API_KEY', model: 'gemini-3.5-flash-lite' },
  'mistral/small': { url: 'https://api.mistral.ai/v1/chat/completions', key: 'MISTRAL_API_KEY', model: 'mistral-small-latest' },
};
// Additional Crow accounts are explicit choices, not automatic rate-limit bypass.
for (let n = 2; n <= 4; n++) {
  for (const [alias, route] of Object.entries(routes).filter(([name]) => name.startsWith('crow/'))) {
    routes[alias.replace('crow/', `crow${n}/`)] = { ...route, key: `CROWLLM_API_KEY_${n}` };
  }
}
const ROUTES = Object.freeze(routes);
const PROVIDER_KEYS = new Set(Object.values(ROUTES).map(route => route.key));

export function parseMasterEnv(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > 65_536) throw new Error('Invalid master secret');
  const result = Object.create(null);
  const seen = new Set();
  function add(name, raw) {
    if (!PROVIDER_KEYS.has(name)) return;
    if (seen.has(name)) throw new Error('Duplicate provider key');
    seen.add(name);
    let value = raw.trim();
    if (!value) return;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!value || value.length > 4096 || !/^[A-Za-z0-9_.\/:+=-]+$/.test(value)) throw new Error('Invalid provider key');
    result[name] = value;
  }
  // Some secret editors flatten newlines to spaces. Only enter this mode for
  // multiple explicit NAME= assignments and read literal whitespace-delimited
  // values. Do not execute shell syntax or infer delimiters inside values.
  const flattened = !/[\r\n]/.test(text)
    ? [...text.matchAll(/(?:^|\s)(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/g)] : [];
  if (flattened.length > 1) {
    for (let i = 0; i < flattened.length; i++) {
      const match = flattened[i];
      const end = i + 1 < flattened.length ? flattened[i + 1].index : text.length;
      const raw = text.slice(match.index + match[0].length, end).trim();
      // A missing value stays empty; trailing prose is not part of the token.
      add(match[1], raw ? raw.split(/\s+/, 1)[0] : '');
    }
  } else {
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (match) add(match[1], match[2]);
    }
  }
  return result;
}

async function providerKeys(env) {
  let master = Object.create(null);
  if (env.MASTER_ENV !== undefined) {
    if (typeof env.MASTER_ENV?.get !== 'function') throw new Error('Invalid secret binding');
    master = parseMasterEnv(await env.MASTER_ENV.get());
  }
  // Individual secrets deliberately override entries in the bundled secret.
  for (const name of PROVIDER_KEYS) {
    const value = env[name];
    if (typeof value === 'string' && value.length > 0) master[name] = value;
  }
  return master;
}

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

async function readLimited(stream, limit = MAX_BODY) {
  if (!stream) return null;
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) { await reader.cancel(); return null; }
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
  // Only authenticated callers can address an upload. A random per-request id
  // keeps simultaneous clients isolated; each DO expires without storage.
  const upload = url.pathname.match(/^\/v1\/uploads\/([a-f0-9]{32})\/(chunk\/(0|[1-9][0-9]?)|commit)$/);
  if (upload) {
    if (request.method !== 'POST') return fail(405, 'Method not allowed');
    if (!env.UPLOADS) return fail(503, 'Upload service unavailable');
    const target = env.UPLOADS.get(env.UPLOADS.idFromName(upload[1]));
    if (upload[2].startsWith('chunk/')) {
      if (Number(upload[3]) >= MAX_CHUNKS) return fail(400, 'Invalid chunk');
      const bytes = await readLimited(request.body, CHUNK_SIZE);
      if (!bytes) return fail(413, 'Invalid chunk');
      return target.fetch(new Request('https://upload.internal/' + upload[2], { method: 'POST', body: bytes }));
    }
    const commit = await readLimited(request.body, 256);
    if (!commit) return fail(400, 'Invalid commit');
    const assembled = await target.fetch(new Request('https://upload.internal/commit', { method: 'POST', body: commit }));
    if (!assembled.ok) return fail(assembled.status, 'Upload incomplete');
    const synthetic = new Request('https://relay.internal/v1/chat/completions', {
      method: 'POST', headers: { 'authorization': request.headers.get('authorization'), 'content-type': 'application/json', 'x-hermes-compression': 'gzip' },
      body: assembled.body, duplex: 'half',
    });
    return handle(synthetic, env, upstreamFetch);
  }
  let keys;
  try { keys = await providerKeys(env); } catch { return fail(503, 'Provider secrets unavailable'); }
  if (url.pathname === '/v1/models' && request.method === 'GET') {
    const data = Object.entries(ROUTES).filter(([, route]) => typeof keys[route.key] === 'string' && keys[route.key].length > 0)
      .map(([id]) => ({ id, object: 'model', owned_by: 'configured-relay' }));
    return json(200, { object: 'list', data });
  }
  if (url.pathname !== '/v1/chat/completions') return fail(404, 'Not found');
  if (request.method !== 'POST') return fail(405, 'Method not allowed');
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) return fail(415, 'JSON required');
  if (request.headers.has('content-encoding')) return fail(415, 'Encoded bodies are not supported');
  const compression = request.headers.get('x-hermes-compression');
  if (compression !== null && compression !== 'gzip') return fail(415, 'Unsupported compression');
  let payload;
  try {
    let data = await readLimited(request.body);
    if (!data) return fail(413, 'Request missing or too large');
    if (compression === 'gzip') {
      // Limit both the compressed wire bytes and expanded JSON, so a small gzip
      // bomb cannot bypass the same request-size limit as uncompressed clients.
      data = await readLimited(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')));
      if (!data) return fail(413, 'Request missing or too large');
    }
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch { return fail(400, 'Invalid request'); }
  if (!payload || Array.isArray(payload) || typeof payload !== 'object' || typeof payload.model !== 'string') return fail(400, 'Invalid request');
  const route = Object.hasOwn(ROUTES, payload.model) ? ROUTES[payload.model] : null;
  if (!route) return fail(400, 'Unknown model');
  const apiKey = keys[route.key];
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
