import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { handle, HermesUploadSession } from '../src/index.js';

const secret = 'a'.repeat(64);
function setup() {
  const objects = new Map();
  return { MODEL_RELAY_SECRET: secret, CROWLLM_API_KEY: 'test', UPLOADS: {
    idFromName: name => name,
    get: id => {
      if (!objects.has(id)) objects.set(id, new HermesUploadSession({}, {}));
      return objects.get(id);
    },
  } };
}
function req(id, path, body, auth = secret) {
  return new Request(`https://model.example/v1/uploads/${id}/${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${auth}` }, body,
  });
}

test('authenticated bounded chunks reconstruct the exact request and stream the response', async () => {
  const env = setup(), id = 'a'.repeat(32);
  const message = randomBytes(28_000).toString('hex');
  const data = gzipSync(JSON.stringify({ model: 'crow/particle', messages: [{ role: 'user', content: message }], stream: true }));
  assert.ok(data.length > 24000);
  let calls = 0;
  const fake = async (_url, options) => {
    calls++;
    assert.equal(JSON.parse(options.body).messages[0].content, message);
    return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  };
  const count = Math.ceil(data.length / 16000);
  for (let i = 0; i < count; i++) {
    const part = data.subarray(i * 16000, (i + 1) * 16000);
    assert.equal((await handle(req(id, `chunk/${i}`, part, 'wrong'), env, fake)).status, 401);
    assert.equal((await handle(req(id, `chunk/${i}`, part), env, fake)).status, 204);
  }
  const commit = JSON.stringify({ count, size: data.length });
  const response = await handle(req(id, 'commit', commit), env, fake);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /\[DONE\]/);
  assert.equal(calls, 1);
  assert.equal((await handle(req(id, 'commit', commit), env, fake)).status, 410);
});

test('reject oversized, conflicting, incomplete, malformed and expired uploads', async () => {
  const env = setup(), id = 'b'.repeat(32), fake = async () => { throw Error('must not call'); };
  assert.equal((await handle(req(id, 'chunk/0', new Uint8Array(16001)), env, fake)).status, 413);
  assert.equal((await handle(req(id, 'chunk/64', 'a'), env, fake)).status, 400);
  assert.equal((await handle(req(id, 'chunk/0', 'abc'), env, fake)).status, 204);
  assert.equal((await handle(req(id, 'chunk/0', 'abc'), env, fake)).status, 204);
  assert.equal((await handle(req(id, 'chunk/0', 'abcd'), env, fake)).status, 409);
  assert.equal((await handle(req(id, 'commit', JSON.stringify({ count: 2, size: 3 })), env, fake)).status, 409);
  assert.equal((await handle(req(id, 'commit', 'no'), env, fake)).status, 400);
  const obj = env.UPLOADS.get(id); obj.expires = 0;
  assert.equal((await handle(req(id, 'chunk/1', 'a'), env, fake)).status, 410);
});
