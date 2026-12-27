/**
 * Sylvie Cloudflare Worker:
 * 1. Full Telegram Bot Serverless Webhook Engine:
 *    - Receives updates from Telegram directly via POST /webhook or POST /telegram
 *    - Connects directly to Ahura AI API (https://ahura.site/v1/chat/completions)
 *    - Responds immediately to the owner (ID: 8987218679)
 *    - Setup endpoint: GET /setup-webhook registers the Cloudflare Worker URL with Telegram Bot API
 * 2. Original Gateway Relay (/relay/...) for signed requests
 */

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

export async function handleRelay(request: Request, secret: string, nonces: NonceStore, upstream: typeof fetch = fetch): Promise<Response> {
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

// Helper: send Telegram message directly
async function sendTelegram(token: string, chatId: number | string, text: string): Promise<Response> {
  return fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
}

// Helper: call AI Model (Ahura AI or OpenAI-compatible)
async function callAI(prompt: string, env: any): Promise<string> {
  const apiKey = env.AI_API_KEY || "sk-ahura2232";
  const baseUrl = (env.AI_BASE_URL || "https://ahura.site/v1").replace(/\/+$/, "");
  const model = env.AI_MODEL || "puta";

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "authorization": `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: "You are Sylvie, a helpful and highly capable private AI assistant. Answer in the user's language concisely and accurately." },
        { role: "user", content: prompt },
      ],
      max_tokens: 2048,
      temperature: 0.4,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    return `❌ خطا در ارتباط با مدل هوش مصنوعی (${res.status}): ${errText.slice(0, 150)}`;
  }
  const data: any = await res.json();
  return data?.choices?.[0]?.message?.content || "(پاسخی دریافت نشد)";
}

/** Durable Object: rate limit and replay store */
export class Guard {
  private hits: number[] = [];
  private state: any;
  constructor(state: any) {
    this.state = state;
  }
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
    const url = new URL(request.url);

    // 1. Health & status endpoint
    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response(JSON.stringify({ status: "ok", service: "sylvie-cloudflare-worker", time: new Date().toISOString() }), {
        headers: { "content-type": "application/json" },
      });
    }

    // 2. Telegram Webhook Setup trigger
    if (url.pathname === "/setup-webhook") {
      const token = env.TELEGRAM_BOT_TOKEN;
      if (!token) return new Response("TELEGRAM_BOT_TOKEN is not configured in Cloudflare secrets", { status: 400 });
      const webhookUrl = `${url.origin}/webhook`;
      const tgRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: webhookUrl, drop_pending_updates: true }),
      });
      const result = await tgRes.json();
      return new Response(JSON.stringify({ webhook_registered: webhookUrl, telegram_response: result }, null, 2), {
        headers: { "content-type": "application/json" },
      });
    }

    // 3. Telegram Inbound Webhook
    if (request.method === "POST" && (url.pathname === "/webhook" || url.pathname === "/telegram")) {
      const token = env.TELEGRAM_BOT_TOKEN;
      if (!token) return new Response("Token missing", { status: 500 });

      let update: any;
      try {
        update = await request.json();
      } catch {
        return new Response("bad json", { status: 400 });
      }

      const msg = update?.message || update?.edited_message;
      if (!msg || !msg.chat) {
        return new Response("ok");
      }

      const chatId = msg.chat.id;
      const senderId = String(msg.from?.id || chatId);
      const ownerId = String(env.SYLVIE_TELEGRAM_OWNER_ID || "8987218679");

      // Check authorization (if owner configured, restrict; else allow and report ID)
      if (ownerId && senderId !== ownerId && String(chatId) !== ownerId) {
        await sendTelegram(token, chatId, `⛔ دسترسی غیرمجاز. شناسه تلگرام شما: ${senderId}`);
        return new Response("ok");
      }

      const text = (msg.text || "").trim();
      if (!text) {
        await sendTelegram(token, chatId, "سلام! من Sylvie هستم 🌱 لطفاً پیام متنی بفرستید.");
        return new Response("ok");
      }

      if (text === "/start" || text === "/help") {
        const welcome = "سلام، من Sylvie هستم 🌱 (مستقر بر Cloudflare Serverless Workers)\n\nآماده پاسخگویی و اجرای فرامین هوش مصنوعی هستم. هر سوال یا متنی دارید بنویسید.";
        await sendTelegram(token, chatId, welcome);
        return new Response("ok");
      }

      // Generate AI response directly on Cloudflare Edge
      try {
        const reply = await callAI(text, env);
        await sendTelegram(token, chatId, reply);
      } catch (err: any) {
        await sendTelegram(token, chatId, `❌ خطا در پردازش: ${err?.message || err}`);
      }

      return new Response("ok");
    }

    // 4. Relay endpoints (/relay/...)
    if (url.pathname.startsWith("/relay/")) {
      const stub = env.GUARD.get(env.GUARD.idFromName("global"));
      const nonces: NonceStore = {
        claim: async (n) => (await (await stub.fetch("https://guard/?n=" + n)).text()) === "1",
      };
      return handleRelay(request, env.SYLVIE_GATEWAY_SECRET, nonces);
    }

    return new Response("not found", { status: 404 });
  },
};
