// Provider registry and routing for the merged Sylvie Worker.
//
// Moved out of the Telegram pipeline (index.js) so provider selection
// lives in one auditable place. All credentials come exclusively from
// environment secrets — never hard-code API keys in source. Providers
// whose key is not configured are omitted; keyless/anonymous lanes are
// always available so the bot keeps answering with zero config, and
// local skills (see ../skills.js) cover the deterministic commands.
//
// Env naming follows the owner's MASTER ENV file (sections 1-4):
// <PROVIDER>_API_KEY / _BASE_URL / _MODEL, with CROWLLM_API_KEY_2..4 as
// a key pool and AI_* as the generic OpenAI-compatible slot. The
// GitHub deploy workflow can inject the whole file from a single
// SYLVIE_MASTER_ENV secret (allow-listed keys only).

export const providerRegistry = {
  "groq-gptoss":      { name: "Groq LPU (GPT-OSS 20B)", tier: "fast", score: 115, latency: 380, ok: 0, fail: 0 },
  "crowllm-nemotron": { name: "CrowLLM Nemotron 550B", tier: "uncensored", score: 108, latency: 700, ok: 0, fail: 0 },
  "gemini-flash":     { name: "Google Gemini 3.5 Flash", tier: "smart", score: 105, latency: 490, ok: 0, fail: 0 },
  "crowllm-particle": { name: "CrowLLM Particle 1",    tier: "uncensored", score: 100, latency: 780, ok: 0, fail: 0 },
  "crowllm-lightning": { name: "CrowLLM Lightning 30B", tier: "uncensored", score: 104, latency: 760, ok: 0, fail: 0 },
  "kitani-qwen4":     { name: "Kitani Qwen4 35B",      tier: "uncensored", score: 96, latency: 820, ok: 0, fail: 0 },
  "kitani-qwen38":    { name: "Kitani Qwen3.8 27B",    tier: "uncensored", score: 92, latency: 850, ok: 0, fail: 0 },
  "infercom-gptoss":  { name: "Infercom GPT-OSS 120B", tier: "smart", score: 86, latency: 740, ok: 0, fail: 0 },
  "ahura-env":        { name: "Ahura (env AI_*)",      tier: "smart", score: 98, latency: 650, ok: 0, fail: 0 },
  "openai-env":       { name: "OpenAI-compatible (env)", tier: "smart", score: 102, latency: 550, ok: 0, fail: 0 },
  "ovh-free":         { name: "OVHcloud (free, no key)", tier: "backup", score: 74, latency: 900, ok: 0, fail: 0 },
  "pollinations":     { name: "Pollinations AI",       tier: "backup", score: 72, latency: 1020, ok: 0, fail: 0 },
  "llm7-free":        { name: "LLM7 (anonymous)",      tier: "backup", score: 70, latency: 950, ok: 0, fail: 0 },
  "kilo-free":        { name: "Kilo Gateway",          tier: "backup", score: 68, latency: 1180, ok: 0, fail: 0 },
  "aihorde":          { name: "AI Horde (anonymous)",  tier: "backup", score: 58, latency: 2500, ok: 0, fail: 0 },
};

// Per-provider circuit breaker (lite): after CIRCUIT_FAIL_THRESHOLD
// consecutive failures a provider is skipped for a cooldown that
// doubles on every re-trip (capped); any success fully resets it.
// State is per-isolate, like the ok/fail counters above — enough to
// stop hammering a sick provider during an outage window.
const CIRCUIT_FAIL_THRESHOLD = 3;
const CIRCUIT_BASE_COOLDOWN_MS = 30000;
const CIRCUIT_MAX_COOLDOWN_MS = 240000;
const breakers = new Map();

function breakerFor(id) {
  let b = breakers.get(id);
  if (!b) {
    b = { consecFail: 0, trips: 0, openUntil: 0 };
    breakers.set(id, b);
  }
  return b;
}

export function isCircuitOpen(id, now = Date.now()) {
  const b = breakers.get(id);
  return !!b && b.openUntil > now;
}

// Cycle 78: self-heal remediations reset stale breakers directly.
export function resetCircuit(id) {
  const b = breakers.get(String(id));
  if (!b) return false;
  b.consecFail = 0;
  b.openUntil = 0;
  return true;
}

export function resetAllCircuits() {
  let n = 0;
  for (const b of breakers.values()) {
    if (b.openUntil > Date.now()) n += 1;
    b.consecFail = 0;
    b.openUntil = 0;
  }
  return n;
}

export function getCircuitStatus() {
  const now = Date.now();
  const status = {};
  for (const [id, b] of breakers) {
    status[id] = {
      open: b.openUntil > now,
      retryInMs: Math.max(0, b.openUntil - now),
      trips: b.trips,
    };
  }
  return status;
}

// Classify a provider failure before it touches stats/circuit state.
// Transient failures (408/409/425/429/529/5xx, network errors, timeouts
// and empty responses) are worth failing over from and count toward the
// circuit breaker. Other 4xx failures are permanent for this request
// shape (bad payload, bad key, wrong model): still fail over for this
// request, but do not trip the breaker — retrying the same provider
// with the same request cannot fix them.
export function classifyProviderFailure(failure) {
  const statusValue = typeof failure === "number"
    ? failure
    : (failure?.status ?? failure?.statusCode ?? null);
  const numericStatus = typeof statusValue === "string" && statusValue.trim() !== ""
    ? Number(statusValue)
    : statusValue;
  const status = Number.isFinite(numericStatus) ? numericStatus : null;
  if (failure === "empty" || failure?.kind === "empty" || status === 200) {
    return { kind: "empty", status: null, retryable: true, countsTowardCircuit: true };
  }
  if (
    status === 408 || status === 409 || status === 425 || status === 429 || status === 529 ||
    (typeof status === "number" && status >= 500 && status <= 599) ||
    typeof status !== "number"
  ) {
    return { kind: "transient", status, retryable: true, countsTowardCircuit: true };
  }
  if (status >= 400 && status < 500) {
    return { kind: "permanent", status, retryable: false, countsTowardCircuit: false };
  }
  return { kind: "transient", status, retryable: true, countsTowardCircuit: true };
}

export function recordStats(id, latency, isSuccess, failure, meta) {
  const p = providerRegistry[id];
  if (!p) return;
  const b = breakerFor(id);
  if (isSuccess) {
    p.ok++;
    p.lastFailureKind = "success";
    p.latency = Math.round((p.latency * 0.7) + (latency * 0.3));
    // Cycle 70: time-to-first-token EWMA (seeded from the static
    // latency guess) drives adaptive connect/first-token budgets so
    // a hung primary fails over in ~its own observed timescale
    // instead of a fixed multi-second timeout.
    if (meta && Number.isFinite(meta.ttftMs) && meta.ttftMs >= 0) {
      const seed = p.ttft ?? p.latency;
      p.ttft = Math.round(seed * 0.7 + meta.ttftMs * 0.3);
    }
    p.score = Math.min(160, p.score + 2 + (latency < 900 ? 1 : 0));
    b.consecFail = 0;
    b.trips = 0;
    b.openUntil = 0;
  } else {
    const classified = classifyProviderFailure(failure);
    p.fail++;
    p.lastFailureKind = classified.kind;
    p.score = Math.max(10, p.score - (classified.kind === "permanent" ? 5 : 15));
    if (!classified.countsTowardCircuit) return;
    b.consecFail++;
    if (b.consecFail >= CIRCUIT_FAIL_THRESHOLD) {
      b.trips++;
      const cooldown = Math.min(CIRCUIT_BASE_COOLDOWN_MS * 2 ** (b.trips - 1), CIRCUIT_MAX_COOLDOWN_MS);
      b.openUntil = Date.now() + cooldown;
      b.consecFail = 0;
      console.warn(JSON.stringify({ level: "warn", event: "circuit_open", provider: id, cooldownMs: cooldown }));
    }
  }
}

function baseUrl(value, fallback) {
  return String(value || fallback).replace(/\/+$/, "");
}

function chatCompletionsUrl(value, fallback) {
  return `${baseUrl(value, fallback)}/chat/completions`;
}

export function buildProviders(env = {}) {
  const providers = [];

  if (env.GROQ_API_KEY) {
    providers.push({
      id: "groq-gptoss", tier: "fast", type: "openai",
      url: chatCompletionsUrl(env.GROQ_BASE_URL, "https://api.groq.com/openai/v1"),
      key: env.GROQ_API_KEY, model: env.GROQ_MODEL || "openai/gpt-oss-20b",
    });
  }

  // CrowLLM key pool: CROWLLM_API_KEY plus _2/_3/_4 rotations.
  const crowKeys = [
    env.CROWLLM_API_KEY, env.CROWLLM_API_KEY_2, env.CROWLLM_API_KEY_3, env.CROWLLM_API_KEY_4,
  ].filter(Boolean);
  if (crowKeys.length) {
    const activeCrowKey = crowKeys[Math.floor(Math.random() * crowKeys.length)];
    const crowBase = env.CROWLLM_BASE_URL;
    providers.push({
      id: "crowllm-nemotron", tier: "uncensored", type: "openai",
      url: chatCompletionsUrl(crowBase, "https://crowllm.com/v1"),
      key: activeCrowKey, model: env.CROWLLM_MODEL_2 || "nemotron-3-ultra-550b-a55b-uncensored:free",
    });
    providers.push({
      id: "crowllm-particle", tier: "uncensored", type: "openai",
      url: chatCompletionsUrl(crowBase, "https://crowllm.com/v1"),
      key: activeCrowKey, model: env.CROWLLM_MODEL || "particle-1-uncensored:free",
    });
    providers.push({
      id: "crowllm-lightning", tier: "uncensored", type: "openai",
      url: chatCompletionsUrl(crowBase, "https://crowllm.com/v1"),
      key: activeCrowKey, model: env.CROWLLM_MODEL_3 || "nemotron-3.5-lightning-30b-a3b-uncensored:free",
    });
  }

  if (env.GEMINI_API_KEY) {
    const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    providers.push({
      id: "gemini-flash", tier: "smart", type: "gemini",
      // The key travels in the x-goog-api-key header (see index.js),
      // never in the URL, so it cannot leak into logs or error strings.
      url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      key: env.GEMINI_API_KEY, model,
    });
  }

  if (env.KITANI_API_KEY) {
    providers.push({
      id: "kitani-qwen38", tier: "uncensored", type: "openai",
      url: chatCompletionsUrl(env.KITANI_BASE_URL, "https://api.kitani.ai/v1"),
      key: env.KITANI_API_KEY, model: env.KITANI_MODEL || "qwen/qwen3.8-27b-uncensored",
    });
    providers.push({
      id: "kitani-qwen4", tier: "uncensored", type: "openai",
      url: chatCompletionsUrl(env.KITANI_BASE_URL, "https://api.kitani.ai/v1"),
      key: env.KITANI_API_KEY, model: env.KITANI_MODEL_2 || "qwen/qwen4-35b-a3b-uncensored",
    });
  }

  if (env.INFERCOM_API_KEY) {
    providers.push({
      id: "infercom-gptoss", tier: "smart", type: "openai",
      url: chatCompletionsUrl(env.INFERCOM_BASE_URL, "https://api.infercom.ai/v1"),
      key: env.INFERCOM_API_KEY, model: env.INFERCOM_MODEL || "gpt-oss-120b",
    });
  }

  // Generic owner gateway slot (MASTER ENV: AI_API_KEY/AI_BASE_URL/AI_MODEL).
  if (env.AI_API_KEY) {
    providers.push({
      id: "ahura-env", tier: "smart", type: "openai",
      url: chatCompletionsUrl(env.AI_BASE_URL, "https://ahura.site/v1"),
      key: env.AI_API_KEY, model: env.AI_MODEL || "puta",
    });
  }

  if (env.OPENAI_API_KEY) {
    providers.push({
      id: "openai-env", tier: "smart", type: "openai",
      url: chatCompletionsUrl(env.OPENAI_BASE_URL, "https://api.openai.com/v1"),
      key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || "gpt-4o-mini",
    });
  }

  // Keyless / anonymous lanes (always available, zero config).
  providers.push({
    id: "ovh-free", tier: "backup", type: "openai",
    url: chatCompletionsUrl(env.OVH_BASE_URL, "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1"),
    key: null, model: env.OVH_MODEL || "gpt-oss-120b",
  });
  providers.push({
    id: "llm7-free", tier: "backup", type: "openai",
    url: chatCompletionsUrl(env.LLM7_BASE_URL, "https://api.llm7.io/v1"),
    // Anonymous tier must send NO Authorization header (key stays null
    // unless the owner configured a free token).
    key: env.LLM7_API_KEY || null, model: env.LLM7_MODEL || "gpt-oss:20b",
  });
  providers.push({
    id: "pollinations", tier: "backup", type: "openai",
    url: chatCompletionsUrl(env.POLLINATIONS_BASE_URL, "https://text.pollinations.ai/openai"),
    key: null, model: env.POLLINATIONS_MODEL || "gpt-oss-20b",
  });
  providers.push({
    id: "kilo-free", tier: "backup", type: "openai",
    url: chatCompletionsUrl(env.KILO_BASE_URL, "https://ai-gateway.kilo.ai/api/v1"),
    key: null, model: env.KILO_MODEL || "kilo-auto/free",
  });
  providers.push({
    id: "aihorde", tier: "backup", type: "openai",
    url: chatCompletionsUrl(env.AIHORDE_BASE_URL, "https://oai.aihorde.net/v1"),
    key: env.AIHORDE_API_KEY || "0000000000", model: env.AIHORDE_MODEL || "koboldcpp/Apertus-v1.5-8B",
  });

  return providers;
}

// Adaptive per-provider time budgets (Cycle 70): derived from the
// observed TTFT EWMA with hard clamps, so healthy fast lanes fail
// over within ~2.5-4s while slow-but-honest lanes (anonymous free
// tiers) still get room. No samples yet -> the registry's static
// latency guess seeds the profile.
export function providerTimeoutProfile(id) {
  const p = providerRegistry[id];
  const ttft = p?.ttft ?? p?.latency ?? 800;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  return {
    connectMs: clamp(3 * ttft + 1500, 2500, 11000),
    firstTokenMs: clamp(4 * ttft + 2500, 4500, 16000),
    ttftMs: ttft,
  };
}

// Free-tier / zero-cost provider classification & <think> filter.
// Think-tag stripper adapted from nejib1/Free-LLM (MIT, router/src/filters.js)
// so free reasoning models (Nemotron, DeepSeek, Qwen, Kilo) never leak
// raw <think>...</think> scratchpads into Telegram chats.
export const FREE_KEYLESS_PROVIDER_IDS = new Set([
  "ovh-free",
  "llm7-free",
  "pollinations",
  "kilo-free",
  "aihorde",
]);

export const FREE_TIER_PROVIDER_IDS = new Set([
  ...FREE_KEYLESS_PROVIDER_IDS,
  "groq-gptoss",
  "gemini-flash",
  "crowllm-nemotron",
  "crowllm-particle",
  "crowllm-lightning",
  "kitani-qwen38",
  "kitani-qwen4",
  "infercom-gptoss",
]);

export function isFreeTierProvider(id) {
  return FREE_TIER_PROVIDER_IDS.has(String(id || ""));
}

export function createThinkStripper() {
  let inThink = false;
  let pending = "";
  const OPEN = /<think(?:ing)?>/i;
  const CLOSE = /<\/think(?:ing)?>/i;
  return {
    push(chunk) {
      let s = pending + String(chunk || "");
      pending = "";
      let out = "";
      while (s) {
        if (!inThink) {
          const m = s.match(OPEN);
          if (m) {
            if (m.index) out += s.slice(0, m.index);
            s = s.slice(m.index + m[0].length);
            inThink = true;
            continue;
          }
          const lt = s.lastIndexOf("<");
          if (lt >= 0 && s.length - lt < 11 && "<thinking>".startsWith(s.slice(lt).toLowerCase())) {
            if (lt) out += s.slice(0, lt);
            pending = s.slice(lt);
          } else {
            out += s;
          }
          s = "";
        } else {
          const m = s.match(CLOSE);
          if (m) {
            s = s.slice(m.index + m[0].length).replace(/^\s+/, "");
            inThink = false;
            continue;
          }
          const lt = s.lastIndexOf("<");
          if (lt >= 0 && s.length - lt < 12 && "</thinking>".startsWith(s.slice(lt).toLowerCase())) {
            pending = s.slice(lt);
          }
          s = "";
        }
      }
      return out;
    },
    flush() {
      const p = pending;
      pending = "";
      return inThink ? "" : p;
    },
  };
}

export function stripThinkingTokens(text) {
  const raw = String(text || "");
  if (!raw.includes("<")) return raw;
  const stripper = createThinkStripper();
  return (stripper.push(raw) + stripper.flush()).trim();
}

export function getOrderedProviders(env, targetMode = "auto") {
  const allProviders = buildProviders(env);
  let ordered;
  const byScore = (a, b) => (providerRegistry[b.id]?.score || 0) - (providerRegistry[a.id]?.score || 0);
  const tierFirst = (tier) =>
    allProviders.filter(p => p.tier === tier).sort(byScore).concat(allProviders.filter(p => p.tier !== tier));
  if (targetMode === "free") {
    // 100% free-tier priority: keyless + free-tier lanes ordered by
    // live score, omitting metered/paid slots (openai-env, ahura-env)
    // unless nothing free exists at all.
    const freeOnly = allProviders.filter((p) => isFreeTierProvider(p.id)).sort(byScore);
    ordered = freeOnly.length ? freeOnly : allProviders.sort(byScore);
  } else if (targetMode === "uncensored") {
    // Cycle 46: preferred tier is score-ordered (best uncensored
    // lane first: Nemotron 550B-class before the smaller lanes).
    ordered = tierFirst("uncensored");
  } else if (targetMode === "fast") {
    ordered = tierFirst("fast");
  } else if (targetMode === "strict") {
    // Strict-ethics mode (Cycle 45): no tier preference — plain
    // score ordering, same as auto; the strictness lives in the
    // system-prompt guidance, not provider selection.
    ordered = allProviders.sort(byScore);
  } else if (targetMode === "smart") {
    ordered = tierFirst("smart");
  } else {
    ordered = allProviders.sort(byScore);
  }
  // Fail fast around sick providers: skip any whose circuit is open.
  // If every provider is open, fall back to the full ordered list as a
  // last resort (a cooled-down provider may have recovered meanwhile).
  const now = Date.now();
  const closed = ordered.filter(p => !isCircuitOpen(p.id, now));
  return closed.length ? closed : ordered;
}
