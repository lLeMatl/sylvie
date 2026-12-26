import {
  ID_PATTERN,
  NONCE_PATTERN,
  UUID_PATTERN,
  validateSettings,
  validUpstreamUrl,
} from "../src/shared/config";
import type { AdminStats, VerificationResult } from "../src/shared/types";
import type { DbConfig, Env } from "./types";
import { deriveUuid, randomHex } from "./security";

const ERRORS = new Set([
  "TLS_FAILED",
  "WEBSOCKET_FAILED",
  "VLESS_AUTH_FAILED",
  "EGRESS_FAILED",
  "TIMEOUT",
  "CLIENT_START_FAILED",
  "VERIFICATION_FAILED",
  "DISABLE_FAILED",
  "UPSTREAM_REJECTED",
]);

export function upstreamConfigured(env: Env): boolean {
  return Boolean(
    validUpstreamUrl(env.UPSTREAM_URL, env.ENVIRONMENT === "development") &&
      env.UPSTREAM_TOKEN &&
      env.UPSTREAM_TOKEN.length >= 32 &&
      env.CONFIG_KEY &&
      env.CONFIG_KEY.length >= 32 &&
      settings(env),
  );
}

export function settings(env: Env) {
  return validateSettings(
    env.XRAY_PUBLIC_HOST,
    env.XRAY_PORT ?? "443",
    env.XRAY_PATH ?? "/sylvie",
  );
}

async function request(
  env: Env,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<Response> {
  const origin = validUpstreamUrl(
    env.UPSTREAM_URL,
    env.ENVIRONMENT === "development",
  );
  if (!origin || !env.UPSTREAM_TOKEN || env.UPSTREAM_TOKEN.length < 32)
    throw new Error("UPSTREAM_NOT_CONFIGURED");
  try {
    return await fetch(`${origin}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${env.UPSTREAM_TOKEN}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
    });
  } catch (error) {
    throw new Error(
      error instanceof Error && error.name === "TimeoutError"
        ? "TIMEOUT"
        : "UPSTREAM_UNREACHABLE",
    );
  }
}

export function validVerification(
  value: unknown,
  nonce: string,
): value is VerificationResult {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<VerificationResult>;
  return (
    v.nonce === nonce &&
    v.ok === true &&
    v.checks?.websocket === true &&
    v.checks?.vless === true &&
    v.checks?.egress === true &&
    v.httpStatus === 200 &&
    v.matched === true
  );
}

export async function verifyConfig(
  env: Env,
  row: DbConfig,
): Promise<{ ok: true } | { ok: false; code: string }> {
  if (!upstreamConfigured(env) || !env.CONFIG_KEY)
    return { ok: false, code: "UPSTREAM_NOT_CONFIGURED" };
  const uuid = await deriveUuid(env.CONFIG_KEY, row.salt),
    nonce = randomHex(48);
  if (
    !UUID_PATTERN.test(uuid) ||
    !ID_PATTERN.test(row.id) ||
    !NONCE_PATTERN.test(nonce)
  )
    return { ok: false, code: "INVALID_RESPONSE" };
  try {
    const response = await request(env, "/v1/configs", "POST", {
      id: row.id,
      uuid,
      nonce,
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403)
        return { ok: false, code: "UPSTREAM_REJECTED" };
      if (response.status === 504) return { ok: false, code: "TIMEOUT" };
      let code = "VERIFICATION_FAILED";
      try {
        const body = (await response.json()) as { error?: string };
        if (body.error && ERRORS.has(body.error)) code = body.error;
      } catch {
        /* invalid body */
      }
      return { ok: false, code };
    }
    const body = await response.json().catch(() => null);
    return validVerification(body, nonce)
      ? { ok: true }
      : { ok: false, code: "INVALID_RESPONSE" };
  } catch (error) {
    return {
      ok: false,
      code:
        error instanceof Error && error.message === "TIMEOUT"
          ? "TIMEOUT"
          : "UPSTREAM_UNREACHABLE",
    };
  }
}

export async function disableConfig(env: Env, row: DbConfig): Promise<boolean> {
  if (!upstreamConfigured(env)) return false;
  try {
    const response = await request(env, `/v1/configs/${row.id}`, "DELETE");
    if (!response.ok) return false;
    const body = (await response.json().catch(() => null)) as {
      removed?: boolean;
    } | null;
    return body?.removed === true;
  } catch {
    return false;
  }
}

export async function nodeStats(
  env: Env,
): Promise<Pick<AdminStats, "upstream" | "resources">> {
  if (!upstreamConfigured(env))
    return { upstream: "not_configured", resources: null };
  try {
    const response = await request(env, "/v1/stats");
    if (!response.ok) return { upstream: "offline", resources: null };
    const body = (await response.json()) as {
      memoryUsedPercent?: unknown;
      loadPercent?: unknown;
      uptime?: unknown;
      xrayUptime?: unknown;
    };
    if (
      typeof body.memoryUsedPercent !== "number" ||
      typeof body.loadPercent !== "number" ||
      typeof body.uptime !== "number"
    )
      return { upstream: "offline", resources: null };
    return {
      upstream: "online",
      resources: {
        memoryUsedPercent: Math.max(0, Math.min(100, body.memoryUsedPercent)),
        loadPercent: Math.max(0, Math.min(100, body.loadPercent)),
        uptime: Math.max(0, body.uptime),
        xrayUptime:
          typeof body.xrayUptime === "number" ? body.xrayUptime : null,
      },
    };
  } catch {
    return { upstream: "offline", resources: null };
  }
}
