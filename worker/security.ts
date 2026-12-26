import type { Env } from "./types";

export const SESSION_COOKIE = "sylvie_session";
export const SESSION_MS = 8 * 60 * 60 * 1000;
const encoder = new TextEncoder();

export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
export function randomHex(length = 32): string {
  return hex(crypto.getRandomValues(new Uint8Array(length / 2)));
}
export async function sha256(value: string): Promise<string> {
  return hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
  );
}

export async function hmac(key: string, message: string): Promise<string> {
  const imported = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", imported, encoder.encode(message)),
    ),
  );
}

export async function constantEqual(a: string, b: string): Promise<boolean> {
  const left = await sha256(a),
    right = await sha256(b);
  let diff = 0;
  for (let i = 0; i < left.length; i++)
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

export async function deriveUuid(key: string, salt: string): Promise<string> {
  const hash = await hmac(key, `sylvie:vless:v1:${salt}`);
  const bytes = hash.slice(0, 32).split("");
  bytes[12] = "4";
  bytes[16] = "89ab"[parseInt(bytes[16], 16) & 3];
  const value = bytes.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

export function cookieValue(
  request: Request,
  name = SESSION_COOKIE,
): string | null {
  const value = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return value ? value.slice(name.length + 1) : null;
}

export function cookie(
  token: string,
  secure: boolean,
  maxAge = SESSION_MS / 1000,
): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

export function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return false;
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function readJson(request: Request): Promise<unknown> {
  if (
    !request.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json")
  )
    throw new Error("INVALID_CONTENT_TYPE");
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 4096) throw new Error("BODY_TOO_LARGE");
  const raw = await request.text();
  if (raw.length > 4096) throw new Error("BODY_TOO_LARGE");
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("INVALID_JSON");
  }
}

export function securityHeaders(env: Env, api = false): Headers {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (api) headers.set("Content-Type", "application/json; charset=utf-8");
  if (env.ENVIRONMENT === "production")
    headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    );
  return headers;
}

export function ipBucket(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-real-ip") ||
    "local"
  );
}
