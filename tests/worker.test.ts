import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { applyD1Migrations, env, fetchMock, SELF } from "cloudflare:test";
import worker from "../worker";
import type { Env } from "../worker/types";

const admin = "test-admin-token-not-for-production-123456";
const origin = "https://sylvie.example.com";
const headers = { "content-type": "application/json", origin };

async function login() {
  const response = await SELF.fetch(`${origin}/api/login`, {
    method: "POST",
    headers,
    body: JSON.stringify({ token: admin }),
  });
  expect(response.status).toBe(200);
  return response.headers.get("set-cookie")!.split(";")[0];
}
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  cookie?: string,
) {
  return SELF.fetch(`${origin}${path}`, {
    method,
    headers: { ...headers, ...(cookie ? { cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM configs"),
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM rate_limits"),
    env.DB.prepare("DELETE FROM audit"),
  ]);
});

describe("private Worker API", () => {
  it("returns public health without credentials or upstream host", async () => {
    const response = await request("/api/health");
    const body = (await response.json()) as Record<string, unknown>;
    expect(response.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.configured).toBe(false);
    expect(body.adminConfigured).toBe(true);
    expect(body).not.toHaveProperty("uuid");
    expect(body).not.toHaveProperty("host");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("rejects unauthenticated access and cross-origin login", async () => {
    expect((await request("/api/admin/configs")).status).toBe(401);
    const response = await SELF.fetch(`${origin}/api/login`, {
      method: "POST",
      headers: { ...headers, origin: "https://attacker.example" },
      body: JSON.stringify({ token: admin }),
    });
    expect(response.status).toBe(403);
  });
  it("issues only a hashed, HttpOnly, Secure session and logs out", async () => {
    const response = await SELF.fetch(`${origin}/api/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ token: admin }),
    });
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).not.toContain(admin);
    const row = await env.DB.prepare("SELECT token_hash FROM sessions").first<{
      token_hash: string;
    }>();
    expect(row?.token_hash).toHaveLength(64);
    expect(row?.token_hash).not.toBe(cookie.split("=")[1].split(";")[0]);
    expect(
      (await request("/api/admin/me", "GET", undefined, cookie.split(";")[0]))
        .status,
    ).toBe(200);
    expect(
      (await request("/api/logout", "POST", {}, cookie.split(";")[0])).status,
    ).toBe(200);
    expect(
      (await request("/api/admin/me", "GET", undefined, cookie.split(";")[0]))
        .status,
    ).toBe(401);
  });
  it("rate limits failed logins without exposing secrets", async () => {
    for (let index = 0; index < 5; index++)
      expect(
        (await request("/api/login", "POST", { token: "wrong" })).status,
      ).toBe(401);
    const response = await request("/api/login", "POST", { token: "wrong" });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBeTruthy();
    expect(await response.text()).not.toContain(admin);
  });
  it("fails closed when upstream is absent and never returns a fabricated active config", async () => {
    const cookie = await login();
    const response = await request(
      "/api/admin/configs",
      "POST",
      { label: "خصوصی", count: 1 },
      cookie,
    );
    expect(response.status).toBe(503);
    expect(await response.text()).toContain("UPSTREAM_NOT_CONFIGURED");
    const list = await request("/api/admin/configs", "GET", undefined, cookie);
    expect(((await list.json()) as { configs: unknown[] }).configs).toEqual([]);
  });
  it("reveals secrets only after a nonce-bound verified response and hides them after disable", async () => {
    const configured: Env = {
      DB: env.DB,
      ASSETS: env.ASSETS,
      ADMIN_TOKEN: admin,
      CONFIG_KEY: "test-config-key-not-for-production-123456",
      UPSTREAM_TOKEN: "test-upstream-token-not-for-production-123456",
      UPSTREAM_URL: "https://control.example.com",
      XRAY_PUBLIC_HOST: "edge.example.com",
      XRAY_PORT: "443",
      XRAY_PATH: "/sylvie",
      ENVIRONMENT: "development",
    };
    fetchMock.activate();
    fetchMock.disableNetConnect();
    fetchMock
      .get("https://control.example.com")
      .intercept({ path: "/v1/configs", method: "POST" })
      .reply(200, (options) => {
        const body = JSON.parse(String(options.body)) as { nonce: string };
        return {
          ok: true,
          nonce: body.nonce,
          checks: { websocket: true, vless: true, egress: true },
          httpStatus: 200,
          matched: true,
        };
      });
    fetchMock
      .get("https://control.example.com")
      .intercept({ path: /^\/v1\/configs\/[0-9a-f]{32}$/, method: "DELETE" })
      .reply(200, { removed: true });
    const direct = (
      path: string,
      method = "GET",
      body?: unknown,
      cookie?: string,
    ) =>
      worker.fetch(
        new Request(`${origin}${path}`, {
          method,
          headers: { ...headers, ...(cookie ? { cookie } : {}) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        configured,
      );
    const loginResponse = await direct("/api/login", "POST", { token: admin });
    const cookie = loginResponse.headers.get("set-cookie")!.split(";")[0];
    const generated = await direct(
      "/api/admin/configs",
      "POST",
      { label: "خصوصی", count: 1 },
      cookie,
    );
    expect(generated.status).toBe(201);
    const { configs } = (await generated.json()) as {
      configs: { id: string; status: string }[];
    };
    expect(configs[0].status).toBe("active");
    const list = await direct("/api/admin/configs", "GET", undefined, cookie);
    const listed = (await list.json()) as {
      configs: Record<string, unknown>[];
    };
    expect(listed.configs[0]).not.toHaveProperty("uuid");
    expect(listed.configs[0]).not.toHaveProperty("salt");
    const secret = await direct(
      `/api/admin/configs/${configs[0].id}/secret`,
      "GET",
      undefined,
      cookie,
    );
    expect(secret.status).toBe(200);
    const data = (await secret.json()) as {
      uuid: string;
      link: string;
      json: string;
    };
    expect(data.uuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(data.link).toContain("vless://");
    expect(data.json).toContain("vless");
    expect(
      (
        await direct(
          `/api/admin/configs/${configs[0].id}`,
          "PATCH",
          { disabled: true },
          cookie,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await direct(
          `/api/admin/configs/${configs[0].id}/secret`,
          "GET",
          undefined,
          cookie,
        )
      ).status,
    ).toBe(409);
    fetchMock.deactivate();
  });
  it("does not expose stale secrets or raw UUIDs in the list", async () => {
    const cookie = await login();
    const id = "a".repeat(32);
    await env.DB.prepare(
      "INSERT INTO configs (id,salt,label,status,created_at,updated_at,verified_at) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(
        id,
        "b".repeat(64),
        "خصوصی",
        "active",
        Date.now(),
        Date.now(),
        Date.now() - 31 * 60 * 1000,
      )
      .run();
    const list = await request("/api/admin/configs", "GET", undefined, cookie);
    const data = (await list.json()) as { configs: Record<string, unknown>[] };
    expect(data.configs[0]).not.toHaveProperty("uuid");
    expect(data.configs[0]).not.toHaveProperty("salt");
    expect(
      (
        await request(
          `/api/admin/configs/${id}/secret`,
          "GET",
          undefined,
          cookie,
        )
      ).status,
    ).toBe(409);
  });
});

declare module "cloudflare:test" {
  interface ProvidedEnv extends Env {
    TEST_MIGRATIONS: import("@cloudflare/vitest-pool-workers/config").D1Migration[];
  }
}
