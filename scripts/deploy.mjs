import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const result = spawnSync("npx", ["--no-install", "wrangler", "deploy"], {
  encoding: "utf8",
});
const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
const clean = output
  .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
  .replace(/(Bearer\s+)[^\s]+/gi, "$1[redacted]")
  .replace(/(CLOUDFLARE_API_TOKEN\s*[=:]\s*)[^\s]+/gi, "$1[redacted]");
if (clean) process.stdout.write(clean);
if (result.status !== 0) {
  const message =
    clean.trim().split("\n").slice(-15).join(" ").slice(0, 1500) ||
    "Wrangler deployment failed without diagnostics.";
  if (process.env.GITHUB_ACTIONS)
    console.log(
      `::error::${message.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`,
    );
  process.exit(result.status ?? 1);
}

const match = clean.match(
  /https:\/\/sylvie-private\.[a-z0-9-]+\.workers\.dev(?:\/)?(?=\s|$)/i,
);
if (match) {
  const url = match[0].replace(/\/$/, "");
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `worker_url=${url}\n`);
  if (process.env.GITHUB_ACTIONS)
    console.log(`::notice::Private control plane: ${url}`);
}
