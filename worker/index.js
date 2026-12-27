export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      return new Response("Sylvie Master Edition AI is operational", { status: 200 });
    }

    try {
      const update = await request.json();
      const message = update?.message || update?.edited_message;

      if (!message || !message.chat?.id) {
        return new Response("OK", { status: 200 });
      }

      const chatId = message.chat.id;
      const token = env.TELEGRAM_BOT_TOKEN;
      if (!token) return new Response("OK", { status: 200 });

      // 1. Text message handling
      if (message.text) {
        const text = message.text.trim();

        if (text === "/start") {
          const welcome = `<b>سلام! به نسخه پیشرفته و چندحالته Sylvie Master Edition خوش آمدید ⚡️</b>\n\n` +
            `🔹 <b>توانایی‌ها:</b>\n` +
            `• تحلیل متن و پاسخ بلادرنگ با بهترین مدل‌های هوش مصنوعی\n` +
            `• بینایی ماشین (Vision): کافیست هر تصویری را بفرستید تا تحلیل و تشریح شود\n` +
            `• پردازش صوت (Voice): وویس بفرستید تا بشنود و پاسخ دهد (Groq Whisper Turbo)\n` +
            `• حافظه مکالمه و سوئیچ هوشمند بین ارائه‌دهنده‌ها\n\n` +
            `📌 <b>دستورات:</b>\n` +
            `• <code>/status</code> : جدول رتبه‌بندی و پایش زنده مدل‌ها\n` +
            `• <code>/clear</code> : پاکسازی تاریخچه و ریست حافظه مکالمه\n\n` +
            `می‌توانید متن بفرستید، عکس ارسال کنید، یا وویس بگیرید:`;
          ctx.waitUntil(sendMessage(token, chatId, welcome));
          return new Response("OK", { status: 200 });
        }

        if (text === "/status") {
          ctx.waitUntil(sendStatusReport(token, chatId));
          return new Response("OK", { status: 200 });
        }

        if (text === "/clear") {
          chatMemory[chatId] = [];
          ctx.waitUntil(sendMessage(token, chatId, "🧹 حافظه مکالمه با موفقیت ریست شد."));
          return new Response("OK", { status: 200 });
        }

        ctx.waitUntil(handleUnifiedAiPipeline(token, chatId, text, env));
        return new Response("OK", { status: 200 });
      }

      // 2. Vision handling (Photo message)
      if (message.photo && message.photo.length > 0) {
        const highestResPhoto = message.photo[message.photo.length - 1];
        const caption = message.caption || "این تصویر را به طور کامل، دقیق و ساختاریافته تحلیل و شرح بده.";
        ctx.waitUntil(handleVisionPipeline(token, chatId, highestResPhoto.file_id, caption, env));
        return new Response("OK", { status: 200 });
      }

      // 3. Audio / Voice handling
      if (message.voice || message.audio) {
        const fileId = message.voice?.file_id || message.audio?.file_id;
        ctx.waitUntil(handleVoicePipeline(token, chatId, fileId, env));
        return new Response("OK", { status: 200 });
      }

      return new Response("OK", { status: 200 });
    } catch {
      return new Response("OK", { status: 200 });
    }
  }
};

const chatMemory = {};

const providerRegistry = {
  "groq-gptoss":      { name: "Groq LPU (GPT-OSS 20B)", score: 110, latency: 420, ok: 0, fail: 0 },
  "crowllm-nemotron": { name: "CrowLLM Nemotron 550B", score: 105, latency: 750, ok: 0, fail: 0 },
  "gemini-flash":     { name: "Google Gemini 3.5 Flash",score: 102, latency: 540, ok: 0, fail: 0 },
  "crowllm-particle": { name: "CrowLLM Particle 1",    score: 100, latency: 800, ok: 0, fail: 0 },
  "kitani-qwen4":     { name: "Kitani Qwen4 35B",      score: 95, latency: 850, ok: 0, fail: 0 },
  "kitani-qwen38":    { name: "Kitani Qwen3.8 27B",    score: 92, latency: 890, ok: 0, fail: 0 },
  "infercom-gptoss":  { name: "Infercom GPT-OSS 120B", score: 85, latency: 780, ok: 0, fail: 0 },
  "pollinations":     { name: "Pollinations AI",       score: 72, latency: 1100, ok: 0, fail: 0 },
  "kilo-free":        { name: "Kilo Gateway",          score: 68, latency: 1250, ok: 0, fail: 0 }
};

function getOrderedProviders(env) {
  const crowKeys = [
    "sk-VTdUE2FX722zOuWQxHXzIHr2sgypOqrpiBTFq5VGcVjnfqvD",
    "sk-pypknKEVEzQhpt4kzlouxUDWBf8P67b1vDMAgUiZZbsaY5qS",
    "sk-jjSqVvITdRwYxQ0j3OCFC9OAzVgHzqRr5o1hwihe9YtrSWMT",
    "sk-4WIeb55Jb67dGuM76b9tcCqZvTYhXxANQbH992J2zF4pWHY3"
  ];
  const activeCrowKey = crowKeys[Math.floor(Math.random() * crowKeys.length)];

  const providers = [
    {
      id: "groq-gptoss",
      type: "openai",
      url: "https://api.groq.com/openai/v1/chat/completions",
      key: env.GROQ_API_KEY || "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",
      model: "openai/gpt-oss-20b"
    },
    {
      id: "crowllm-nemotron",
      type: "openai",
      url: "https://crowllm.com/v1/chat/completions",
      key: activeCrowKey,
      model: "nemotron-3-ultra-550b-a55b-uncensored:free"
    },
    {
      id: "gemini-flash",
      type: "gemini",
      url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${env.GEMINI_API_KEY || "AQ.Ab8RN6J_Zelp1i99bUN7krTyWunqrxnQYXfc2OOhpYw1LBHmdA"}`,
      key: env.GEMINI_API_KEY || "AQ.Ab8RN6J_Zelp1i99bUN7krTyWunqrxnQYXfc2OOhpYw1LBHmdA",
      model: "gemini-3.5-flash-lite"
    },
    {
      id: "crowllm-particle",
      type: "openai",
      url: "https://crowllm.com/v1/chat/completions",
      key: activeCrowKey,
      model: "particle-1-uncensored:free"
    },
    {
      id: "kitani-qwen4",
      type: "openai",
      url: "https://api.kitani.ai/v1/chat/completions",
      key: env.KITANI_API_KEY || "sk_kitani_p41M3cdzsDFUoKG9qrM-sh3ICEMJEpQ2cfGJxldB_78",
      model: "qwen/qwen4-35b-a3b-uncensored"
    },
    {
      id: "kitani-qwen38",
      type: "openai",
      url: "https://api.kitani.ai/v1/chat/completions",
      key: env.KITANI_API_KEY || "sk_kitani_p41M3cdzsDFUoKG9qrM-sh3ICEMJEpQ2cfGJxldB_78",
      model: "qwen/qwen3.8-27b-uncensored"
    },
    {
      id: "infercom-gptoss",
      type: "openai",
      url: "https://api.infercom.ai/v1/chat/completions",
      key: env.INFERCOM_API_KEY || "1a354356-a3e7-4431-ada4-ba5278d812a7",
      model: "gpt-oss-120b"
    },
    {
      id: "pollinations",
      type: "openai",
      url: "https://text.pollinations.ai/openai/chat/completions",
      key: null,
      model: "gpt-oss-20b"
    },
    {
      id: "kilo-free",
      type: "openai",
      url: "https://ai-gateway.kilo.ai/api/v1/chat/completions",
      key: null,
      model: "kilo-auto/free"
    }
  ];

  return providers.sort((a, b) => (providerRegistry[b.id]?.score || 0) - (providerRegistry[a.id]?.score || 0));
}

async function handleUnifiedAiPipeline(token, chatId, userText, env) {
  fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action: "typing" })
  }).catch(() => {});

  if (!chatMemory[chatId]) chatMemory[chatId] = [];
  chatMemory[chatId].push({ role: "user", content: userText });
  if (chatMemory[chatId].length > 8) chatMemory[chatId] = chatMemory[chatId].slice(-8);

  const history = [
    {
      role: "system",
      content: "You are Sylvie, an elite, highly intelligent AI assistant. Provide articulate, well-structured, insightful, and comprehensive answers. Use clear formatting and code blocks where appropriate. Respond directly in the user's language."
    },
    ...chatMemory[chatId]
  ];

  const providers = getOrderedProviders(env);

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
            recordStats(provider.id, Date.now() - startTime, true);
            chatMemory[chatId].push({ role: "assistant", content: reply.trim() });
            await sendMessage(token, chatId, reply.trim());
            return;
          }
        }
        recordStats(provider.id, Date.now() - startTime, false);
        continue;
      }

      // OpenAI-compatible stream
      const headers = { "Content-Type": "application/json", "Accept": "text/event-stream" };
      if (provider.key) headers["Authorization"] = `Bearer ${provider.key}`;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 11000);

      const resp = await fetch(provider.url, {
        method: "POST",
        headers: headers,
        body: JSON.stringify({
          model: provider.model,
          messages: history,
          temperature: 0.7,
          stream: true
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!resp.ok) {
        recordStats(provider.id, Date.now() - startTime, false);
        continue;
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
                if (sendData?.result?.message_id) messageId = sendData.result.message_id;
              } else if (messageId && now - lastEditTime >= 850) {
                queueEdit();
              }
            }
          } catch {}
        }
      }

      if (accumulatedText.trim()) {
        recordStats(provider.id, Date.now() - startTime, true);
        chatMemory[chatId].push({ role: "assistant", content: accumulatedText.trim() });
        if (messageId) {
          await editMessage(token, chatId, messageId, accumulatedText.trim());
        } else {
          await sendMessage(token, chatId, accumulatedText.trim());
        }
        return;
      } else {
        recordStats(provider.id, Date.now() - startTime, false);
      }
    } catch {
      recordStats(provider.id, Date.now() - startTime, false);
    }
  }

  await sendMessage(token, chatId, "خطا در برقراری ارتباط با ارائه‌دهنده‌ها. لطفاً مجدداً امتحان نمایید.");
}

// Vision Processing Pipeline
async function handleVisionPipeline(token, chatId, fileId, caption, env) {
  await sendMessage(token, chatId, "👁 <i>تصویر دریافت شد؛ در حال پردازش بینایی ماشین...</i>");

  try {
    const fileInfo = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${fileId}`).then(r => r.json());
    const filePath = fileInfo?.result?.file_path;
    if (!filePath) {
      await sendMessage(token, chatId, "خطا در دریافت تصویر از تلگرام.");
      return;
    }

    const imageBuffer = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`).then(r => r.arrayBuffer());
    const base64Image = arrayBufferToBase64(imageBuffer);

    const geminiKey = env.GEMINI_API_KEY || "AQ.Ab8RN6J_Zelp1i99bUN7krTyWunqrxnQYXfc2OOhpYw1LBHmdA";
    const visionUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`;

    const resp = await fetch(visionUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: caption },
              {
                inline_data: {
                  mime_type: "image/jpeg",
                  data: base64Image
                }
              }
            ]
          }
        ],
        generationConfig: { temperature: 0.6 }
      })
    });

    if (resp.ok) {
      const data = await resp.json();
      const analysis = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (analysis && analysis.trim()) {
        await sendMessage(token, chatId, `🔍 <b>تحلیل تصویر:</b>\n\n${analysis.trim()}`);
        return;
      }
    }

    await sendMessage(token, chatId, "متاسفانه سرویس بینایی ماشین در این لحظه پاسخگو نبود.");
  } catch (err) {
    await sendMessage(token, chatId, "خطا در پردازش تصویر: " + err.message);
  }
}

// Audio / Voice Processing Pipeline
async function handleVoicePipeline(token, chatId, fileId, env) {
  await sendMessage(token, chatId, "🎙 <i>صوت دریافت شد؛ در حال تبدیل به متن...</i>");

  try {
    const fileInfo = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${fileId}`).then(r => r.json());
    const filePath = fileInfo?.result?.file_path;
    if (!filePath) {
      await sendMessage(token, chatId, "خطا در بارگیری صوت از سرور تلگرام.");
      return;
    }

    const audioBytes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`).then(r => r.arrayBuffer());
    const groqKey = env.GROQ_API_KEY || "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";

    const formData = new FormData();
    formData.append("file", new Blob([audioBytes], { type: "audio/ogg" }), "voice.ogg");
    formData.append("model", "whisper-large-v3-turbo");

    const sttResp = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${groqKey}` },
      body: formData
    });

    if (!sttResp.ok) {
      await sendMessage(token, chatId, "خطا در تبدیل صوت به متن.");
      return;
    }

    const sttData = await sttResp.json();
    const transcript = sttData?.text;

    if (!transcript || !transcript.trim()) {
      await sendMessage(token, chatId, "صدایی از پیام ارسالی تشخیص داده نشد.");
      return;
    }

    await sendMessage(token, chatId, `🗣 <b>متن گفتار شما:</b>\n<i>"${escapeHtml(transcript)}"</i>\n\n🤖 <i>در حال تولید پاسخ...</i>`);
    await handleUnifiedAiPipeline(token, chatId, transcript, env);
  } catch (err) {
    await sendMessage(token, chatId, "خطا در پردازش گفتار: " + err.message);
  }
}

async function sendStatusReport(token, chatId) {
  const sorted = Object.entries(providerRegistry).sort((a, b) => b[1].score - a[1].score);
  let report = "📊 <b>جدول پایش و یادگیری زنده ارائه‌دهنده‌ها:</b>\n\n";

  for (const [, data] of sorted) {
    report += `• <b>${data.name}</b>\n   امتیاز: <code>${data.score}</code> | تاخیر: <code>${data.latency}ms</code> | موفق: ${data.ok} | خطا: ${data.fail}\n`;
  }

  report += `\n<i>ربات بر اساس سرعت و نرخ پایداری، همواره بالاترین مدل را اولویت قرار می‌دهد.</i>`;
  await sendMessage(token, chatId, report);
}

function recordStats(id, latency, isSuccess) {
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

function arrayBufferToBase64(buffer) {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function markdownToTelegramHtml(md) {
  let text = escapeHtml(md);
  text = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (m, l, code) => `<pre><code>${code}</code></pre>`);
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
