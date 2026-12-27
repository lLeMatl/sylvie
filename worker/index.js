export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      return new Response("Sylvie Pro Ultra Fast Bot", { status: 200 });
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
        ctx.waitUntil(sendMessage(token, chatId, "سلام! به دستیار هوش مصنوعی پرسرعت و حرفه‌ای خوش آمدید. هر سوالی دارید بفرمایید:"));
        return new Response("OK", { status: 200 });
      }

      // Delegate to ultra-fast progressive streaming handler
      ctx.waitUntil(handleUltraFastStreaming(token, chatId, userText, env));

      // Instant 200 OK acknowledgment to Telegram Webhook
      return new Response("OK", { status: 200 });
    } catch {
      return new Response("OK", { status: 200 });
    }
  }
};

async function handleUltraFastStreaming(token, chatId, userText, env) {
  // Fire-and-forget immediate typing status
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
            content: "You are an expert, articulate AI assistant. Provide high-quality, comprehensive, and well-structured answers with natural language. Respond directly and clearly in the user's language."
          },
          { role: "user", content: userText }
        ],
        temperature: 0.7,
        stream: true
      })
    });

    if (streamResp.ok && streamResp.body) {
      const reader = streamResp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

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

              // Send the initial placeholder message as soon as first 30 characters arrive
              if (!isInitialSent && accumulatedText.length >= 30) {
                isInitialSent = true;
                lastEditTime = now;
                const sendRes = await sendMessage(token, chatId, accumulatedText + " ✍️");
                const sendData = await sendRes.json().catch(() => ({}));
                if (sendData?.result?.message_id) {
                  messageId = sendData.result.message_id;
                }
              }
              // Progressively update message every ~900ms to stay within Telegram rate limits while giving live typing effect
              else if (messageId && now - lastEditTime >= 950) {
                lastEditTime = now;
                editMessage(token, chatId, messageId, accumulatedText + " ✍️").catch(() => {});
              }
            }
          } catch {}
        }
      }

      // Final finalize update
      if (accumulatedText.trim()) {
        if (messageId) {
          await editMessage(token, chatId, messageId, accumulatedText.trim());
        } else {
          await sendMessage(token, chatId, accumulatedText.trim());
        }
        return;
      }
    }

    // Fallback if stream was empty or failed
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
            content: "You are an expert, articulate AI assistant. Provide high-quality, comprehensive, and well-structured answers directly in the user's language."
          },
          { role: "user", content: userText }
        ],
        temperature: 0.7,
        stream: false
      })
    });

    if (fallbackResp.ok) {
      const data = await fallbackResp.json();
      const reply = data?.choices?.[0]?.message?.content || "پاسخی دریافت نشد.";
      await sendMessage(token, chatId, reply);
    } else {
      await sendMessage(token, chatId, "سرور هوش مصنوعی در حال حاضر شلوغ است. لطفاً چند لحظه دیگر تلاش کنید.");
    }
  } catch (err) {
    await sendMessage(token, chatId, "خطا در برقراری ارتباط سریع: " + err.message);
  }
}

async function sendMessage(token, chatId, text) {
  return fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: text,
      parse_mode: "Markdown"
    })
  }).then(res => {
    // If Markdown parsing fails due to special characters, fallback to plain text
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
  });
}

async function editMessage(token, chatId, messageId, text) {
  return fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text: text,
      parse_mode: "Markdown"
    })
  }).then(res => {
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
  });
}
