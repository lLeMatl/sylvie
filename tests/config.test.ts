import { describe, expect, it } from "vitest";
import {
  FRESH_MS,
  ID_PATTERN,
  makeVlessLink,
  makeXrayConfig,
  UUID_PATTERN,
  validHost,
  validateLabel,
  validateSettings,
  validUpstreamUrl,
} from "../src/shared/config";
import { deriveUuid } from "../worker/security";
import { validVerification } from "../worker/upstream";

const uuid = "01926a9d-2d1e-4c9f-8c6a-7ebf4e14ad10";
const settings = { host: "edge.example.com", port: 443, path: "/sylvie" };

describe("private VLESS configuration", () => {
  it("creates valid v4 UUIDs deterministically without persisting the UUID", async () => {
    const first = await deriveUuid("test-key", "a".repeat(64));
    expect(first).toMatch(UUID_PATTERN);
    expect(await deriveUuid("test-key", "a".repeat(64))).toBe(first);
    expect(await deriveUuid("test-key", "b".repeat(64))).not.toBe(first);
    expect(await deriveUuid("different-key", "a".repeat(64))).not.toBe(first);
  });
  it("generates VLESS link and Xray JSON with TLS, WebSocket and no flow", () => {
    const link = new URL(makeVlessLink(uuid, "شخصی", settings));
    expect(link.protocol).toBe("vless:");
    expect(link.username).toBe(uuid);
    expect(link.hostname).toBe(settings.host);
    expect(link.searchParams.get("encryption")).toBe("none");
    expect(link.searchParams.get("security")).toBe("tls");
    expect(link.searchParams.get("type")).toBe("ws");
    expect(link.searchParams.get("sni")).toBe(settings.host);
    expect(link.searchParams.get("path")).toBe(settings.path);
    expect(link.searchParams.has("flow")).toBe(false);
    const config = makeXrayConfig(uuid, settings);
    expect(config.outbounds[0]?.settings?.vnext?.[0]?.users[0]).toEqual({
      id: uuid,
      encryption: "none",
      level: 0,
    });
    expect(config.outbounds[0].streamSettings!.tlsSettings!.allowInsecure).toBe(
      false,
    );
    expect(config.outbounds[0].streamSettings!.wsSettings!.path).toBe(
      "/sylvie",
    );
    expect(config.inbounds[0].listen).toBe("127.0.0.1");
  });
  it("requires nonce, VLESS, WebSocket and egress evidence together", () => {
    const nonce = "a".repeat(48);
    const result = {
      ok: true,
      nonce,
      checks: { websocket: true, vless: true, egress: true },
      httpStatus: 200,
      matched: true,
    };
    expect(validVerification(result, nonce)).toBe(true);
    expect(validVerification({ ...result, nonce: "b".repeat(48) }, nonce)).toBe(
      false,
    );
    expect(
      validVerification(
        { ...result, checks: { websocket: true, vless: false, egress: true } },
        nonce,
      ),
    ).toBe(false);
    expect(validVerification({ ...result, matched: false }, nonce)).toBe(false);
  });
  it("rejects malformed input and unsafe upstream URLs", () => {
    expect(validateLabel("  شخصی  ")).toBe("شخصی");
    expect(validateLabel("<script>")).toBeNull();
    expect(validateLabel("x".repeat(41))).toBeNull();
    expect(validateSettings("edge.example.com", "443", "/sylvie")).toEqual(
      settings,
    );
    expect(validateSettings("edge.example.com", 0, "/")).toBeNull();
    expect(validateSettings("edge.example.com", 443, "/bad?query")).toBeNull();
    expect(validHost("127.0.0.1")).toBe(false);
    expect(validHost("edge.local")).toBe(false);
    expect(validUpstreamUrl("http://127.0.0.1:9000")).toBeNull();
    expect(validUpstreamUrl("http://127.0.0.1:9000", true)).toBe(
      "http://127.0.0.1:9000",
    );
    expect(validUpstreamUrl("https://user:pass@example.com")).toBeNull();
    expect(validUpstreamUrl("https://example.com/path")).toBeNull();
    expect(validUpstreamUrl("https://example.com?token=x")).toBeNull();
    expect(ID_PATTERN.test("a".repeat(32))).toBe(true);
    expect(FRESH_MS).toBe(30 * 60 * 1000);
  });
});
