import assert from "node:assert/strict";
import test from "node:test";
import {
  accessCapabilities,
  ensureConfigKey,
} from "../scripts/bootstrap-cloudflare.mjs";

const env = {
  CLOUDFLARE_ACCOUNT_ID: "test-account",
  CLOUDFLARE_API_TOKEN: "test-token",
};
const generated = "a".repeat(64);

function response(result, status = 200) {
  return new Response(JSON.stringify({ success: status < 400, result }), {
    status,
  });
}

test("does not overwrite an existing private config key", async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return response([{ name: "CONFIG_KEY", type: "secret_text" }]);
  };
  assert.equal(
    await ensureConfigKey({
      env,
      fetcher,
      random: () => {
        throw new Error("must not generate");
      },
    }),
    "existing",
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.method, "GET");
});

test("stores a generated key only in the Cloudflare secret API", async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1
      ? response([])
      : response({ name: "CONFIG_KEY", type: "secret_text" });
  };
  assert.equal(
    await ensureConfigKey({ env, fetcher, random: () => generated }),
    "created",
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.method, "PUT");
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    name: "CONFIG_KEY",
    text: generated,
    type: "secret_text",
  });
  assert.equal(
    calls[1].url,
    "https://api.cloudflare.com/client/v4/accounts/test-account/workers/scripts/sylvie-private/secrets",
  );
  assert.equal(calls[1].options.headers.Authorization, "Bearer test-token");
});

test("fails closed without a valid generated key", async () => {
  await assert.rejects(
    () =>
      ensureConfigKey({
        env,
        fetcher: async () => response([]),
        random: () => "short",
      }),
    /Invalid generated config key/,
  );
});

test("reports only capability booleans and never private provider data", async () => {
  const fetcher = async (url) => {
    if (url.endsWith("/access/apps")) return response([{ name: "private" }]);
    if (url.endsWith("/access/identity_providers"))
      return response([{ type: "cloudflare", id: "private-id" }]);
    if (url.endsWith("/workers/workers"))
      return response([{ name: "sylvie-private", id: "private-worker-id" }]);
    throw new Error("unexpected path");
  };
  assert.deepEqual(await accessCapabilities({ env, fetcher }), {
    accessApps: true,
    identityProviders: true,
    cloudflareIdentity: true,
    workerIdAvailable: true,
  });
});
