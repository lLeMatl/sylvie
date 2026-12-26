import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { cpus, freemem, loadavg, totalmem, uptime } from "node:os";
import { timingSafeEqual } from "node:crypto";
import sdk from "@remnawave/xtls-sdk";
import { ID_PATTERN, NONCE_PATTERN, UUID_PATTERN } from "../src/shared/config";
import type { ConnectionSettings } from "../src/shared/types";
import { verifyEgress } from "./probe";

const { XtlsApi } = sdk;
const token = process.env.AGENT_TOKEN ?? "";
const xrayBin = process.env.XRAY_BIN ?? "xray";
const xrayApi = process.env.XRAY_API ?? "127.0.0.1:10085";
const inbound = process.env.XRAY_INBOUND ?? "sylvie-vless";
const host = process.env.XRAY_PUBLIC_HOST ?? "";
const port = Number(process.env.XRAY_PORT ?? 443);
const path = process.env.XRAY_PATH ?? "/sylvie";
const target = process.env.PROBE_URL ?? "https://example.com/";
const marker = process.env.PROBE_MARKER ?? "Example Domain";
const timeout = Number(process.env.PROBE_TIMEOUT_MS ?? 6500);
const settings: ConnectionSettings = { host, port, path };

if (token.length < 32)
  throw new Error(
    "AGENT_TOKEN must be at least 32 characters; set it in the independent host environment.",
  );
if (
  !host ||
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535 ||
  !path.startsWith("/") ||
  !Number.isInteger(timeout) ||
  timeout < 1000 ||
  timeout > 10000
)
  throw new Error("Invalid independent Xray host configuration.");
if (
  !marker ||
  new URL(target).protocol !== "https:" ||
  new URL(target).username ||
  new URL(target).password
)
  throw new Error("PROBE_URL must be HTTPS and PROBE_MARKER must be nonempty.");

const api = new XtlsApi({ connectionUrl: xrayApi });
let queue = Promise.resolve();

function safeToken(value: string | undefined): boolean {
  if (!value?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(value.slice(7));
  const expected = Buffer.from(token);
  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex, nofollow",
  });
  response.end(JSON.stringify(body));
}

async function read(request: IncomingMessage): Promise<unknown> {
  if (!request.headers["content-type"]?.startsWith("application/json"))
    throw new Error("INVALID_INPUT");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += data.length;
    if (size > 4096) throw new Error("INVALID_INPUT");
    chunks.push(data);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("INVALID_INPUT");
  }
}

async function ensure(id: string, uuid: string): Promise<boolean> {
  const result = await api.handler.addVlessUser({
    tag: inbound,
    username: id,
    uuid,
    flow: "",
    level: 0,
  });
  return result.isOk;
}

async function route(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (!safeToken(request.headers.authorization)) {
    send(response, 401, { error: "UPSTREAM_REJECTED" });
    return;
  }
  const url = new URL(request.url ?? "/", "http://agent.local");
  if (url.pathname === "/v1/health" && request.method === "GET") {
    send(response, 200, { ok: true });
    return;
  }
  if (url.pathname === "/v1/stats" && request.method === "GET") {
    const stats = await api.stats.getSysStats();
    send(response, stats.isOk ? 200 : 503, {
      memoryUsedPercent: (1 - freemem() / totalmem()) * 100,
      loadPercent: Math.min(100, (loadavg()[0] / cpus().length) * 100),
      uptime: uptime(),
      xrayUptime: stats.isOk ? (stats.data?.uptime ?? null) : null,
    });
    return;
  }
  if (url.pathname === "/v1/configs" && request.method === "POST") {
    let input: unknown;
    try {
      input = await read(request);
    } catch {
      send(response, 400, { error: "INVALID_INPUT" });
      return;
    }
    if (!input || typeof input !== "object") {
      send(response, 400, { error: "INVALID_INPUT" });
      return;
    }
    const { id, uuid, nonce } = input as {
      id?: unknown;
      uuid?: unknown;
      nonce?: unknown;
    };
    if (
      typeof id !== "string" ||
      !ID_PATTERN.test(id) ||
      typeof uuid !== "string" ||
      !UUID_PATTERN.test(uuid) ||
      typeof nonce !== "string" ||
      !NONCE_PATTERN.test(nonce)
    ) {
      send(response, 400, { error: "INVALID_INPUT" });
      return;
    }
    const work = queue.then(async () => {
      if (!(await ensure(id, uuid))) {
        send(response, 502, { error: "VLESS_AUTH_FAILED" });
        return;
      }
      const result = await verifyEgress({
        xrayBin,
        settings,
        uuid,
        nonce,
        target,
        marker,
        timeoutMs: timeout,
      });
      send(response, result.ok ? 200 : 502, result);
    });
    queue = work.catch(() => undefined);
    await work;
    return;
  }
  const match = url.pathname.match(/^\/v1\/configs\/([0-9a-f]{32})$/i);
  if (match && request.method === "DELETE") {
    const result = await api.handler.removeUser(inbound, match[1]);
    send(response, result.isOk ? 200 : 502, { removed: Boolean(result.isOk) });
    return;
  }
  send(response, 404, { error: "NOT_FOUND" });
}

const server = createServer((request, response) => {
  route(request, response).catch(() => {
    if (!response.headersSent)
      send(response, 502, { error: "VERIFICATION_FAILED" });
  });
});
server.listen(
  Number(process.env.AGENT_PORT ?? 9000),
  process.env.AGENT_HOST ?? "127.0.0.1",
  () =>
    console.log(
      "Sylvie private Xray agent listening; credentials are not logged.",
    ),
);
