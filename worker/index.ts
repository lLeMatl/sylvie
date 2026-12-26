import {
  FRESH_MS,
  ID_PATTERN,
  MAX_BATCH,
  makeVlessLink,
  makeXrayConfig,
  validateLabel,
} from "../src/shared/config";
import type { ApiError, ConfigRecord } from "../src/shared/types";
import type { Env } from "./types";
import {
  authenticated,
  audit,
  auditList,
  cleanup,
  createSession,
  deleteSession,
  getConfig,
  insertConfig,
  limit,
  listConfigs,
  record,
  updateConfig,
} from "./store";
import {
  constantEqual,
  cookie,
  deriveUuid,
  originAllowed,
  readJson,
  securityHeaders,
} from "./security";
import {
  disableConfig,
  nodeStats,
  settings,
  upstreamConfigured,
  verifyConfig,
} from "./upstream";

function json(
  env: Env,
  data: unknown,
  status = 200,
  extra?: Record<string, string>,
): Response {
  const headers = securityHeaders(env, true);
  for (const [key, value] of Object.entries(extra ?? {}))
    headers.set(key, value);
  return new Response(JSON.stringify(data), { status, headers });
}

async function discard(request: Request): Promise<void> {
  if (!request.body) return;
  const reader = request.body.getReader();
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        break;
      }
    }
  } catch {
    /* body already closed */
  }
}

function error(
  env: Env,
  code: string,
  message: string,
  status: number,
  retryAfter?: number,
): Response {
  const body: ApiError = {
    error: message,
    code,
    ...(retryAfter ? { retryAfter } : {}),
  };
  return json(
    env,
    body,
    status,
    retryAfter ? { "Retry-After": String(retryAfter) } : undefined,
  );
}

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url),
    path = url.pathname,
    method = request.method;
  if (!path.startsWith("/api/")) {
    if (method !== "GET" && method !== "HEAD")
      return new Response("Method Not Allowed", {
        status: 405,
        headers: securityHeaders(env),
      });
    const asset = await env.ASSETS.fetch(request);
    const headers = new Headers(asset.headers);
    for (const [key, value] of securityHeaders(env))
      if (
        key !== "Cache-Control" ||
        asset.headers.get("content-type")?.includes("text/html")
      )
        headers.set(key, value);
    return new Response(asset.body, { status: asset.status, headers });
  }
  if (path === "/api/health" && method === "GET")
    return json(env, {
      service: "sylvie",
      status: "ok",
      configured: upstreamConfigured(env),
      adminConfigured: Boolean(env.ADMIN_TOKEN && env.ADMIN_TOKEN.length >= 32),
      version: "1.0.0",
    });
  if (path === "/api/login" && method === "POST") {
    if (!originAllowed(request)) {
      await discard(request);
      return error(env, "ORIGIN_REJECTED", "درخواست از مبدا غیرمجاز است.", 403);
    }
    if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32) {
      await discard(request);
      return error(
        env,
        "ADMIN_NOT_CONFIGURED",
        "ورود مدیر هنوز پیکربندی نشده است.",
        503,
      );
    }
    const retry = await limit(env, request, "login", 5, 15 * 60 * 1000);
    if (retry !== null) {
      await discard(request);
      return error(
        env,
        "RATE_LIMITED",
        "تلاش‌های زیاد؛ کمی بعد دوباره امتحان کنید.",
        429,
        retry,
      );
    }
    let data: unknown;
    try {
      data = await readJson(request);
    } catch {
      return error(env, "INVALID_INPUT", "ورودی معتبر نیست.", 400);
    }
    if (
      !data ||
      typeof data !== "object" ||
      typeof (data as { token?: unknown }).token !== "string" ||
      (data as { token: string }).token.length > 256 ||
      !(await constantEqual((data as { token: string }).token, env.ADMIN_TOKEN))
    )
      return error(env, "INVALID_TOKEN", "توکن ورود نادرست است.", 401);
    const session = await createSession(env);
    await audit(env, "login");
    return json(env, { authenticated: true }, 200, {
      "Set-Cookie": cookie(session, url.protocol === "https:"),
    });
  }
  if (path === "/api/logout" && method === "POST") {
    if (!originAllowed(request)) {
      await discard(request);
      return error(env, "ORIGIN_REJECTED", "درخواست از مبدا غیرمجاز است.", 403);
    }
    await discard(request);
    await deleteSession(env, request);
    return json(env, { authenticated: false }, 200, {
      "Set-Cookie": cookie("", url.protocol === "https:", 0),
    });
  }
  if (!path.startsWith("/api/admin/"))
    return error(env, "NOT_FOUND", "مسیر پیدا نشد.", 404);
  if (!(await authenticated(env, request))) {
    await discard(request);
    return error(env, "UNAUTHORIZED", "ابتدا وارد پنل مدیر شوید.", 401);
  }
  if (!["GET", "HEAD"].includes(method) && !originAllowed(request)) {
    await discard(request);
    return error(env, "ORIGIN_REJECTED", "درخواست از مبدا غیرمجاز است.", 403);
  }
  if (path === "/api/admin/me" && method === "GET")
    return json(env, { authenticated: true });
  if (path === "/api/admin/configs" && method === "GET")
    return json(env, { configs: await listConfigs(env) });
  if (path === "/api/admin/audit" && method === "GET")
    return json(env, { events: await auditList(env) });
  if (path === "/api/admin/stats" && method === "GET") {
    const counts = await env.DB.prepare(
      "SELECT COUNT(*) AS total, COALESCE(SUM(status='active' AND verified_at >= ?),0) AS active, COALESCE(SUM(status='disabled'),0) AS disabled, COALESCE(SUM(status IN ('error','disable_failed')),0) AS errors FROM configs",
    )
      .bind(Date.now() - FRESH_MS)
      .first<{
        total: number;
        active: number;
        disabled: number;
        errors: number;
      }>();
    return json(env, {
      ...(counts ?? { total: 0, active: 0, disabled: 0, errors: 0 }),
      ...(await nodeStats(env)),
    });
  }
  if (path === "/api/admin/configs" && method === "POST") {
    const retry = await limit(env, request, "generate", 10, 60 * 60 * 1000);
    if (retry !== null) {
      await discard(request);
      return error(
        env,
        "RATE_LIMITED",
        "محدودیت ساخت کانفیگ؛ بعداً تلاش کنید.",
        429,
        retry,
      );
    }
    if (!upstreamConfigured(env)) {
      await discard(request);
      return error(
        env,
        "UPSTREAM_NOT_CONFIGURED",
        "سرور مستقل یا کلید ساخت کانفیگ پیکربندی نشده است.",
        503,
      );
    }
    let data: unknown;
    try {
      data = await readJson(request);
    } catch {
      return error(env, "INVALID_INPUT", "ورودی معتبر نیست.", 400);
    }
    if (!data || typeof data !== "object")
      return error(env, "INVALID_INPUT", "ورودی معتبر نیست.", 400);
    const { label: rawLabel, count = 1 } = data as {
      label?: unknown;
      count?: unknown;
    };
    const label = validateLabel(rawLabel);
    if (
      !label ||
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > MAX_BATCH
    )
      return error(
        env,
        "INVALID_INPUT",
        `نام معتبر و تعداد بین ۱ تا ${MAX_BATCH} وارد کنید.`,
        400,
      );
    const results: ConfigRecord[] = [];
    for (let i = 0; i < count; i++) {
      const row = await insertConfig(
        env,
        count === 1 ? label : `${label} ${i + 1}`,
      );
      const verification = await verifyConfig(env, row);
      if (verification.ok) {
        await updateConfig(env, row.id, "active", null, Date.now());
        await audit(env, "created_verified", row.id);
      } else {
        await updateConfig(env, row.id, "error", verification.code);
        await audit(env, "verification_failed", row.id);
        await disableConfig(env, row);
      }
      const updated = await getConfig(env, row.id);
      if (updated) results.push(record(updated));
    }
    return json(env, { configs: results }, 201);
  }
  const match = path.match(
    /^\/api\/admin\/configs\/([0-9a-f]{32})(?:\/(secret|verify))?$/i,
  );
  if (match) {
    const [, id, action] = match;
    if (!ID_PATTERN.test(id))
      return error(env, "INVALID_ID", "شناسه معتبر نیست.", 400);
    const row = await getConfig(env, id);
    if (!row) return error(env, "NOT_FOUND", "کانفیگ پیدا نشد.", 404);
    if (action === "secret" && method === "GET") {
      if (
        row.status !== "active" ||
        !row.verified_at ||
        Date.now() - row.verified_at > FRESH_MS
      )
        return error(
          env,
          "NOT_ACTIVE",
          "این کانفیگ تأیید تازه ندارد؛ ابتدا تست واقعی انجام دهید.",
          409,
        );
      const configSettings = settings(env);
      if (!env.CONFIG_KEY || env.CONFIG_KEY.length < 32 || !configSettings)
        return error(
          env,
          "UPSTREAM_NOT_CONFIGURED",
          "تنظیمات کانفیگ موجود نیست.",
          503,
        );
      const uuid = await deriveUuid(env.CONFIG_KEY, row.salt);
      return json(env, {
        uuid,
        link: makeVlessLink(uuid, row.label, configSettings),
        json: JSON.stringify(
          makeXrayConfig(uuid, configSettings, row.label),
          null,
          2,
        ),
        verifiedAt: row.verified_at,
      });
    }
    if (action === "verify" && method === "POST") {
      if (row.status === "disabled" || row.status === "disable_failed") {
        await discard(request);
        return error(env, "DISABLED", "این کانفیگ غیرفعال است.", 409);
      }
      const retry = await limit(env, request, "verify", 20, 60 * 60 * 1000);
      if (retry !== null) {
        await discard(request);
        return error(
          env,
          "RATE_LIMITED",
          "محدودیت تست؛ بعداً تلاش کنید.",
          429,
          retry,
        );
      }
      const verification = await verifyConfig(env, row);
      if (verification.ok) {
        await updateConfig(env, id, "active", null, Date.now());
        await audit(env, "verified", id);
      } else {
        await updateConfig(env, id, "error", verification.code);
        await audit(env, "verification_failed", id);
      }
      const updated = await getConfig(env, id);
      return json(env, {
        config: updated ? record(updated) : null,
        verified: verification.ok,
        ...(verification.ok ? {} : { code: verification.code }),
      });
    }
    if (!action && method === "PATCH") {
      let data: unknown;
      try {
        data = await readJson(request);
      } catch {
        return error(env, "INVALID_INPUT", "ورودی معتبر نیست.", 400);
      }
      if (
        !data ||
        typeof data !== "object" ||
        (data as { disabled?: unknown }).disabled !== true
      )
        return error(env, "INVALID_INPUT", "فقط غیرفعال‌سازی مجاز است.", 400);
      const removed = await disableConfig(env, row);
      await updateConfig(
        env,
        id,
        removed ? "disabled" : "disable_failed",
        removed ? null : "DISABLE_FAILED",
      );
      await audit(env, removed ? "disabled" : "disable_failed", id);
      const updated = await getConfig(env, id);
      return json(
        env,
        { config: updated ? record(updated) : null, removed },
        removed ? 200 : 502,
      );
    }
  }
  return error(env, "NOT_FOUND", "مسیر پیدا نشد.", 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch {
      return error(
        env,
        "INTERNAL_ERROR",
        "خطای داخلی؛ جزئیات حساس ثبت یا نمایش داده نمی‌شود.",
        500,
      );
    }
  },
  async scheduled(
    _event: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(
      (async () => {
        await cleanup(env);
        if (!upstreamConfigured(env)) return;
        const rows = await env.DB.prepare(
          "SELECT * FROM configs WHERE status IN ('active','error') ORDER BY COALESCE(verified_at,0) ASC LIMIT 8",
        ).all<import("./types").DbConfig>();
        for (const row of rows.results) {
          if (
            row.status === "active" &&
            row.verified_at &&
            Date.now() - row.verified_at < 14 * 60 * 1000
          )
            continue;
          const result = await verifyConfig(env, row);
          if (result.ok)
            await updateConfig(env, row.id, "active", null, Date.now());
          else await updateConfig(env, row.id, "error", result.code);
        }
      })(),
    );
  },
};
