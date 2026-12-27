// Provider registry and routing for the merged Sylvie Worker.
//
// Moved out of the Telegram pipeline (index.js) so provider selection
// lives in one auditable place. All credentials come exclusively from
// environment secrets — never hard-code API keys in source. Providers
// whose key is not configured are omitted; the keyless backup providers
// are always available so the bot keeps answering with zero config,
// and local skills (see ../skills.js) cover the deterministic commands.

export const providerRegistry = {
  "groq-gptoss":      { name: "Groq LPU (GPT-OSS 20B)", tier: "fast", score: 115, latency: 380, ok: 0, fail: 0 },
  "crowllm-nemotron": { name: "CrowLLM Nemotron 550B", tier: "uncensored", score: 108, latency: 700, ok: 0, fail: 0 },
  "gemini-flash":     { name: "Google Gemini 3.5 Flash", tier: "smart", score: 105, latency: 490, ok: 0, fail: 0 },
  "crowllm-particle": { name: "CrowLLM Particle 1",    tier: "uncensored", score: 100, latency: 780, ok: 0, fail: 0 },
  "kitani-qwen4":     { name: "Kitani Qwen4 35B",      tier: "uncensored", score: 96, latency: 820, ok: 0, fail: 0 },
  "kitani-qwen38":    { name: "Kitani Qwen3.8 27B",    tier: "uncensored", score: 92, latency: 850, ok: 0, fail: 0 },
  "infercom-gptoss":  { name: "Infercom GPT-OSS 120B", tier: "smart", score: 86, latency: 740, ok: 0, fail: 0 },
  "openai-env":       { name: "OpenAI-compatible (env)", tier: "smart", score: 102, latency: 550, ok: 0, fail: 0 },
  "pollinations":     { name: "Pollinations AI",       tier: "backup", score: 72, latency: 1020, ok: 0, fail: 0 },
  "kilo-free":        { name: "Kilo Gateway",          tier: "backup", score: 68, latency: 1180, ok: 0, fail: 0 },
};

export function recordStats(id, latency, isSuccess) {
  const p = providerRegistry[id];
  if (!p) return;
  if (isSuccess) {
    p.ok++;
    p.latency = Math.round((p.latency * 0.7) + (latency * 0.3));
    p.score = Math.min(160, p.score + 2 + (latency < 900 ? 1 : 0));
  } else {
    p.fail++;
    p.score = Math.max(10, p.score - 15);
  }
}

export function buildProviders(env = {}) {
  const providers = [];
  if (env.GROQ_API_KEY) {
    providers.push({
      id: "groq-gptoss", tier: "fast", type: "openai",
      url: "https://api.groq.com/openai/v1/chat/completions",
      key: env.GROQ_API_KEY, model: "openai/gpt-oss-20b",
    });
  }
  if (env.CROWLLM_API_KEY) {
    providers.push({
      id: "crowllm-nemotron", tier: "uncensored", type: "openai",
      url: "https://crowllm.com/v1/chat/completions",
      key: env.CROWLLM_API_KEY, model: "nemotron-3-ultra-550b-a55b-uncensored:free",
    });
    providers.push({
      id: "crowllm-particle", tier: "uncensored", type: "openai",
      url: "https://crowllm.com/v1/chat/completions",
      key: env.CROWLLM_API_KEY, model: "particle-1-uncensored:free",
    });
  }
  if (env.GEMINI_API_KEY) {
    providers.push({
      id: "gemini-flash", tier: "smart", type: "gemini",
      url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${env.GEMINI_API_KEY}`,
      key: env.GEMINI_API_KEY, model: "gemini-3.5-flash-lite",
    });
  }
  if (env.KITANI_API_KEY) {
    providers.push({
      id: "kitani-qwen4", tier: "uncensored", type: "openai",
      url: "https://api.kitani.ai/v1/chat/completions",
      key: env.KITANI_API_KEY, model: "qwen/qwen4-35b-a3b-uncensored",
    });
    providers.push({
      id: "kitani-qwen38", tier: "uncensored", type: "openai",
      url: "https://api.kitani.ai/v1/chat/completions",
      key: env.KITANI_API_KEY, model: "qwen/qwen3.8-27b-uncensored",
    });
  }
  if (env.INFERCOM_API_KEY) {
    providers.push({
      id: "infercom-gptoss", tier: "smart", type: "openai",
      url: "https://api.infercom.ai/v1/chat/completions",
      key: env.INFERCOM_API_KEY, model: "gpt-oss-120b",
    });
  }
  if (env.OPENAI_API_KEY) {
    const base = String(env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
    providers.push({
      id: "openai-env", tier: "smart", type: "openai",
      url: `${base}/chat/completions`,
      key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || "gpt-4o-mini",
    });
  }
  // Keyless backups: always available so the bot works with zero config.
  providers.push({
    id: "pollinations", tier: "backup", type: "openai",
    url: "https://text.pollinations.ai/openai/chat/completions",
    key: null, model: "gpt-oss-20b",
  });
  providers.push({
    id: "kilo-free", tier: "backup", type: "openai",
    url: "https://ai-gateway.kilo.ai/api/v1/chat/completions",
    key: null, model: "kilo-auto/free",
  });
  return providers;
}

export function getOrderedProviders(env, targetMode = "auto") {
  const allProviders = buildProviders(env);
  if (targetMode === "uncensored") {
    return allProviders.filter(p => p.tier === "uncensored").concat(allProviders.filter(p => p.tier !== "uncensored"));
  } else if (targetMode === "fast") {
    return allProviders.filter(p => p.tier === "fast").concat(allProviders.filter(p => p.tier !== "fast"));
  } else if (targetMode === "smart") {
    return allProviders.filter(p => p.tier === "smart").concat(allProviders.filter(p => p.tier !== "smart"));
  }
  return allProviders.sort((a, b) => (providerRegistry[b.id]?.score || 0) - (providerRegistry[a.id]?.score || 0));
}
