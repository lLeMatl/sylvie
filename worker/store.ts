import type { ConfigRecord, AuditRecord } from "../src/shared/types";
import type { DbConfig, DbSession, Env } from "./types";
import {
  SESSION_MS,
  cookieValue,
  hmac,
  ipBucket,
  randomHex,
  sha256,
} from "./security";

export function record(row: DbConfig): ConfigRecord {
  return {
    id: row.id,
    label: row.label,
    status: row.status as ConfigRecord["status"],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    verifiedAt: row.verified_at,
    lastError: row.last_error,
  };
}

export async function getConfig(
  env: Env,
  id: string,
): Promise<DbConfig | null> {
  return env.DB.prepare("SELECT * FROM configs WHERE id = ?")
    .bind(id)
    .first<DbConfig>();
}

export async function listConfigs(env: Env): Promise<ConfigRecord[]> {
  const rows = await env.DB.prepare(
    "SELECT * FROM configs ORDER BY created_at DESC LIMIT 200",
  ).all<DbConfig>();
  return rows.results.map(record);
}

export async function insertConfig(env: Env, label: string): Promise<DbConfig> {
  const id = randomHex(),
    salt = randomHex(64),
    now = Date.now();
  await env.DB.prepare(
    "INSERT INTO configs (id,salt,label,status,created_at,updated_at) VALUES (?,?,?,?,?,?)",
  )
    .bind(id, salt, label, "pending", now, now)
    .run();
  return {
    id,
    salt,
    label,
    status: "pending",
    created_at: now,
    updated_at: now,
    verified_at: null,
    last_error: null,
  };
}

export async function updateConfig(
  env: Env,
  id: string,
  status: string,
  error: string | null = null,
  verifiedAt?: number,
): Promise<void> {
  await env.DB.prepare(
    "UPDATE configs SET status=?, last_error=?, updated_at=?, verified_at=COALESCE(?,verified_at) WHERE id=?",
  )
    .bind(status, error, Date.now(), verifiedAt ?? null, id)
    .run();
}

export async function audit(
  env: Env,
  action: string,
  id: string | null = null,
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO audit (action,config_id,created_at) VALUES (?,?,?)",
  )
    .bind(action, id, Date.now())
    .run();
}

export async function auditList(env: Env): Promise<AuditRecord[]> {
  const rows = await env.DB.prepare(
    "SELECT id,action,config_id,created_at FROM audit ORDER BY created_at DESC,id DESC LIMIT 30",
  ).all<{
    id: number;
    action: string;
    config_id: string | null;
    created_at: number;
  }>();
  return rows.results.map((row) => ({
    id: row.id,
    action: row.action,
    configId: row.config_id,
    createdAt: row.created_at,
  }));
}

async function sessionHash(env: Env, token: string): Promise<string> {
  return env.ADMIN_TOKEN
    ? hmac(env.ADMIN_TOKEN, `session:${token}`)
    : sha256(token);
}

export async function createSession(env: Env): Promise<string> {
  const token = randomHex(64),
    now = Date.now();
  await env.DB.prepare(
    "INSERT INTO sessions (token_hash,expires_at,created_at) VALUES (?,?,?)",
  )
    .bind(await sessionHash(env, token), now + SESSION_MS, now)
    .run();
  return token;
}

export async function authenticated(
  env: Env,
  request: Request,
): Promise<boolean> {
  if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32) return false;
  const token = cookieValue(request);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return false;
  const session = await env.DB.prepare(
    "SELECT token_hash,expires_at FROM sessions WHERE token_hash=?",
  )
    .bind(await sessionHash(env, token))
    .first<DbSession>();
  return Boolean(session && session.expires_at > Date.now());
}

export async function deleteSession(env: Env, request: Request): Promise<void> {
  const token = cookieValue(request);
  if (token && /^[0-9a-f]{64}$/.test(token))
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?")
      .bind(await sessionHash(env, token))
      .run();
}

export async function limit(
  env: Env,
  request: Request,
  scope: string,
  max: number,
  windowMs: number,
): Promise<number | null> {
  if (!env.ADMIN_TOKEN) return 0;
  const key = await hmac(env.ADMIN_TOKEN, `rate:${scope}:${ipBucket(request)}`);
  const now = Date.now();
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits (bucket,count,reset_at) VALUES (?,?,?) ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count+1 END, reset_at=CASE WHEN rate_limits.reset_at <= ? THEN ? ELSE rate_limits.reset_at END RETURNING count,reset_at",
  )
    .bind(key, 1, now + windowMs, now, now, now + windowMs)
    .first<{ count: number; reset_at: number }>();
  if (row && row.count > max)
    return Math.max(1, Math.ceil((row.reset_at - now) / 1000));
  return null;
}

export async function cleanup(env: Env): Promise<void> {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    env.DB.prepare("DELETE FROM rate_limits WHERE reset_at < ?").bind(now),
    env.DB.prepare("DELETE FROM audit WHERE created_at < ?").bind(
      now - 30 * 24 * 60 * 60 * 1000,
    ),
  ]);
}
