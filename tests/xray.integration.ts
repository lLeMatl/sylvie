import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { connect, createServer as tcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyEgress, webSocketHandshake } from "../agent/probe";

const xray = process.env.XRAY_BIN ?? "xray";
const version = spawnSync(xray, ["version"], { encoding: "utf8" });
const available = version.status === 0;
const parsedVersion = version.stdout?.match(/v?(\d+)\.(\d+)\.(\d+)/);
const modern = parsedVersion
  ? Number(parsedVersion[1]) > 26 ||
    (Number(parsedVersion[1]) === 26 && Number(parsedVersion[2]) >= 12)
  : false;
const ruleField = modern ? "firewall" : "finalRules";
const configured = Boolean(
  process.env.XRAY_TEST_HOST &&
    process.env.XRAY_TEST_UUID &&
    process.env.XRAY_TEST_PATH &&
    process.env.XRAY_TEST_TARGET &&
    process.env.XRAY_TEST_MARKER,
);

async function freePort(): Promise<number> {
  const server = tcpServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

async function waitPort(
  port: number,
  child: ReturnType<typeof spawn>,
): Promise<void> {
  for (let index = 0; index < 50; index++) {
    if (child.exitCode !== null) throw new Error("Xray server exited");
    const ready = await new Promise<boolean>((resolve) => {
      const socket = connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Xray server did not listen");
}

test(
  "local real Xray: TLS WebSocket, VLESS auth and HTTPS egress; invalid UUID rejected",
  { skip: !available, timeout: 30000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "sylvie-xray-"));
    const cert = join(directory, "cert.pem"),
      key = join(directory, "key.pem");
    const openssl = spawnSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost,IP:127.0.0.1",
        "-addext",
        "basicConstraints=critical,CA:TRUE",
      ],
      { encoding: "utf8" },
    );
    assert.equal(openssl.status, 0, openssl.stderr);
    const marker = "sylvie-local-egress-marker";
    const target = createServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      (_request, response) => {
        response.writeHead(200, { "content-type": "text/plain" });
        response.end(marker);
      },
    );
    await new Promise<void>((resolve) =>
      target.listen(0, "127.0.0.1", resolve),
    );
    const targetAddress = target.address();
    if (!targetAddress || typeof targetAddress === "string")
      throw new Error("No target port");
    const edgePort = await freePort(),
      uuid = randomUUID();
    const serverConfig = {
      log: { loglevel: "info" },
      inbounds: [
        {
          tag: "test-vless",
          listen: "127.0.0.1",
          port: edgePort,
          protocol: "vless",
          settings: {
            clients: [{ id: uuid, email: "integration", level: 0 }],
            decryption: "none",
          },
          streamSettings: {
            network: "ws",
            security: "tls",
            tlsSettings: {
              certificates: [{ certificateFile: cert, keyFile: key }],
            },
            wsSettings: { path: "/sylvie" },
          },
        },
      ],
      outbounds: [
        {
          tag: "direct",
          protocol: "freedom",
          settings: {
            [ruleField]: [
              {
                action: "allow",
                network: "tcp",
                ip: ["127.0.0.1/32"],
                port: String(targetAddress.port),
              },
            ],
          },
        },
      ],
    };
    const server = spawn(xray, ["run", "-c", "stdin:"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    server.stdin?.end(JSON.stringify(serverConfig));
    let logs = "";
    server.stderr?.on("data", (data) => {
      logs = (logs + data.toString()).slice(-4096);
    });
    server.stdout?.on("data", (data) => {
      logs = (logs + data.toString()).slice(-4096);
    });
    try {
      await waitPort(edgePort, server);
      const settings = { host: "localhost", port: edgePort, path: "/sylvie" };
      await webSocketHandshake(settings, 3500, false, cert);
      const options = {
        xrayBin: xray,
        settings,
        uuid,
        nonce: randomUUID().replaceAll("-", ""),
        target: `https://127.0.0.1:${targetAddress.port}/probe`,
        marker,
        timeoutMs: 6500,
        caPath: cert,
      };
      const result = await verifyEgress(options);
      assert.equal(result.ok, true, `${result.error ?? ""} ${logs}`);
      assert.deepEqual(result.checks, {
        websocket: true,
        vless: true,
        egress: true,
      });
      assert.equal(result.httpStatus, 200);
      assert.equal(result.matched, true);
      const invalid = await verifyEgress({ ...options, uuid: randomUUID() });
      assert.equal(invalid.ok, false);
      assert.equal(invalid.matched, false);
    } finally {
      server.kill("SIGTERM");
      await new Promise<void>((resolve) => target.close(() => resolve()));
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test(
  "configured independent endpoint: real Xray client and HTTPS egress",
  { skip: !available || !configured, timeout: 20000 },
  async () => {
    const result = await verifyEgress({
      xrayBin: xray,
      settings: {
        host: process.env.XRAY_TEST_HOST!,
        port: Number(process.env.XRAY_TEST_PORT ?? 443),
        path: process.env.XRAY_TEST_PATH!,
      },
      uuid: process.env.XRAY_TEST_UUID!,
      nonce: randomUUID().replaceAll("-", ""),
      target: process.env.XRAY_TEST_TARGET!,
      marker: process.env.XRAY_TEST_MARKER!,
      timeoutMs: 6500,
    });
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(result.checks, {
      websocket: true,
      vless: true,
      egress: true,
    });
    assert.equal(result.httpStatus, 200);
    assert.equal(result.matched, true);
  },
);
