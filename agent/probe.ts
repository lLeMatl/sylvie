import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import * as https from "node:https";
import * as net from "node:net";
import * as tls from "node:tls";
import { makeXrayConfig } from "../src/shared/config";
import type {
  ConnectionSettings,
  VerificationResult,
} from "../src/shared/types";

export interface ProbeOptions {
  xrayBin: string;
  settings: ConnectionSettings;
  uuid: string;
  nonce: string;
  target: string;
  marker: string;
  timeoutMs: number;
  allowInsecure?: boolean;
  caPath?: string;
}

function deadline<T>(
  promise: Promise<T>,
  ms: number,
  label = "TIMEOUT",
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function webSocketHandshake(
  settings: ConnectionSettings,
  timeoutMs: number,
  allowInsecure = false,
  caPath?: string,
): Promise<void> {
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString(
    "base64",
  );
  const expected = createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  await deadline(
    new Promise<void>((resolve, reject) => {
      const req = https.request({
        hostname: settings.host,
        port: settings.port,
        path: settings.path,
        method: "GET",
        rejectUnauthorized: !allowInsecure,
        ...(caPath ? { ca: readFileSync(caPath) } : {}),
        headers: {
          Host: settings.host,
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Key": key,
          "Sec-WebSocket-Version": "13",
        },
      });
      req.on("upgrade", (response, socket) => {
        socket.destroy();
        if (
          response.statusCode === 101 &&
          response.headers["sec-websocket-accept"] === expected
        )
          resolve();
        else reject(new Error("WEBSOCKET_FAILED"));
      });
      req.on("response", (response) => {
        response.resume();
        reject(new Error("WEBSOCKET_FAILED"));
      });
      req.on("error", (error) => {
        const code = (error as NodeJS.ErrnoException).code ?? "";
        reject(
          new Error(
            error.message === "TIMEOUT"
              ? "TIMEOUT"
              : /CERT|TLS|SSL|DEPTH|SELF_SIGNED/.test(code)
                ? "TLS_FAILED"
                : "WEBSOCKET_FAILED",
          ),
        );
      });
      req.setTimeout(timeoutMs, () => req.destroy(new Error("TIMEOUT")));
      req.end();
    }),
    timeoutMs,
  );
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("CLIENT_START_FAILED");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

async function waitSocks(
  port: number,
  child: ReturnType<typeof spawn>,
  timeoutMs: number,
): Promise<void> {
  await deadline(
    new Promise<void>((resolve, reject) => {
      let finished = false;
      const attempt = () => {
        if (finished) return;
        if (child.exitCode !== null) {
          finished = true;
          reject(new Error("CLIENT_START_FAILED"));
          return;
        }
        const socket = net.connect(port, "127.0.0.1");
        socket.once("connect", () => {
          finished = true;
          socket.destroy();
          resolve();
        });
        socket.once("error", () => {
          socket.destroy();
          if (!finished) setTimeout(attempt, 75);
        });
      };
      attempt();
    }),
    timeoutMs,
    "CLIENT_START_FAILED",
  );
}

function readExactly(socket: net.Socket, size: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      socket.off("readable", check);
      socket.off("error", onError);
      socket.off("end", onEnd);
      socket.off("close", onEnd);
    };
    const check = () => {
      const data = socket.read(size) as Buffer | null;
      if (data && data.length === size) {
        cleanup();
        resolve(data);
      }
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onEnd = () => {
      cleanup();
      reject(new Error("EGRESS_FAILED"));
    };
    socket.on("readable", check);
    socket.once("error", onError);
    socket.once("end", onEnd);
    socket.once("close", onEnd);
    check();
  });
}

async function socksConnect(port: number, target: URL): Promise<net.Socket> {
  const socket = net.connect(port, "127.0.0.1");
  await once(socket, "connect");
  socket.write(Buffer.from([5, 1, 0]));
  const hello = await readExactly(socket, 2);
  if (hello[0] !== 5 || hello[1] !== 0) {
    socket.destroy();
    throw new Error("EGRESS_FAILED");
  }
  const host = Buffer.from(target.hostname);
  if (host.length > 255) {
    socket.destroy();
    throw new Error("EGRESS_FAILED");
  }
  const targetPort = Number(target.port || 443);
  const address =
    net.isIP(target.hostname) === 4
      ? Buffer.concat([
          Buffer.from([5, 1, 0, 1]),
          Buffer.from(target.hostname.split(".").map(Number)),
        ])
      : Buffer.concat([Buffer.from([5, 1, 0, 3, host.length]), host]);
  socket.write(
    Buffer.concat([address, Buffer.from([targetPort >> 8, targetPort & 255])]),
  );
  const head = await readExactly(socket, 4);
  if (head[1] !== 0) {
    socket.destroy();
    throw new Error("EGRESS_FAILED");
  }
  const size =
    head[3] === 1
      ? 4
      : head[3] === 4
        ? 16
        : head[3] === 3
          ? (await readExactly(socket, 1))[0]
          : 0;
  if (!size) {
    socket.destroy();
    throw new Error("EGRESS_FAILED");
  }
  await readExactly(socket, size + 2);
  socket.resume();
  return socket;
}

async function fetchViaSocks(
  port: number,
  targetUrl: string,
  marker: string,
  caPath?: string,
): Promise<{ status: number; matched: boolean }> {
  const target = new URL(targetUrl);
  if (target.protocol !== "https:" || target.username || target.password)
    throw new Error("EGRESS_FAILED");
  const raw = await socksConnect(port, target);
  const socket = tls.connect({
    socket: raw,
    ...(net.isIP(target.hostname) ? {} : { servername: target.hostname }),
    rejectUnauthorized: true,
    ...(caPath ? { ca: readFileSync(caPath) } : {}),
  });
  await once(socket, "secureConnect");
  return new Promise((resolve, reject) => {
    let data = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      if (data.length < 64 * 1024)
        data = Buffer.concat([data, chunk]).subarray(0, 64 * 1024);
    });
    socket.on("error", reject);
    socket.on("end", () => {
      const text = data.toString("utf8"),
        status = Number(text.match(/^HTTP\/1\.[01] (\d{3})/)?.[1] ?? 0);
      resolve({ status, matched: status === 200 && text.includes(marker) });
    });
    socket.write(
      `GET ${target.pathname}${target.search} HTTP/1.1\r\nHost: ${target.host}\r\nConnection: close\r\nUser-Agent: Sylvie-Verification/1.0\r\n\r\n`,
    );
  });
}

export async function verifyEgress(
  options: ProbeOptions,
): Promise<VerificationResult> {
  const failed = (error: string): VerificationResult => ({
    ok: false,
    nonce: options.nonce,
    checks: { websocket: false, vless: false, egress: false },
    httpStatus: 0,
    matched: false,
    error,
  });
  try {
    await webSocketHandshake(
      options.settings,
      Math.min(options.timeoutMs, 3500),
      options.allowInsecure,
      options.caPath,
    );
  } catch (error) {
    return failed(
      error instanceof Error &&
        ["TLS_FAILED", "WEBSOCKET_FAILED", "TIMEOUT"].includes(error.message)
        ? error.message
        : "WEBSOCKET_FAILED",
    );
  }
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const port = await freePort();
    const config = makeXrayConfig(
      options.uuid,
      options.settings,
      "Sylvie verification",
      port,
    );
    if (options.allowInsecure)
      config.outbounds[0].streamSettings!.tlsSettings!.allowInsecure = true;
    if (options.caPath)
      (
        config.outbounds[0].streamSettings!.tlsSettings as {
          certificates?: unknown[];
        }
      ).certificates = [{ usage: "verify", certificateFile: options.caPath }];
    child = spawn(options.xrayBin, ["run", "-c", "stdin:"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.on("error", () => undefined);
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(JSON.stringify(config));
    let logs = "";
    child.stderr?.on("data", (data) => {
      logs = (logs + data.toString()).slice(-4096);
    });
    child.stdout?.on("data", (data) => {
      logs = (logs + data.toString()).slice(-4096);
    });
    await waitSocks(port, child, 3000);
    try {
      const result = await deadline(
        fetchViaSocks(port, options.target, options.marker, options.caPath),
        options.timeoutMs,
      );
      if (result.status !== 200 || !result.matched)
        return {
          ...failed("EGRESS_FAILED"),
          checks: { websocket: true, vless: false, egress: false },
          httpStatus: result.status,
        };
      return {
        ok: true,
        nonce: options.nonce,
        checks: { websocket: true, vless: true, egress: true },
        httpStatus: 200,
        matched: true,
      };
    } catch (error) {
      const code =
        /invalid user|not found|authentication|invalid request/i.test(logs)
          ? "VLESS_AUTH_FAILED"
          : error instanceof Error && error.message === "TIMEOUT"
            ? "TIMEOUT"
            : "EGRESS_FAILED";
      return {
        ...failed(code),
        checks: { websocket: true, vless: false, egress: false },
      };
    }
  } catch (error) {
    return failed(
      error instanceof Error && error.message === "CLIENT_START_FAILED"
        ? "CLIENT_START_FAILED"
        : "EGRESS_FAILED",
    );
  } finally {
    if (child && child.exitCode === null) child.kill("SIGTERM");
  }
}
