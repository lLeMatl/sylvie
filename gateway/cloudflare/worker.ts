/** Sylvie Gateway: a signed, allow-listed relay (NOT an open proxy). */
export const TARGETS: Record<string, { origin: string; paths: RegExp; methods: string[] }> = {
  openai: { origin: "https://api.openai.com", paths: /^\/v1\/(chat\/completions|embeddings|models|audio\/transcriptions)$/, methods: ["GET", "POST"] },
  anthropic: { origin: "https://api.anthropic.com", paths: /^\/v1\/messages$/, methods: ["POST"] },
  deepseek: { origin: "https://api.deepseek.com", paths: /^\/v1\/(chat\/completions|models)$/, methods: ["GET", "POST"] },
  huggingface: { origin: "https://router.huggingface.co", paths: /^\/v1\/(chat\/completions|models)$/, methods: ["GET", "POST"] },
  openrouter: { origin: "https://openrouter.ai", paths: /^\/api\/v1\/(chat\/completions|models)$/, methods: ["GET", "POST"] },
  telegram: { origin: "https://api.telegram.org", paths: /^\/(file\/)?bot[0-9]+:[\w-]+\/[\w\/.-]+$/, methods: ["GET", "POST"] },
  github: { origin: "https://api.github.com", paths: /^\/repos\/[\w.-]+\/[\w.-]+(\/.*)?$/, methods: ["GET", "POST", "PUT"] },
};
const MAX_BODY = 25 * 1024 * 1024;
const WINDOW = 300;
const FORWARD = ["authorization", "x-api-key", "anthropic-version", "content-type", "accept", "user-agent"];

export interface NonceStore { claim(nonce: string): Promise<boolean> }

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function handle(request: Request, secret: string, nonces: NonceStore,
  upstream: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/relay\/([a-z]+)(\/.*)$/);
  if (!match) return new Response("not found", { status: 404 });
  const [, service, path] = match;
  const target = Object.hasOwn(TARGETS, service) ? TARGETS[service] : undefined;
  if (!target || !target.paths.test(path) || path.includes("..") || !target.methods.includes(request.method))
    return new Response("destination not allowed", { status: 403 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return new Response("too large", { status: 413 });

  const ts = request.headers.get("x-sylvie-ts") ?? "";
  const nonce = request.headers.get("x-sylvie-nonce") ?? "";
  const given = request.headers.get("x-sylvie-signature") ?? "";
  if (!secret || secret.length < 32 || !/^\d+$/.test(ts) || !/^[a-f0-9]{32}$/.test(nonce) ||
    Math.abs(Date.now() / 1000 - Number(ts)) > WINDOW) return new Response("unauthorized", { status: 401 });

  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY) return new Response("too large", { status: 413 });
  const encoder = new TextEncoder();
  const bodyHash = hex(await crypto.subtle.digest("SHA-256", body));
  const message = [request.method, url.pathname + url.search, ts, nonce, bodyHash].join("\n");
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  if (!safeEqual(expected, given)) return new Response("unauthorized", { status: 401 });
  if (!(await nonces.claim(nonce))) return new Response("replay detected", { status: 409 });

  const headers = new Headers();
  for (const name of FORWARD) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return upstream(target.origin + path + url.search, {
    method: request.method, headers, redirect: "manual",
    body: request.method === "GET" ? undefined : body,
  });
}

/** Durable Object: strongly consistent replay protection and a global rate limit. */
export class Guard {
  private hits: number[] = [];
  constructor(private state: any) {}
  async fetch(request: Request): Promise<Response> {
    const now = Date.now();
    this.hits = this.hits.filter((t) => now - t < 60_000);
    if (this.hits.length >= 120) return new Response("0");
    this.hits.push(now);
    const key = "n:" + new URL(request.url).searchParams.get("n");
    if (await this.state.storage.get(key)) return new Response("0");
    await this.state.storage.put(key, now);
    await this.state.storage.setAlarm(now + WINDOW * 2000);
    return new Response("1");
  }
  async alarm(): Promise<void> {
    const old = await this.state.storage.list({ prefix: "n:" });
    for (const [key, at] of old) if (Date.now() - (at as number) > WINDOW * 2000) await this.state.storage.delete(key);
  }
}

export default {
  async fetch(request: Request, env: any): Promise<Response> {
    const stub = env.GUARD.get(env.GUARD.idFromName("global"));
    const nonces: NonceStore = {
      claim: async (n) => (await (await stub.fetch("https://guard/?n=" + n)).text()) === "1",
    };
    return handle(request, env.SYLVIE_GATEWAY_SECRET, nonces);
  },
};
