import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// Execute the actual mode-resolution shell fragment from deploy.yml with
// synthetic Cloudflare responses. No credentials or live network are used.
const deploy = readFileSync(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
const lines = deploy.split("\n");
const start = lines.findIndex((line) => line.startsWith("          STRICT_MODE="));
const end = lines.findIndex((line) => line.startsWith("          # deploy-agent.yml may already"));
assert.ok(start >= 0 && end > start, "deploy mode-resolution fragment must remain extractable");
const fragment = lines.slice(start, end).map((line) => line.slice(10)).join("\n");
const modeScript = [
  "set -euo pipefail",
  fragment,
  'printf "RESULT strict=%s exit=%s config=%s\\n" "$STRICT_MODE" "$EXIT_STRICT_MODE" "$STRICT_CONFIG_PRESENT"',
].join("\n");

const temp = mkdtempSync(join(tmpdir(), "sylvie-deploy-recovery-"));
try {
  const bin = join(temp, "bin");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(bin);
  const curl = join(bin, "curl");
  writeFileSync(curl, `#!/bin/bash
for arg in "$@"; do
  case "$arg" in
    *workers/subdomain*) printf '%s\\n' '{"result":{"subdomain":"synthetic"}}' ;;
    *health/live*) printf '%s\\n' "$MOCK_HEALTH" ;;
  esac
done
`);
  chmodSync(curl, 0o755);
  const baseEnv = {
    PATH: `${bin}:/usr/local/bin:/usr/bin:/bin`,
    HOME: temp,
    CLOUDFLARE_API_TOKEN: "synthetic",
    CLOUDFLARE_ACCOUNT_ID: "synthetic",
    MOCK_HEALTH: '{"strictPrivacy":true}',
    SYLVIE_MASTER_ENV: "",
    SYLVIE_PRIVACY_MODE: "",
    SYLVIE_STRICT_PRIVACY: "",
  };
  const cases = [
    {
      name: "live strict is refused without explicit recovery",
      env: { STRICT_DEPLOY: "false", EXIT_STRICT_DEPLOY: "false" },
      status: 1,
    },
    {
      name: "explicit recovery overrides old strict config",
      env: {
        STRICT_DEPLOY: "false", EXIT_STRICT_DEPLOY: "true",
        SYLVIE_PRIVACY_MODE: "strict", SYLVIE_STRICT_PRIVACY: "1",
      },
      status: 0,
      marker: "RESULT strict=false exit=true config=true",
    },
    {
      name: "strict deployment remains explicit and fail-closed",
      env: { STRICT_DEPLOY: "true", EXIT_STRICT_DEPLOY: "false", MOCK_HEALTH: '{"strictPrivacy":false}' },
      status: 0,
      marker: "RESULT strict=true exit=false config=false",
    },
    {
      name: "ordinary standard deploy does not inherit strict mode",
      env: {
        STRICT_DEPLOY: "false", EXIT_STRICT_DEPLOY: "false",
        MOCK_HEALTH: '{"strictPrivacy":false}',
        SYLVIE_MASTER_ENV: "SYLVIE_PRIVACY_MODE=strict\nSYLVIE_STRICT_PRIVACY=1",
      },
      status: 0,
      marker: "RESULT strict=false exit=false config=true",
    },
    {
      name: "conflicting mode inputs are rejected",
      env: { STRICT_DEPLOY: "true", EXIT_STRICT_DEPLOY: "true" },
      status: 1,
    },
  ];
  for (const testCase of cases) {
    const result = spawnSync("bash", ["-c", modeScript], {
      env: { ...baseEnv, ...testCase.env },
      encoding: "utf8",
    });
    assert.equal(result.status, testCase.status, `${testCase.name}: ${result.stdout}\n${result.stderr}`);
    if (testCase.marker) assert.ok(result.stdout.includes(testCase.marker), testCase.name);
    console.log(`PASS ${testCase.name}`);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log("✓ deployment mode transition shell tests passed with synthetic inputs only");
