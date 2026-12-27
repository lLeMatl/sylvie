export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      return new Response("Sylvie Pro Enterprise Ultra Fast AI", { status: 200 });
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
        ctx.waitUntil(sendMessage(token, chatId, "سلام! من دستیار هوش مصنوعی فوق‌سریع و حرفه‌ای شما هستم. هر پرسش یا دستوری دارید بفرمایید:"));
        return new Response("OK", { status: 200 });
      }

      // Delegate to ultra-low latency progressive streaming pipeline
      ctx.waitUntil(handleEnterpriseStreaming(token, chatId, userText, env));

      // Instant 200 OK acknowledgment to Telegram Webhook
      return new Response("OK", { status: 200 });
    } catch {
      return new Response("OK", { status: 200 });
    }
  }
};

async function handleEnterpriseStreaming(token, chatId, userText, env) {
  // Fire typing status in parallel
  fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action: "typing" })
  }).catch(() => {});

  const apiKey = env.AI_API_KEY || "sk-ahura2232";
  const baseUrl = (env.AI_BASE_URL || "https://ahura.site/v1").replace(/\/+$/, "");
  const model = env.AI_MODEL || "puta";

  let messageId = null;
  let accumulatedText = "";
  let lastEditTime = 0;
  let isInitialSent = false;
  let isEditing = false;
  let hasPendingEdit = false;

  try {
    const streamResp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
        "Accept": "text/event-stream"
      },
      body: JSON.stringify({
        model: model,
        messages: [
          {
            role: "system",
            content: "You are an elite, highly intelligent AI assistant. Provide articulate, well-structured, insightful, and comprehensive answers. Use clear formatting, bullet points, and code blocks where appropriate. Always respond directly in the user's language without unnecessary filler."
          },
          { role: "user", content: userText }
        ],
        temperature: 0.65,
        stream: true
      })
    });

    if (streamResp.ok && streamResp.body) {
      const reader = streamResp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      const queueEdit = async () => {
        if (isEditing || !messageId) {
          hasPendingEdit = true;
          return;
        }
        isEditing = true;
        hasPendingEdit = false;
        lastEditTime = Date.now();
        await editMessage(token, chatId, messageId, accumulatedText + " ✍️").catch(() => {});
        isEditing = false;
        if (hasPendingEdit && Date.now() - lastEditTime >= 850) {
          queueEdit();
        }
      };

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

              // Trigger initial message immediately on first 15 characters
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

      // Final finalize update without the typing indicator
      if (accumulatedText.trim()) {
        if (messageId) {
          // ensure any pending edit finishes before final polish
          await editMessage(token, chatId, messageId, accumulatedText.trim());
        } else {
          await sendMessage(token, chatId, accumulatedText.trim());
        }
        return;
      }
    }

    // Fallback if streaming endpoint is unavailable
    const fallbackResp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: model,
        messages: [
          {
            role: "system",
            content: "You are an elite, highly intelligent AI assistant. Provide articulate, well-structured, insightful, and comprehensive answers directly in the user's language."
          },
          { role: "user", content: userText }
        ],
        temperature: 0.65,
        stream: false
      })
    });

    if (fallbackResp.ok) {
      const data = await fallbackResp.json();
      const reply = data?.choices?.[0]?.message?.content || "پاسخی دریافت نشد.";
      await sendMessage(token, chatId, reply);
    } else {
      await sendMessage(token, chatId, "سرور هوش مصنوعی در دسترس نیست، لطفاً لحظاتی دیگر تلاش فرمایید.");
    }
  } catch (err) {
    await sendMessage(token, chatId, "خطا در پردازش سریع پیام: " + err.message);
  }
}

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function markdownToTelegramHtml(md) {
  let text = escapeHtml(md);

  // Triple backtick code blocks: ```lang ... ```
  text = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (match, lang, code) => {
    return `<pre><code>${code}</code></pre>`;
  });

  // Inline code: `code`
  text = text.replace(/`([^`]+)`/g, "<code>$1</code>");

  // Bold: **text**
  text = text.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");

  // Italic: *text* or _text_
  text = text.replace(/(^|[^\*])\*([^\*]+)\*([^\*]|$)/g, "$1<i>$2</i>$3");
  text = text.replace(/(^|[^_])_([^_]+)_([^_]|$)/g, "$1<i>$2</i>$3");

  return text;
}

async function sendMessage(token, chatId, text) {
  const html = markdownToTelegramHtml(text);
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: html,
      parse_mode: "HTML"
    })
  });

  if (!res.ok) {
    return fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: text
      })
    });
  }
  return res;
}

async function editMessage(token, chatId, messageId, text) {
  const html = markdownToTelegramHtml(text);
  const res = await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text: html,
      parse_mode: "HTML"
    })
  });

  if (!res.ok) {
    return fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        text: text
      })
    });
  }
  return res;
}
