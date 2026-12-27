export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      return new Response("Sylvie Pro Multi-Provider Smart AI Gateway is running", { status: 200 });
    }

    try {
      const update = await request.json();
      const message = update?.message || update?.edited_message;

      if (!message || !message.text || !message.chat?.id) {
        return new Response("OK", { status: 200 });
      }

      const chatId = message.chat.id;
      const userText = message.text.trim();
      const token = env.TELEGRAM_BOT_TOKEN;

      if (!token) return new Response("OK", { status: 200 });

      if (userText === "/start") {
        ctx.waitUntil(sendMessage(token, chatId, "سلام! من دستیار هوش مصنوعی هوشمند با سیستم مسیریابی چند ارائه‌دهنده (Multi-Provider Smart Router) هستم.\n\nبهترین مدل‌ها با سوئیچ خودکار، اولویت‌بندی کیفی و یادگیری خودکار فعال هستند. بفرمایید:"));
        return new Response("OK", { status: 200 });
      }

      // Execute non-blocking smart multi-provider pipeline
      ctx.waitUntil(handleMultiProviderChat(token, chatId, userText, env));

      return new Response("OK", { status: 200 });
    } catch {
      return new Response("OK", { status: 200 });
    }
  }
};

// Global in-memory score cache across worker invocations on the same edge node
const providerScores = {
  "crowllm-nemotron": { score: 100, successes: 0, failures: 0, avgLatency: 800 },
  "crowllm-particle": { score: 95, successes: 0, failures: 0, avgLatency: 850 },
  "kitani-qwen4":     { score: 92, successes: 0, failures: 0, avgLatency: 900 },
  "kitani-qwen38":    { score: 90, successes: 0, failures: 0, avgLatency: 900 },
  "groq-gptoss":      { score: 88, successes: 0, failures: 0, avgLatency: 400 },
  "gemini-flash":     { score: 85, successes: 0, failures: 0, avgLatency: 600 },
  "infercom-gptoss":  { score: 82, successes: 0, failures: 0, avgLatency: 750 },
  "pollinations":     { score: 70, successes: 0, failures: 0, avgLatency: 1200 },
  "kilo-free":        { score: 65, successes: 0, failures: 0, avgLatency: 1400 },
  "ovh-cloud":        { score: 60, successes: 0, failures: 0, avgLatency: 1500 }
};

function getProviders(env) {
  const providers = [];

  // CrowLLM (Keyed, Uncensored Strong)
  const crowKeys = [
    env.CROWLLM_API_KEY || "sk-VTdUE2FX722zOuWQxHXzIHr2sgypOqrpiBTFq5VGcVjnfqvD",
    "sk-pypknKEVEzQhpt4kzlouxUDWBf8P67b1vDMAgUiZZbsaY5qS",
    "sk-jjSqVvITdRwYxQ0j3OCFC9OAzVgHzqRr5o1hwihe9YtrSWMT",
    "sk-4WIeb55Jb67dGuM76b9tcCqZvTYhXxANQbH992J2zF4pWHY3"
  ];
  const activeCrowKey = crowKeys[Math.floor(Math.random() * crowKeys.length)];

  providers.push({
    id: "crowllm-nemotron",
    name: "CrowLLM Nemotron 3 Ultra",
    type: "openai",
    url: "https://crowllm.com/v1/chat/completions",
    key: activeCrowKey,
    model: "nemotron-3-ultra-550b-a55b-uncensored:free",
    weight: providerScores["crowllm-nemotron"].score
  });

  providers.push({
    id: "crowllm-particle",
    name: "CrowLLM Particle 1",
    type: "openai",
    url: "https://crowllm.com/v1/chat/completions",
    key: activeCrowKey,
    model: "particle-1-uncensored:free",
    weight: providerScores["crowllm-particle"].score
  });

  // Kitani (Keyed, Uncensored Free)
  const kitaniKey = env.KITANI_API_KEY || "sk_kitani_p41M3cdzsDFUoKG9qrM-sh3ICEMJEpQ2cfGJxldB_78";
  providers.push({
    id: "kitani-qwen4",
    name: "Kitani Qwen4 35B",
    type: "openai",
    url: "https://api.kitani.ai/v1/chat/completions",
    key: kitaniKey,
    model: "qwen/qwen4-35b-a3b-uncensored",
    weight: providerScores["kitani-qwen4"].score
  });

  providers.push({
    id: "kitani-qwen38",
    name: "Kitani Qwen3.8 27B",
    type: "openai",
    url: "https://api.kitani.ai/v1/chat/completions",
    key: kitaniKey,
    model: "qwen/qwen3.8-27b-uncensored",
    weight: providerScores["kitani-qwen38"].score
  });

  // Groq (Ultra-fast, Smart Free)
  const groqKey = env.GROQ_API_KEY || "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";
  providers.push({
    id: "groq-gptoss",
    name: "Groq LPU Engine",
    type: "openai",
    url: "https://api.groq.com/openai/v1/chat/completions",
    key: groqKey,
    model: "openai/gpt-oss-20b",
    weight: providerScores["groq-gptoss"].score
  });

  // Gemini (Official Smart Free)
  const geminiKey = env.GEMINI_API_KEY || "AQ.Ab8RN6J_Zelp1i99bUN7krTyWunqrxnQYXfc2OOhpYw1LBHmdA";
  providers.push({
    id: "gemini-flash",
    name: "Google Gemini 3.5 Flash",
    type: "gemini",
    url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`,
    key: geminiKey,
    model: "gemini-3.5-flash-lite",
    weight: providerScores["gemini-flash"].score
  });

  // Infercom (Smart Keyed)
  const infercomKey = env.INFERCOM_API_KEY || "1a354356-a3e7-4431-ada4-ba5278d812a7";
  providers.push({
    id: "infercom-gptoss",
    name: "Infercom GPT-OSS 120B",
    type: "openai",
    url: "https://api.infercom.ai/v1/chat/completions",
    key: infercomKey,
    model: "gpt-oss-120b",
    weight: providerScores["infercom-gptoss"].score
  });

  // Pollinations (No key fallback)
  providers.push({
    id: "pollinations",
    name: "Pollinations AI",
    type: "openai",
    url: "https://text.pollinations.ai/openai/chat/completions",
    key: null,
    model: "gpt-oss-20b",
    weight: providerScores["pollinations"].score
  });

  // Kilo Gateway (No key fallback)
  providers.push({
    id: "kilo-free",
    name: "Kilo Gateway",
    type: "openai",
    url: "https://ai-gateway.kilo.ai/api/v1/chat/completions",
    key: null,
    model: "kilo-auto/free",
    weight: providerScores["kilo-free"].score
  });

  // OVHcloud (EU fallback)
  providers.push({
    id: "ovh-cloud",
    name: "OVHcloud AI Endpoint",
    type: "openai",
    url: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions",
    key: null,
    model: "gpt-oss-120b",
    weight: providerScores["ovh-cloud"].score
  });

  // Sort providers by learned adaptive score (descending)
  return providers.sort((a, b) => b.weight - a.weight);
}

async function handleMultiProviderChat(token, chatId, userText, env) {
  fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action: "typing" })
  }).catch(() => {});

  const providers = getProviders(env);

  let messageId = null;
  let accumulatedText = "";
  let lastEditTime = 0;
  let isInitialSent = false;
  let isEditing = false;

  const queueEdit = async () => {
    if (isEditing || !messageId) return;
    isEditing = true;
    lastEditTime = Date.now();
    await editMessage(token, chatId, messageId, accumulatedText + " ✍️").catch(() => {});
    isEditing = false;
  };

  for (const provider of providers) {
    const startTime = Date.now();
    try {
      if (provider.type === "gemini") {
        const resp = await fetch(provider.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: userText }] }],
            generationConfig: { temperature: 0.7 }
          })
        });

        if (resp.ok) {
          const data = await resp.json();
          const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (reply && reply.trim()) {
            recordSuccess(provider.id, Date.now() - startTime);
            await sendMessage(token, chatId, reply.trim());
            return;
          }
        }
        recordFailure(provider.id);
        continue;
      }

      // OpenAI-compatible providers with streaming
      const headers = {
        "Content-Type": "application/json",
        "Accept": "text/event-stream"
      };
      if (provider.key) {
        headers["Authorization"] = `Bearer ${provider.key}`;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);

      const resp = await fetch(provider.url, {
        method: "POST",
        headers: headers,
        body: JSON.stringify({
          model: provider.model,
          messages: [
            {
              role: "system",
              content: "You are an elite, highly articulate AI assistant. Deliver comprehensive, structured, and insightful answers directly in the user's language."
            },
            { role: "user", content: userText }
          ],
          temperature: 0.7,
          stream: true
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!resp.ok) {
        recordFailure(provider.id);
        continue; // Seamless failover to next best provider
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      accumulatedText = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data:")) continue;
          const dataStr = trimmed.slice(5).trim();
          if (dataStr === "[DONE]") break;

          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (delta) {
              accumulatedText += delta;
              const now = Date.now();

              if (!isInitialSent && accumulatedText.length >= 15) {
                isInitialSent = true;
                lastEditTime = now;
                const sendRes = await sendMessage(token, chatId, accumulatedText + " ✍️");
                const sendData = await sendRes.json().catch(() => ({}));
                if (sendData?.result?.message_id) {
                  messageId = sendData.result.message_id;
                }
              } else if (messageId && now - lastEditTime >= 850) {
                queueEdit();
              }
            }
          } catch {}
        }
      }

      if (accumulatedText.trim()) {
        recordSuccess(provider.id, Date.now() - startTime);
        if (messageId) {
          await editMessage(token, chatId, messageId, accumulatedText.trim());
        } else {
          await sendMessage(token, chatId, accumulatedText.trim());
        }
        return; // Complete!
      } else {
        recordFailure(provider.id);
      }
    } catch {
      recordFailure(provider.id);
      // Automatically try next provider in priority chain
    }
  }

  // If all providers failed
  await sendMessage(token, chatId, "تمامی ارائه‌دهنده‌های هوش مصنوعی در این لحظه پاسخگو نبودند. لطفاً لحظاتی بعد تلاش فرمایید.");
}

// Adaptive learning score functions
function recordSuccess(providerId, latency) {
  const stat = providerScores[providerId];
  if (!stat) return;
  stat.successes++;
  stat.avgLatency = Math.round((stat.avgLatency * 0.7) + (latency * 0.3));
  // Reward fast and successful responses up to 150 points
  stat.score = Math.min(150, stat.score + 2 + (latency < 1000 ? 1 : 0));
}

function recordFailure(providerId) {
  const stat = providerScores[providerId];
  if (!stat) return;
  stat.failures++;
  // Penalize failures so next requests choose faster/healthier alternatives
  stat.score = Math.max(10, stat.score - 12);
}

function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function markdownToTelegramHtml(md) {
  let text = escapeHtml(md);
  text = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (match, lang, code) => `<pre><code>${code}</code></pre>`);
  text = text.replace(/`([^`]+)`/g, "<code>$1</code>");
  text = text.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  text = text.replace(/(^|[^\*])\*([^\*]+)\*([^\*]|$)/g, "$1<i>$2</i>$3");
  text = text.replace(/(^|[^_])_([^_]+)_([^_]|$)/g, "$1<i>$2</i>$3");
  return text;
}

async function sendMessage(token, chatId, text) {
  const html = markdownToTelegramHtml(text);
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: "HTML" })
  });
  if (!res.ok) {
    return fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: text })
    });
  }
  return res;
}

async function editMessage(token, chatId, messageId, text) {
  const html = markdownToTelegramHtml(text);
  const res = await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, message_id: messageId, text: html, parse_mode: "HTML" })
  });
  if (!res.ok) {
    return fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, message_id: messageId, text: text })
    });
  }
  return res;
}
