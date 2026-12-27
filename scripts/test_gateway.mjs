// Proves that the Python signer and the Worker verifier agree. Needs node 20+ and esbuild.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(path.join(tmpdir(), "gw-"));
const out = path.join(dir, "worker.mjs");
const esbuild = process.env.ESBUILD ?? "esbuild";
execFileSync(esbuild, ["gateway/cloudflare/worker.ts", "--format=esm", `--outfile=${out}`, "--log-level=warning"]);
const { handle } = await import(pathToFileURL(out));

const secret = "test-secret-0123456789-0123456789-abcdef";
const body = '{"hello":"سلام"}';
const sign = (method, p) => JSON.parse(execFileSync("python3", ["-c",
  "import json,sys;from sylvie.core.http import sign_request;print(json.dumps(sign_request(sys.argv[1],sys.argv[2],sys.argv[3],sys.argv[4].encode())))",
  secret, method, p, body]).toString());
const seen = new Set();
const nonces = { claim: async (n) => !seen.has(n) && !!seen.add(n) };
let forwarded;
const upstream = async (url, init) => { forwarded = { url, init }; return new Response("ok"); };
const p = "/relay/openai/v1/chat/completions";
const headers = { ...sign("POST", p), authorization: "Bearer k", cookie: "x=1", "content-type": "application/json" };
const req = (path_, h = headers, b = body) => new Request("https://gw.example" + path_, { method: "POST", headers: h, body: b });
const check = async (name, request, expected) => {
  const res = await handle(request, secret, nonces, upstream);
  if (res.status !== expected) throw new Error(`${name}: got ${res.status}, expected ${expected}`);
  console.log(`ok - ${name} (${res.status})`);
};
await check("valid python signature accepted", req(p), 200);
if (forwarded.url !== "https://api.openai.com/v1/chat/completions" || forwarded.init.headers.get("cookie"))
  throw new Error("bad forwarding");
await check("replay rejected", req(p), 409);
await check("tampered body rejected", req(p, { ...headers, ...sign("POST", p) }, body + " "), 401);
await check("unknown service rejected", req("/relay/evil/x"), 403);
await check("disallowed path rejected", req("/relay/openai/v1/files"), 403);
await check("unsigned rejected", req(p, {}), 401);
console.log("gateway: all checks passed");
