import type { ConnectionSettings } from "./types";

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const ID_PATTERN = /^[0-9a-f]{32}$/i;
export const NONCE_PATTERN = /^[0-9a-f]{32,64}$/i;
export const MAX_BATCH = 5;
export const FRESH_MS = 30 * 60 * 1000;

export function validateLabel(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const label = input.trim().normalize("NFC");
  if (!label || [...label].length > 40 || /[\u0000-\u001f\u007f<>]/.test(label))
    return null;
  return label;
}

export function validHost(host: unknown): host is string {
  if (typeof host !== "string" || host.length > 253) return false;
  const parts = host.split(".");
  return (
    parts.length >= 2 &&
    parts.every((part) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part),
    ) &&
    /^[a-z]{2,63}$/i.test(parts.at(-1) ?? "") &&
    !/^(localhost|test|invalid|local|internal)$/i.test(parts.at(-1) ?? "")
  );
}

export function validateSettings(
  host: unknown,
  port: unknown,
  path: unknown,
): ConnectionSettings | null {
  if (!validHost(host)) return null;
  const numericPort =
    typeof port === "number"
      ? port
      : typeof port === "string" && /^\d{1,5}$/.test(port)
        ? Number(port)
        : NaN;
  if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535)
    return null;
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.length > 200 ||
    /[\s#?\\]/.test(path) ||
    /%(?![a-fA-F0-9]{2})/.test(path)
  )
    return null;
  return { host, port: numericPort, path };
}

export function makeVlessLink(
  uuid: string,
  label: string,
  settings: ConnectionSettings,
): string {
  if (!UUID_PATTERN.test(uuid)) throw new Error("INVALID_UUID");
  const params = new URLSearchParams({
    encryption: "none",
    security: "tls",
    type: "ws",
    host: settings.host,
    path: settings.path,
    sni: settings.host,
  });
  return `vless://${uuid}@${settings.host}:${settings.port}?${params.toString()}#${encodeURIComponent(label)}`;
}

export function makeXrayConfig(
  uuid: string,
  settings: ConnectionSettings,
  label = "Sylvie",
  socksPort?: number,
) {
  if (!UUID_PATTERN.test(uuid)) throw new Error("INVALID_UUID");
  return {
    log: { loglevel: "warning" },
    inbounds: [
      {
        tag: "socks-in",
        listen: "127.0.0.1",
        port: socksPort ?? 10808,
        protocol: "socks",
        settings: { auth: "noauth", udp: false },
      },
    ],
    outbounds: [
      {
        tag: "proxy",
        protocol: "vless",
        settings: {
          vnext: [
            {
              address: settings.host,
              port: settings.port,
              users: [{ id: uuid, encryption: "none", level: 0 }],
            },
          ],
        },
        streamSettings: {
          network: "ws",
          security: "tls",
          tlsSettings: { serverName: settings.host, allowInsecure: false },
          wsSettings: { path: settings.path, host: settings.host },
        },
      },
      { tag: "direct", protocol: "freedom", settings: {} },
    ],
    routing: {
      domainStrategy: "AsIs",
      rules: [{ type: "field", outboundTag: "proxy", network: "tcp,udp" }],
    },
    remarks: label,
  };
}

export function validUpstreamUrl(
  value: unknown,
  development = false,
): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  try {
    const url = new URL(value);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.pathname !== "/" && url.pathname !== "")
    )
      return null;
    if (url.protocol === "https:" && validHost(url.hostname)) return url.origin;
    if (
      development &&
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost")
    )
      return url.origin;
  } catch {
    /* invalid URL */
  }
  return null;
}

export function statusLabel(status: string): string {
  return (
    (
      {
        pending: "در انتظار",
        active: "تأییدشده",
        disabled: "غیرفعال",
        error: "خطا",
        disable_failed: "لغو ناموفق",
      } as Record<string, string>
    )[status] ?? "نامشخص"
  );
}

export function errorLabel(code: string | null): string {
  return (
    (
      {
        UPSTREAM_NOT_CONFIGURED: "سرور مستقل پیکربندی نشده است.",
        UPSTREAM_UNREACHABLE: "سرور مستقل در دسترس نیست.",
        UPSTREAM_REJECTED: "سرور مستقل درخواست را رد کرد.",
        VERIFICATION_FAILED: "تست سرتاسری موفق نبود.",
        TLS_FAILED: "خطای TLS یا گواهی سرور.",
        WEBSOCKET_FAILED: "ارتقای WebSocket ناموفق بود.",
        VLESS_AUTH_FAILED: "احراز هویت VLESS ناموفق بود.",
        EGRESS_FAILED: "خروج اینترنت از مسیر VLESS تأیید نشد.",
        TIMEOUT: "زمان انتظار برای تست تمام شد.",
        CLIENT_START_FAILED: "کلاینت Xray برای تست اجرا نشد.",
        INVALID_RESPONSE: "پاسخ اعتبارسنجی معتبر نبود.",
        DISABLE_FAILED: "لغو دسترسی در سرور تأیید نشد.",
        NOT_FRESH: "تست منقضی شده است؛ دوباره بررسی کنید.",
        NOT_ACTIVE: "این کانفیگ فعال و تأییدشده نیست.",
      } as Record<string, string>
    )[code ?? ""] ?? "خطای نامشخص؛ جزئیات در گزارش خصوصی بررسی شود."
  );
}
