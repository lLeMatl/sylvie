import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, parseMasterEnv } from '../src/index.js';

const secret = 'x'.repeat(48);
const master = `"# Comments and non-API configuration are ignored
GATEWAY_BASE_URL=http://localhost:4000/v1
MODEL_RELAY_SECRET=must-not-override-client-secret
CROWLLM_API_KEY=crow-fake-1
CROWLLM_API_KEY_2=crow-fake-2
GROQ_API_KEY="groq-fake"
KITANI_API_KEY='kitani-fake'
GEMINI_API_KEY=gemini-fake
MISTRAL_API_KEY=mistral-fake
CEREBRAS_API_KEY=
# End of document"`;
const auth = { authorization: 'Bearer ' + secret };

test('master extracts only known nonempty literal provider keys', () => {
  const result = parseMasterEnv(master);
  assert.equal(result.CROWLLM_API_KEY, 'crow-fake-1');
  assert.equal(result.CROWLLM_API_KEY_2, 'crow-fake-2');
  assert.equal(result.GROQ_API_KEY, 'groq-fake');
  assert.equal(result.KITANI_API_KEY, 'kitani-fake');
  assert.equal(result.MODEL_RELAY_SECRET, undefined);
  assert.equal(result.GATEWAY_BASE_URL, undefined);
  assert.equal(result.CEREBRAS_API_KEY, undefined);
  assert.throws(() => parseMasterEnv('CROWLLM_API_KEY=a\nCROWLLM_API_KEY=b'));
  assert.throws(() => parseMasterEnv('GROQ_API_KEY=$HOME'));
  assert.throws(() => parseMasterEnv('GROQ_API_KEY=abc #comment'));
  assert.throws(() => parseMasterEnv('x'.repeat(65537)));
});

test('Secrets Store is read only after authentication, and keys never appear in the catalog', async () => {
  let reads = 0;
  const env = { MODEL_RELAY_SECRET: secret, MASTER_ENV: { get: async () => { reads++; return master; } } };
  const unauthorized = await handle(new Request('https://relay.example/v1/models'), env);
  assert.equal(unauthorized.status, 401);
  assert.equal(reads, 0);
  const result = await handle(new Request('https://relay.example/v1/models', { headers: auth }), env);
  const text = await result.text();
  assert.equal(result.status, 200);
  assert.match(text, /crow2\/nemotron-ultra/);
  assert.match(text, /gemini\/flash-lite/);
  assert.ok(!text.includes('crow-fake'));
  assert.ok(!text.includes('groq-fake'));
  assert.equal(reads, 1);
});

test('explicit route selects correct key and fixed URL, never the URL in the pasted document', async () => {
  const env = { MODEL_RELAY_SECRET: secret, MASTER_ENV: { get: async () => master } };
  const request = new Request('https://relay.example/v1/chat/completions', {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'crow2/nemotron-ultra', messages: [] }),
  });
  const response = await handle(request, env, async (url, options) => {
    assert.equal(url, 'https://crowllm.com/v1/chat/completions');
    assert.equal(options.headers.authorization, 'Bearer crow-fake-2');
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  });
  assert.equal(response.status, 200);
});

test('individual secret overrides bundled value and store errors fail closed', async () => {
  const request = () => new Request('https://relay.example/v1/chat/completions', {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'crow/particle' }),
  });
  const env = { MODEL_RELAY_SECRET: secret, CROWLLM_API_KEY: 'direct-fake', MASTER_ENV: { get: async () => master } };
  assert.equal((await handle(request(), env, async (_, options) => {
    assert.equal(options.headers.authorization, 'Bearer direct-fake');
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  })).status, 200);
  env.MASTER_ENV = { get: async () => { throw new Error('do not leak error contents'); } };
  const failed = await handle(request(), env);
  assert.equal(failed.status, 503);
  assert.ok(!(await failed.text()).includes('do not leak'));
});

test('master diagnostics are authenticated and never disclose secret text', async () => {
  const value = 'GROQ_API_KEY=private-fake\n' + 'other '.repeat(20);
  let reads = 0;
  const env = { MODEL_RELAY_SECRET: secret, MASTER_ENV: { get: async () => { reads++; return value; } } };
  const url = 'https://relay.example/v1/master-diagnostics';
  assert.equal((await handle(new Request(url), env)).status, 401);
  assert.equal(reads, 0);
  const response = await handle(new Request(url, {headers: auth}), env);
  const text = await response.text();
  assert.deepEqual(JSON.parse(text), {binding: 'present', size: 'large', placeholder: false, assignments: 1, recognized: 1, markers: 1, eqMarkers: 1, colonMarkers: 0, spaceMarkers: 1, semicolonMarkers: 0, escapedNewlines: false, newlines: true, carriageReturns: false});
  assert.ok(!text.includes('private-fake'));
});
