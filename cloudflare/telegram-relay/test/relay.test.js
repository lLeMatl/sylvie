import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/index.js';

const secret = 'a'.repeat(40);
const env = { RELAY_SECRET: secret, TELEGRAM_BOT_TOKEN: '123:test-token' };
const headers = { Authorization: `Bearer ${secret}` };
const req = (path, options = {}) => new Request(`https://relay.example${path}`, options);

test('health is independent; missing or wrong secret is rejected', async () => {
  assert.equal((await handle(req('/health'), {}, () => { throw Error('no network'); })).status, 200);
  for (const auth of [undefined, 'Bearer wrong']) {
    const res = await handle(req('/bot0:relay/getMe', { headers: auth ? { Authorization: auth } : {} }), env);
    assert.equal(res.status, 401);
    assert.equal((await res.text()).includes(secret), false);
  }
});

test('polling and send preserve query, body and upstream statuses', async () => {
  const calls = [];
  const fetcher = async (url, opts) => { calls.push({ url, opts }); return new Response('{"ok":true,"result":[]}', { headers: { 'Content-Type': 'application/json' } }); };
  const poll = await handle(req('/bot0:relay/getUpdates?timeout=10&offset=42', { method: 'POST', headers, body: '{"timeout":10}' }), env, fetcher);
  assert.equal(poll.status, 200);
  assert.equal(calls[0].url, 'https://api.telegram.org/bot123:test-token/getUpdates?timeout=10&offset=42');
  assert.equal(calls[0].opts.headers.has('Authorization'), false);
  assert.equal(await new Response(calls[0].opts.body).text(), '{"timeout":10}');
  const send = await handle(req('/bot0:relay/sendMessage', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{"chat_id":1,"text":"hi"}' }), env, fetcher);
  assert.equal(send.status, 200);
  assert.equal(calls[1].opts.headers.get('content-type'), 'application/json');
});

test('binary multipart and file download are passed through', async () => {
  const bytes = new Uint8Array([0, 1, 2, 255]);
  const res = await handle(req('/bot0:relay/sendPhoto', { method: 'POST', headers: { ...headers, 'Content-Type': 'multipart/form-data; boundary=x' }, body: bytes }), env,
    async (url, opts) => { assert.deepEqual(new Uint8Array(await new Response(opts.body).arrayBuffer()), bytes); return new Response('ok'); });
  assert.equal(res.status, 200);
  const file = await handle(req('/file/bot0%3Arelay/photos/a.jpg', { headers }), env,
    async url => { assert.equal(url, 'https://api.telegram.org/file/bot123:test-token/photos/a.jpg'); return new Response(bytes); });
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
});

test('refuses arbitrary targets, encoded traversal and redirects', async () => {
  for (const path of ['/http://elsewhere', '/bot999:other/getMe', '/file/bot0:relay/%2fexample', '/file/bot0:relay/a%5cb']) {
    assert.equal((await handle(req(path, { headers }), env)).status, 404);
  }
  const res = await handle(req('/bot0:relay/getMe', { headers }), env, async () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } }));
  assert.equal(res.status, 502);
  assert.equal(res.headers.has('Location'), false);
});

test('preserves rate limiting, returns sanitized errors and authenticated ready', async () => {
  const rate = await handle(req('/bot0:relay/sendMessage', { method: 'POST', headers, body: '{}' }), env,
    async () => new Response('{"ok":false,"error_code":429,"parameters":{"retry_after":5}}', { status: 429, headers: { 'Retry-After': '5' } }));
  assert.equal(rate.status, 429);
  assert.equal(rate.headers.get('retry-after'), '5');
  const err = await handle(req('/bot0:relay/getMe', { headers }), env, async () => { throw Error(env.TELEGRAM_BOT_TOKEN); });
  assert.equal(err.status, 502);
  assert.equal((await err.text()).includes(env.TELEGRAM_BOT_TOKEN), false);
  const ready = await handle(req('/ready', { headers }), env, async () => new Response('{"ok":true,"result":{"id":123}}'));
  assert.equal(await ready.text(), '{"ok":true}');
  assert.equal((await handle(req('/ready'), env)).status, 401);
});
