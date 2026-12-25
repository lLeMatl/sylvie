import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/index.js';

const secret = 'x'.repeat(48);
const env = { MODEL_RELAY_SECRET: secret, CROWLLM_API_KEY: 'test-provider-credential' };
const url = 'https://model.example/v1/chat/completions';
const request = (model, extra = {}) => new Request(url, {
  method: 'POST', headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
  body: JSON.stringify({ model, messages: [{ role: 'user', content: 'synthetic' }], ...extra }),
});


test('health is independent; all model endpoints fail closed without authentication', async () => {
  assert.equal((await handle(new Request('https://model.example/health'), {})).status, 200);
  assert.equal((await handle(new Request('https://model.example/v1/models'), env)).status, 401);
  assert.equal((await handle(request('crow/nemotron-ultra'), {})).status, 401);
  assert.equal((await handle(new Request(url, { method: 'POST', headers: { authorization: 'Bearer wrong' } }), env)).status, 401);
});

test('authenticated model list exposes only configured fixed routes', async () => {
  const response = await handle(new Request('https://model.example/v1/models', { headers: { authorization: 'Bearer ' + secret } }), env);
  const value = await response.json();
  assert.equal(value.data.length, 3);
  assert.ok(value.data.every(item => item.id.startsWith('crow/')));
  assert.ok(!JSON.stringify(value).includes(env.CROWLLM_API_KEY));
});

test('only selected provider key and fixed URL are sent; SSE remains streamed', async () => {
  let calls = 0;
  const response = await handle(request('crow/nemotron-ultra', { stream: true, tools: [{ type: 'function' }] }), env, async (target, options) => {
    calls++;
    assert.equal(target, 'https://crowllm.com/v1/chat/completions');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.authorization, 'Bearer ' + env.CROWLLM_API_KEY);
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'nemotron-3-ultra-550b-a55b-uncensored:free');
    assert.equal(body.stream, true);
    assert.equal(body.tools.length, 1);
    return new Response('data: {"choices":[]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  assert.equal(calls, 1);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  assert.match(await response.text(), /\[DONE\]/);
});

test('unknown models, non-JSON, query parameters, and oversized bodies do not reach upstream', async () => {
  let calls = 0;
  const fake = async () => { calls++; return new Response(); };
  assert.equal((await handle(request('__proto__'), env, fake)).status, 400);
  assert.equal((await handle(request('https://evil.example'), env, fake)).status, 400);
  assert.equal((await handle(new Request(url + '?forward=evil', { method: 'POST', headers: { authorization: 'Bearer ' + secret } }), env, fake)).status, 404);
  assert.equal((await handle(new Request(url, { method: 'POST', headers: { authorization: 'Bearer ' + secret, 'content-type': 'text/plain' }, body: '{}' }), env, fake)).status, 415);
  assert.equal((await handle(request('crow/particle', { content: 'a'.repeat(2_000_001) }), env, fake)).status, 413);
  assert.equal(calls, 0);
});

test('missing provider, upstream errors, redirects and bad content do not leak secrets or error bodies', async () => {
  assert.equal((await handle(request('kitani/qwen-35b'), env)).status, 503);
  const r = await handle(request('crow/particle'), env, async () => new Response('private upstream body', { status: 429, headers: { 'retry-after': '10' } }));
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '10');
  assert.ok(!(await r.text()).includes('private upstream body'));
  assert.equal((await handle(request('crow/particle'), env, async () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } }))).status, 502);
  assert.equal((await handle(request('crow/particle'), env, async () => new Response('html', { headers: { 'content-type': 'text/html' } }))).status, 502);
});

test('authenticated gzip payloads are decoded with bounded wire and expanded sizes', async () => {
  const { gzipSync } = await import('node:zlib');
  const headers = { authorization: 'Bearer ' + secret, 'content-type': 'application/json', 'x-hermes-compression': 'gzip' };
  const body = JSON.stringify({ model: 'crow/particle', messages: [{ role: 'user', content: 'synthetic'.repeat(10000) }], stream: true });
  let calls = 0;
  const upstream = async (_target, options) => {
    calls++;
    assert.equal(JSON.parse(options.body).messages[0].content, 'synthetic'.repeat(10000));
    return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  };
  const r = await handle(new Request(url, { method: 'POST', headers, body: gzipSync(body) }), env, upstream);
  assert.equal(r.status, 200);
  assert.equal(calls, 1);
  assert.equal((await handle(new Request(url, { method: 'POST', headers, body: gzipSync('a'.repeat(2_000_001)) }), env, upstream)).status, 413);
  assert.equal((await handle(new Request(url, { method: 'POST', headers, body: 'bad gzip' }), env, upstream)).status, 400);
  assert.equal((await handle(new Request(url, { method: 'POST', headers: { ...headers, 'x-hermes-compression': 'other' }, body: '{}' }), env, upstream)).status, 415);
  assert.equal((await handle(new Request(url, { method: 'POST', headers: { ...headers, 'content-encoding': 'gzip' }, body: gzipSync(body) }), env, upstream)).status, 415);
  assert.equal(calls, 1);
});
