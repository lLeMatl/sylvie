--69466d001de338227a01c9f26bc4af95a9cfb89c0d33389047b63e6ee551
Content-Disposition: form-data; name="index.js"

var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/shared/config.ts
var UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
var ID_PATTERN = /^[0-9a-f]{32}$/i;
var NONCE_PATTERN = /^[0-9a-f]{32,64}$/i;
var MAX_BATCH = 5;
var FRESH_MS = 30 * 60 * 1e3;
function validateLabel(input) {
  if (typeof input !== "string") return null;
  const label = input.trim().normalize("NFC");
  if (!label || [...label].length > 40 || /[\u0000-\u001f\u007f<>]/.test(label))
    return null;
  return label;
}
__name(validateLabel, "validateLabel");
function validHost(host) {
  if (typeof host !== "string" || host.length > 253) return false;
  const parts = host.split(".");
  return parts.length >= 2 && parts.every(
    (part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)
  ) && /^[a-z]{2,63}$/i.test(parts.at(-1) ?? "") && !/^(localhost|test|invalid|local|internal)$/i.test(parts.at(-1) ?? "");
}
__name(validHost, "validHost");
function validateSettings(host, port, path) {
  if (!validHost(host)) return null;
  const numericPort = typeof port === "number" ? port : typeof port === "string" && /^\d{1,5}$/.test(port) ? Number(port) : NaN;
  if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535)
    return null;
  if (typeof path !== "string" || !path.startsWith("/") || path.length > 200 || /[\s#?\\]/.test(path) || /%(?![a-fA-F0-9]{2})/.test(path))
    return null;
  return { host, port: numericPort, path };
}
__name(validateSettings, "validateSettings");
function makeVlessLink(uuid, label, settings2) {
  if (!UUID_PATTERN.test(uuid)) throw new Error("INVALID_UUID");
  const params = new URLSearchParams({
    encryption: "none",
    security: "tls",
    type: "ws",
    host: settings2.host,
    path: settings2.path,
    sni: settings2.host
  });
  return `vless://${uuid}@${settings2.host}:${settings2.port}?${params.toString()}#${encodeURIComponent(label)}`;
}
__name(makeVlessLink, "makeVlessLink");
function makeXrayConfig(uuid, settings2, label = "Sylvie", socksPort) {
  if (!UUID_PATTERN.test(uuid)) throw new Error("INVALID_UUID");
  return {
    log: { loglevel: "warning" },
    inbounds: [
      {
        tag: "socks-in",
        listen: "127.0.0.1",
        port: socksPort ?? 10808,
        protocol: "socks",
        settings: { auth: "noauth", udp: false }
      }
    ],
    outbounds: [
      {
        tag: "proxy",
        protocol: "vless",
        settings: {
          vnext: [
            {
              address: settings2.host,
              port: settings2.port,
              users: [{ id: uuid, encryption: "none", level: 0 }]
            }
          ]
        },
        streamSettings: {
          network: "ws",
          security: "tls",
          tlsSettings: { serverName: settings2.host, allowInsecure: false },
          wsSettings: { path: settings2.path, host: settings2.host }
        }
      },
      { tag: "direct", protocol: "freedom", settings: {} }
    ],
    routing: {
      domainStrategy: "AsIs",
      rules: [{ type: "field", outboundTag: "proxy", network: "tcp,udp" }]
    },
    remarks: label
  };
}
__name(makeXrayConfig, "makeXrayConfig");
function validUpstreamUrl(value, development = false) {
  if (typeof value !== "string" || value.length > 500) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/" && url.pathname !== "")
      return null;
    if (url.protocol === "https:" && validHost(url.hostname)) return url.origin;
    if (development && url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost"))
      return url.origin;
  } catch {
  }
  return null;
}
__name(validUpstreamUrl, "validUpstreamUrl");

// worker/security.ts
var SESSION_COOKIE = "sylvie_session";
var SESSION_MS = 8 * 60 * 60 * 1e3;
var encoder = new TextEncoder();
function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    ""
  );
}
__name(hex, "hex");
function randomHex(length = 32) {
  return hex(crypto.getRandomValues(new Uint8Array(length / 2)));
}
__name(randomHex, "randomHex");
async function sha256(value) {
  return hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value))
    )
  );
}
__name(sha256, "sha256");
async function hmac(key, message) {
  const imported = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return hex(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", imported, encoder.encode(message))
    )
  );
}
__name(hmac, "hmac");
async function constantEqual(a, b) {
  const left = await sha256(a), right = await sha256(b);
  let diff = 0;
  for (let i = 0; i < left.length; i++)
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}
__name(constantEqual, "constantEqual");
async function deriveUuid(key, salt) {
  const hash = await hmac(key, `sylvie:vless:v1:${salt}`);
  const bytes = hash.slice(0, 32).split("");
  bytes[12] = "4";
  bytes[16] = "89ab"[parseInt(bytes[16], 16) & 3];
  const value = bytes.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}
__name(deriveUuid, "deriveUuid");
function cookieValue(request2, name = SESSION_COOKIE) {
  const value = request2.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return value ? value.slice(name.length + 1) : null;
}
__name(cookieValue, "cookieValue");
function cookie(token, secure, maxAge = SESSION_MS / 1e3) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}
__name(cookie, "cookie");
function originAllowed(request2) {
  const origin = request2.headers.get("origin");
  if (origin && origin !== new URL(request2.url).origin) return false;
  return request2.headers.get("sec-fetch-site") !== "cross-site";
}
__name(originAllowed, "originAllowed");
async function readJson(request2) {
  if (!request2.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    throw new Error("INVALID_CONTENT_TYPE");
  const length = Number(request2.headers.get("content-length") ?? 0);
  if (length > 4096) throw new Error("BODY_TOO_LARGE");
  const raw = await request2.text();
  if (raw.length > 4096) throw new Error("BODY_TOO_LARGE");
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("INVALID_JSON");
  }
}
__name(readJson, "readJson");
function securityHeaders(env, api = false) {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Resource-Policy": "same-origin"
  });
  if (api) headers.set("Content-Type", "application/json; charset=utf-8");
  if (env.ENVIRONMENT === "production")
    headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
    );
  return headers;
}
__name(securityHeaders, "securityHeaders");
function ipBucket(request2) {
  return request2.headers.get("cf-connecting-ip") || request2.headers.get("x-real-ip") || "local";
}
__name(ipBucket, "ipBucket");

// worker/store.ts
function record(row) {
  return {
    id: row.id,
    label: row.label,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    verifiedAt: row.verified_at,
    lastError: row.last_error
  };
}
__name(record, "record");
async function getConfig(env, id) {
  return env.DB.prepare("SELECT * FROM configs WHERE id = ?").bind(id).first();
}
__name(getConfig, "getConfig");
async function listConfigs(env) {
  const rows = await env.DB.prepare(
    "SELECT * FROM configs ORDER BY created_at DESC LIMIT 200"
  ).all();
  return rows.results.map(record);
}
__name(listConfigs, "listConfigs");
async function insertConfig(env, label) {
  const id = randomHex(), salt = randomHex(64), now = Date.now();
  await env.DB.prepare(
    "INSERT INTO configs (id,salt,label,status,created_at,updated_at) VALUES (?,?,?,?,?,?)"
  ).bind(id, salt, label, "pending", now, now).run();
  return {
    id,
    salt,
    label,
    status: "pending",
    created_at: now,
    updated_at: now,
    verified_at: null,
    last_error: null
  };
}
__name(insertConfig, "insertConfig");
async function updateConfig(env, id, status, error2 = null, verifiedAt) {
  await env.DB.prepare(
    "UPDATE configs SET status=?, last_error=?, updated_at=?, verified_at=COALESCE(?,verified_at) WHERE id=?"
  ).bind(status, error2, Date.now(), verifiedAt ?? null, id).run();
}
__name(updateConfig, "updateConfig");
async function audit(env, action, id = null) {
  await env.DB.prepare(
    "INSERT INTO audit (action,config_id,created_at) VALUES (?,?,?)"
  ).bind(action, id, Date.now()).run();
}
__name(audit, "audit");
async function auditList(env) {
  const rows = await env.DB.prepare(
    "SELECT id,action,config_id,created_at FROM audit ORDER BY created_at DESC,id DESC LIMIT 30"
  ).all();
  return rows.results.map((row) => ({
    id: row.id,
    action: row.action,
    configId: row.config_id,
    createdAt: row.created_at
  }));
}
__name(auditList, "auditList");
async function sessionHash(env, token) {
  return env.ADMIN_TOKEN ? hmac(env.ADMIN_TOKEN, `session:${token}`) : sha256(token);
}
__name(sessionHash, "sessionHash");
async function createSession(env) {
  const token = randomHex(64), now = Date.now();
  await env.DB.prepare(
    "INSERT INTO sessions (token_hash,expires_at,created_at) VALUES (?,?,?)"
  ).bind(await sessionHash(env, token), now + SESSION_MS, now).run();
  return token;
}
__name(createSession, "createSession");
async function authenticated(env, request2) {
  if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32) return false;
  const token = cookieValue(request2);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return false;
  const session = await env.DB.prepare(
    "SELECT token_hash,expires_at FROM sessions WHERE token_hash=?"
  ).bind(await sessionHash(env, token)).first();
  return Boolean(session && session.expires_at > Date.now());
}
__name(authenticated, "authenticated");
async function deleteSession(env, request2) {
  const token = cookieValue(request2);
  if (token && /^[0-9a-f]{64}$/.test(token))
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sessionHash(env, token)).run();
}
__name(deleteSession, "deleteSession");
async function limit(env, request2, scope, max, windowMs) {
  if (!env.ADMIN_TOKEN) return 0;
  const key = await hmac(env.ADMIN_TOKEN, `rate:${scope}:${ipBucket(request2)}`);
  const now = Date.now();
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits (bucket,count,reset_at) VALUES (?,?,?) ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count+1 END, reset_at=CASE WHEN rate_limits.reset_at <= ? THEN ? ELSE rate_limits.reset_at END RETURNING count,reset_at"
  ).bind(key, 1, now + windowMs, now, now, now + windowMs).first();
  if (row && row.count > max)
    return Math.max(1, Math.ceil((row.reset_at - now) / 1e3));
  return null;
}
__name(limit, "limit");
async function cleanup(env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    env.DB.prepare("DELETE FROM rate_limits WHERE reset_at < ?").bind(now),
    env.DB.prepare("DELETE FROM audit WHERE created_at < ?").bind(
      now - 30 * 24 * 60 * 60 * 1e3
    )
  ]);
}
__name(cleanup, "cleanup");

// worker/upstream.ts
var ERRORS = /* @__PURE__ */ new Set([
  "TLS_FAILED",
  "WEBSOCKET_FAILED",
  "VLESS_AUTH_FAILED",
  "EGRESS_FAILED",
  "TIMEOUT",
  "CLIENT_START_FAILED",
  "VERIFICATION_FAILED",
  "DISABLE_FAILED",
  "UPSTREAM_REJECTED"
]);
function upstreamConfigured(env) {
  return Boolean(
    validUpstreamUrl(env.UPSTREAM_URL, env.ENVIRONMENT === "development") && env.UPSTREAM_TOKEN && env.UPSTREAM_TOKEN.length >= 32 && env.CONFIG_KEY && env.CONFIG_KEY.length >= 32 && settings(env)
  );
}
__name(upstreamConfigured, "upstreamConfigured");
function settings(env) {
  return validateSettings(
    env.XRAY_PUBLIC_HOST,
    env.XRAY_PORT ?? "443",
    env.XRAY_PATH ?? "/sylvie"
  );
}
__name(settings, "settings");
async function request(env, path, method = "GET", body) {
  const origin = validUpstreamUrl(
    env.UPSTREAM_URL,
    env.ENVIRONMENT === "development"
  );
  if (!origin || !env.UPSTREAM_TOKEN || env.UPSTREAM_TOKEN.length < 32)
    throw new Error("UPSTREAM_NOT_CONFIGURED");
  try {
    return await fetch(`${origin}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${env.UPSTREAM_TOKEN}`,
        ...body ? { "content-type": "application/json" } : {}
      },
      body: body ? JSON.stringify(body) : void 0,
      redirect: "manual",
      signal: AbortSignal.timeout(12e3)
    });
  } catch (error2) {
    throw new Error(
      error2 instanceof Error && error2.name === "TimeoutError" ? "TIMEOUT" : "UPSTREAM_UNREACHABLE"
    );
  }
}
__name(request, "request");
function validVerification(value, nonce) {
  if (!value || typeof value !== "object") return false;
  const v = value;
  return v.nonce === nonce && v.ok === true && v.checks?.websocket === true && v.checks?.vless === true && v.checks?.egress === true && v.httpStatus === 200 && v.matched === true;
}
__name(validVerification, "validVerification");
async function verifyConfig(env, row) {
  if (!upstreamConfigured(env) || !env.CONFIG_KEY)
    return { ok: false, code: "UPSTREAM_NOT_CONFIGURED" };
  const uuid = await deriveUuid(env.CONFIG_KEY, row.salt), nonce = randomHex(48);
  if (!UUID_PATTERN.test(uuid) || !ID_PATTERN.test(row.id) || !NONCE_PATTERN.test(nonce))
    return { ok: false, code: "INVALID_RESPONSE" };
  try {
    const response = await request(env, "/v1/configs", "POST", {
      id: row.id,
      uuid,
      nonce
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403)
        return { ok: false, code: "UPSTREAM_REJECTED" };
      if (response.status === 504) return { ok: false, code: "TIMEOUT" };
      let code = "VERIFICATION_FAILED";
      try {
        const body2 = await response.json();
        if (body2.error && ERRORS.has(body2.error)) code = body2.error;
      } catch {
      }
      return { ok: false, code };
    }
    const body = await response.json().catch(() => null);
    return validVerification(body, nonce) ? { ok: true } : { ok: false, code: "INVALID_RESPONSE" };
  } catch (error2) {
    return {
      ok: false,
      code: error2 instanceof Error && error2.message === "TIMEOUT" ? "TIMEOUT" : "UPSTREAM_UNREACHABLE"
    };
  }
}
__name(verifyConfig, "verifyConfig");
async function disableConfig(env, row) {
  if (!upstreamConfigured(env)) return false;
  try {
    const response = await request(env, `/v1/configs/${row.id}`, "DELETE");
    if (!response.ok) return false;
    const body = await response.json().catch(() => null);
    return body?.removed === true;
  } catch {
    return false;
  }
}
__name(disableConfig, "disableConfig");
async function nodeStats(env) {
  if (!upstreamConfigured(env))
    return { upstream: "not_configured", resources: null };
  try {
    const response = await request(env, "/v1/stats");
    if (!response.ok) return { upstream: "offline", resources: null };
    const body = await response.json();
    if (typeof body.memoryUsedPercent !== "number" || typeof body.loadPercent !== "number" || typeof body.uptime !== "number")
      return { upstream: "offline", resources: null };
    return {
      upstream: "online",
      resources: {
        memoryUsedPercent: Math.max(0, Math.min(100, body.memoryUsedPercent)),
        loadPercent: Math.max(0, Math.min(100, body.loadPercent)),
        uptime: Math.max(0, body.uptime),
        xrayUptime: typeof body.xrayUptime === "number" ? body.xrayUptime : null
      }
    };
  } catch {
    return { upstream: "offline", resources: null };
  }
}
__name(nodeStats, "nodeStats");

// worker/index.ts
function json(env, data, status = 200, extra) {
  const headers = securityHeaders(env, true);
  for (const [key, value] of Object.entries(extra ?? {}))
    headers.set(key, value);
  return new Response(JSON.stringify(data), { status, headers });
}
__name(json, "json");
async function discard(request2) {
  if (!request2.body) return;
  const reader = request2.body.getReader();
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
  }
}
__name(discard, "discard");
function error(env, code, message, status, retryAfter) {
  const body = {
    error: message,
    code,
    ...retryAfter ? { retryAfter } : {}
  };
  return json(
    env,
    body,
    status,
    retryAfter ? { "Retry-After": String(retryAfter) } : void 0
  );
}
__name(error, "error");
async function handle(request2, env) {
  const url = new URL(request2.url), path = url.pathname, method = request2.method;
  if (!path.startsWith("/api/")) {
    if (method !== "GET" && method !== "HEAD")
      return new Response("Method Not Allowed", {
        status: 405,
        headers: securityHeaders(env)
      });
    const asset = await env.ASSETS.fetch(request2);
    const headers = new Headers(asset.headers);
    for (const [key, value] of securityHeaders(env))
      if (key !== "Cache-Control" || asset.headers.get("content-type")?.includes("text/html"))
        headers.set(key, value);
    return new Response(asset.body, { status: asset.status, headers });
  }
  if (path === "/api/health" && method === "GET")
    return json(env, {
      service: "sylvie",
      status: "ok",
      configured: upstreamConfigured(env),
      adminConfigured: Boolean(env.ADMIN_TOKEN && env.ADMIN_TOKEN.length >= 32),
      version: "1.0.0"
    });
  if (path === "/api/login" && method === "POST") {
    if (!originAllowed(request2)) {
      await discard(request2);
      return error(env, "ORIGIN_REJECTED", "\u062F\u0631\u062E\u0648\u0627\u0633\u062A \u0627\u0632 \u0645\u0628\u062F\u0627 \u063A\u06CC\u0631\u0645\u062C\u0627\u0632 \u0627\u0633\u062A.", 403);
    }
    if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32) {
      await discard(request2);
      return error(
        env,
        "ADMIN_NOT_CONFIGURED",
        "\u0648\u0631\u0648\u062F \u0645\u062F\u06CC\u0631 \u0647\u0646\u0648\u0632 \u067E\u06CC\u06A9\u0631\u0628\u0646\u062F\u06CC \u0646\u0634\u062F\u0647 \u0627\u0633\u062A.",
        503
      );
    }
    const retry = await limit(env, request2, "login", 5, 15 * 60 * 1e3);
    if (retry !== null) {
      await discard(request2);
      return error(
        env,
        "RATE_LIMITED",
        "\u062A\u0644\u0627\u0634\u200C\u0647\u0627\u06CC \u0632\u06CC\u0627\u062F\u061B \u06A9\u0645\u06CC \u0628\u0639\u062F \u062F\u0648\u0628\u0627\u0631\u0647 \u0627\u0645\u062A\u062D\u0627\u0646 \u06A9\u0646\u06CC\u062F.",
        429,
        retry
      );
    }
    let data;
    try {
      data = await readJson(request2);
    } catch {
      return error(env, "INVALID_INPUT", "\u0648\u0631\u0648\u062F\u06CC \u0645\u0639\u062A\u0628\u0631 \u0646\u06CC\u0633\u062A.", 400);
    }
    if (!data || typeof data !== "object" || typeof data.token !== "string" || data.token.length > 256 || !await constantEqual(data.token, env.ADMIN_TOKEN))
      return error(env, "INVALID_TOKEN", "\u062A\u0648\u06A9\u0646 \u0648\u0631\u0648\u062F \u0646\u0627\u062F\u0631\u0633\u062A \u0627\u0633\u062A.", 401);
    const session = await createSession(env);
    await audit(env, "login");
    return json(env, { authenticated: true }, 200, {
      "Set-Cookie": cookie(session, url.protocol === "https:")
    });
  }
  if (path === "/api/logout" && method === "POST") {
    if (!originAllowed(request2)) {
      await discard(request2);
      return error(env, "ORIGIN_REJECTED", "\u062F\u0631\u062E\u0648\u0627\u0633\u062A \u0627\u0632 \u0645\u0628\u062F\u0627 \u063A\u06CC\u0631\u0645\u062C\u0627\u0632 \u0627\u0633\u062A.", 403);
    }
    await discard(request2);
    await deleteSession(env, request2);
    return json(env, { authenticated: false }, 200, {
      "Set-Cookie": cookie("", url.protocol === "https:", 0)
    });
  }
  if (!path.startsWith("/api/admin/"))
    return error(env, "NOT_FOUND", "\u0645\u0633\u06CC\u0631 \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.", 404);
  if (!await authenticated(env, request2)) {
    await discard(request2);
    return error(env, "UNAUTHORIZED", "\u0627\u0628\u062A\u062F\u0627 \u0648\u0627\u0631\u062F \u067E\u0646\u0644 \u0645\u062F\u06CC\u0631 \u0634\u0648\u06CC\u062F.", 401);
  }
  if (!["GET", "HEAD"].includes(method) && !originAllowed(request2)) {
    await discard(request2);
    return error(env, "ORIGIN_REJECTED", "\u062F\u0631\u062E\u0648\u0627\u0633\u062A \u0627\u0632 \u0645\u0628\u062F\u0627 \u063A\u06CC\u0631\u0645\u062C\u0627\u0632 \u0627\u0633\u062A.", 403);
  }
  if (path === "/api/admin/me" && method === "GET")
    return json(env, { authenticated: true });
  if (path === "/api/admin/configs" && method === "GET")
    return json(env, { configs: await listConfigs(env) });
  if (path === "/api/admin/audit" && method === "GET")
    return json(env, { events: await auditList(env) });
  if (path === "/api/admin/stats" && method === "GET") {
    const counts = await env.DB.prepare(
      "SELECT COUNT(*) AS total, COALESCE(SUM(status='active' AND verified_at >= ?),0) AS active, COALESCE(SUM(status='disabled'),0) AS disabled, COALESCE(SUM(status IN ('error','disable_failed')),0) AS errors FROM configs"
    ).bind(Date.now() - FRESH_MS).first();
    return json(env, {
      ...counts ?? { total: 0, active: 0, disabled: 0, errors: 0 },
      ...await nodeStats(env)
    });
  }
  if (path === "/api/admin/configs" && method === "POST") {
    const retry = await limit(env, request2, "generate", 10, 60 * 60 * 1e3);
    if (retry !== null) {
      await discard(request2);
      return error(
        env,
        "RATE_LIMITED",
        "\u0645\u062D\u062F\u0648\u062F\u06CC\u062A \u0633\u0627\u062E\u062A \u06A9\u0627\u0646\u0641\u06CC\u06AF\u061B \u0628\u0639\u062F\u0627\u064B \u062A\u0644\u0627\u0634 \u06A9\u0646\u06CC\u062F.",
        429,
        retry
      );
    }
    if (!upstreamConfigured(env)) {
      await discard(request2);
      return error(
        env,
        "UPSTREAM_NOT_CONFIGURED",
        "\u0633\u0631\u0648\u0631 \u0645\u0633\u062A\u0642\u0644 \u06CC\u0627 \u06A9\u0644\u06CC\u062F \u0633\u0627\u062E\u062A \u06A9\u0627\u0646\u0641\u06CC\u06AF \u067E\u06CC\u06A9\u0631\u0628\u0646\u062F\u06CC \u0646\u0634\u062F\u0647 \u0627\u0633\u062A.",
        503
      );
    }
    let data;
    try {
      data = await readJson(request2);
    } catch {
      return error(env, "INVALID_INPUT", "\u0648\u0631\u0648\u062F\u06CC \u0645\u0639\u062A\u0628\u0631 \u0646\u06CC\u0633\u062A.", 400);
    }
    if (!data || typeof data !== "object")
      return error(env, "INVALID_INPUT", "\u0648\u0631\u0648\u062F\u06CC \u0645\u0639\u062A\u0628\u0631 \u0646\u06CC\u0633\u062A.", 400);
    const { label: rawLabel, count = 1 } = data;
    const label = validateLabel(rawLabel);
    if (!label || typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_BATCH)
      return error(
        env,
        "INVALID_INPUT",
        `\u0646\u0627\u0645 \u0645\u0639\u062A\u0628\u0631 \u0648 \u062A\u0639\u062F\u0627\u062F \u0628\u06CC\u0646 \u06F1 \u062A\u0627 ${MAX_BATCH} \u0648\u0627\u0631\u062F \u06A9\u0646\u06CC\u062F.`,
        400
      );
    const results = [];
    for (let i = 0; i < count; i++) {
      const row = await insertConfig(
        env,
        count === 1 ? label : `${label} ${i + 1}`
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
    /^\/api\/admin\/configs\/([0-9a-f]{32})(?:\/(secret|verify))?$/i
  );
  if (match) {
    const [, id, action] = match;
    if (!ID_PATTERN.test(id))
      return error(env, "INVALID_ID", "\u0634\u0646\u0627\u0633\u0647 \u0645\u0639\u062A\u0628\u0631 \u0646\u06CC\u0633\u062A.", 400);
    const row = await getConfig(env, id);
    if (!row) return error(env, "NOT_FOUND", "\u06A9\u0627\u0646\u0641\u06CC\u06AF \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.", 404);
    if (action === "secret" && method === "GET") {
      if (row.status !== "active" || !row.verified_at || Date.now() - row.verified_at > FRESH_MS)
        return error(
          env,
          "NOT_ACTIVE",
          "\u0627\u06CC\u0646 \u06A9\u0627\u0646\u0641\u06CC\u06AF \u062A\u0623\u06CC\u06CC\u062F \u062A\u0627\u0632\u0647 \u0646\u062F\u0627\u0631\u062F\u061B \u0627\u0628\u062A\u062F\u0627 \u062A\u0633\u062A \u0648\u0627\u0642\u0639\u06CC \u0627\u0646\u062C\u0627\u0645 \u062F\u0647\u06CC\u062F.",
          409
        );
      const configSettings = settings(env);
      if (!env.CONFIG_KEY || env.CONFIG_KEY.length < 32 || !configSettings)
        return error(
          env,
          "UPSTREAM_NOT_CONFIGURED",
          "\u062A\u0646\u0638\u06CC\u0645\u0627\u062A \u06A9\u0627\u0646\u0641\u06CC\u06AF \u0645\u0648\u062C\u0648\u062F \u0646\u06CC\u0633\u062A.",
          503
        );
      const uuid = await deriveUuid(env.CONFIG_KEY, row.salt);
      return json(env, {
        uuid,
        link: makeVlessLink(uuid, row.label, configSettings),
        json: JSON.stringify(
          makeXrayConfig(uuid, configSettings, row.label),
          null,
          2
        ),
        verifiedAt: row.verified_at
      });
    }
    if (action === "verify" && method === "POST") {
      if (row.status === "disabled" || row.status === "disable_failed") {
        await discard(request2);
        return error(env, "DISABLED", "\u0627\u06CC\u0646 \u06A9\u0627\u0646\u0641\u06CC\u06AF \u063A\u06CC\u0631\u0641\u0639\u0627\u0644 \u0627\u0633\u062A.", 409);
      }
      const retry = await limit(env, request2, "verify", 20, 60 * 60 * 1e3);
      if (retry !== null) {
        await discard(request2);
        return error(
          env,
          "RATE_LIMITED",
          "\u0645\u062D\u062F\u0648\u062F\u06CC\u062A \u062A\u0633\u062A\u061B \u0628\u0639\u062F\u0627\u064B \u062A\u0644\u0627\u0634 \u06A9\u0646\u06CC\u062F.",
          429,
          retry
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
        ...verification.ok ? {} : { code: verification.code }
      });
    }
    if (!action && method === "PATCH") {
      let data;
      try {
        data = await readJson(request2);
      } catch {
        return error(env, "INVALID_INPUT", "\u0648\u0631\u0648\u062F\u06CC \u0645\u0639\u062A\u0628\u0631 \u0646\u06CC\u0633\u062A.", 400);
      }
      if (!data || typeof data !== "object" || data.disabled !== true)
        return error(env, "INVALID_INPUT", "\u0641\u0642\u0637 \u063A\u06CC\u0631\u0641\u0639\u0627\u0644\u200C\u0633\u0627\u0632\u06CC \u0645\u062C\u0627\u0632 \u0627\u0633\u062A.", 400);
      const removed = await disableConfig(env, row);
      await updateConfig(
        env,
        id,
        removed ? "disabled" : "disable_failed",
        removed ? null : "DISABLE_FAILED"
      );
      await audit(env, removed ? "disabled" : "disable_failed", id);
      const updated = await getConfig(env, id);
      return json(
        env,
        { config: updated ? record(updated) : null, removed },
        removed ? 200 : 502
      );
    }
  }
  return error(env, "NOT_FOUND", "\u0645\u0633\u06CC\u0631 \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.", 404);
}
__name(handle, "handle");
var index_default = {
  async fetch(request2, env) {
    try {
      return await handle(request2, env);
    } catch {
      return error(
        env,
        "INTERNAL_ERROR",
        "\u062E\u0637\u0627\u06CC \u062F\u0627\u062E\u0644\u06CC\u061B \u062C\u0632\u0626\u06CC\u0627\u062A \u062D\u0633\u0627\u0633 \u062B\u0628\u062A \u06CC\u0627 \u0646\u0645\u0627\u06CC\u0634 \u062F\u0627\u062F\u0647 \u0646\u0645\u06CC\u200C\u0634\u0648\u062F.",
        500
      );
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        await cleanup(env);
        if (!upstreamConfigured(env)) return;
        const rows = await env.DB.prepare(
          "SELECT * FROM configs WHERE status IN ('active','error') ORDER BY COALESCE(verified_at,0) ASC LIMIT 8"
        ).all();
        for (const row of rows.results) {
          if (row.status === "active" && row.verified_at && Date.now() - row.verified_at < 14 * 60 * 1e3)
            continue;
          const result = await verifyConfig(env, row);
          if (result.ok)
            await updateConfig(env, row.id, "active", null, Date.now());
          else await updateConfig(env, row.id, "error", result.code);
        }
      })()
    );
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map

--69466d001de338227a01c9f26bc4af95a9cfb89c0d33389047b63e6ee551--
