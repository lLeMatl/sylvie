import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const API = "https://api.cloudflare.com/client/v4";
const SCRIPT = "sylvie-private";

function credentials(env = process.env) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  if (!account || !token)
    throw new Error("Cloudflare credentials are not configured.");
  return { account, token };
}

async function call(
  path,
  { method = "GET", body } = {},
  auth,
  fetcher = fetch,
) {
  const response = await fetcher(`${API}/accounts/${auth.account}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    /* Keep HTTP status if Cloudflare did not return JSON. */
  }
  return {
    status: response.status,
    success: response.ok && data.success !== false,
    data,
  };
}

export async function ensureConfigKey({
  env = process.env,
  fetcher = fetch,
  random = () => randomBytes(32).toString("hex"),
} = {}) {
  const auth = credentials(env);
  const path = `/workers/scripts/${SCRIPT}/secrets`;
  const listed = await call(path, {}, auth, fetcher);
  if (!listed.success || !Array.isArray(listed.data.result))
    throw new Error(
      `Cloudflare could not list Worker secrets (HTTP ${listed.status}).`,
    );
  if (listed.data.result.some((entry) => entry.name === "CONFIG_KEY"))
    return "existing";
  const key = random();
  if (!/^[a-f0-9]{64}$/.test(key))
    throw new Error("Invalid generated config key.");
  const stored = await call(
    path,
    {
      method: "PUT",
      body: { name: "CONFIG_KEY", text: key, type: "secret_text" },
    },
    auth,
    fetcher,
  );
  if (!stored.success)
    throw new Error(
      `Cloudflare could not store CONFIG_KEY (HTTP ${stored.status}).`,
    );
  return "created";
}

export async function accessCapabilities({
  env = process.env,
  fetcher = fetch,
} = {}) {
  const auth = credentials(env);
  const [apps, providers, workers] = await Promise.all([
    call("/access/apps", {}, auth, fetcher),
    call("/access/identity_providers", {}, auth, fetcher),
    call("/workers/workers", {}, auth, fetcher),
  ]);
  const worker = Array.isArray(workers.data.result)
    ? workers.data.result.find((entry) => entry.name === SCRIPT)
    : undefined;
  return {
    accessApps: apps.success,
    identityProviders: providers.success,
    cloudflareIdentity:
      providers.success &&
      Array.isArray(providers.data.result) &&
      providers.data.result.some((entry) => entry.type === "cloudflare"),
    workerIdAvailable: workers.success && Boolean(worker?.id),
  };
}

async function main() {
  const configKey = await ensureConfigKey();
  const keyMessage = `CONFIG_KEY: ${configKey} (value never printed)`;
  console.log(keyMessage);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice::${keyMessage}`);
  try {
    const access = await accessCapabilities();
    const message = `Cloudflare Access capability: ${JSON.stringify(access)}`;
    console.log(message);
    if (process.env.GITHUB_ACTIONS) console.log(`::notice::${message}`);
  } catch {
    const message = "Cloudflare Access capability: unavailable";
    console.log(message);
    if (process.env.GITHUB_ACTIONS) console.log(`::notice::${message}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(
      error instanceof Error ? error.message : "Cloudflare bootstrap failed.",
    );
    process.exitCode = 1;
  });
}
