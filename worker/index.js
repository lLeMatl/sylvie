export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      return new Response("Telegram AI Bot is running", { status: 200 });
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

      if (!token) {
        return new Response("OK", { status: 200 });
      }

      if (userText === "/start") {
        ctx.waitUntil(sendMessage(token, chatId, "سلام! من به هوش مصنوعی پرسرعت متصل هستم. بفرمایید:"));
        return new Response("OK", { status: 200 });
      }

      ctx.waitUntil(streamAiToTelegram(token, chatId, userText, env));
      return new Response("OK", { status: 200 });
    } catch {
      return new Response("OK", { status: 200 });
    }
  }
};

async function streamAiToTelegram(token, chatId, userText, env) {
  // Fire typing action immediately
  fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action: "typing" })
  }).catch(() => {});

  const apiKey = env.AI_API_KEY || "sk-ahura2232";
  const baseUrl = (env.AI_BASE_URL || "https://ahura.site/v1").replace(/\/+$/, "");
  const model = env.AI_MODEL || "puta";

  try {
    // 1. Try streaming response for minimum Time-To-First-Token (TTFT)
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
          { role: "system", content: "پاسخ‌ها را دقیق، کامل، روان و بدون مقدمه‌چینی اضافی بنویس." },
          { role: "user", content: userText }
        ],
        temperature: 0.7,
        stream: true
      })
    });

    if (streamResp.ok && streamResp.body) {
      const reader = streamResp.body.getReader();
      const decoder = new TextDecoder();
      let accumulated = "";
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
            if (delta) accumulated += delta;
          } catch {}
        }
      }

      if (accumulated.trim()) {
        await sendMessage(token, chatId, accumulated.trim());
        return;
      }
    }

    // 2. Fallback to standard fast completion if streaming is unsupported by upstream
    const fastResp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: model,
        messages: [
          { role: "system", content: "پاسخ‌ها را دقیق، کامل، روان و بدون مقدمه‌چینی اضافی بنویس." },
          { role: "user", content: userText }
        ],
        temperature: 0.7,
        stream: false
      })
    });

    if (fastResp.ok) {
      const data = await fastResp.json();
      const text = data?.choices?.[0]?.message?.content || "پاسخی دریافت نشد.";
      await sendMessage(token, chatId, text);
    } else {
      await sendMessage(token, chatId, "سرور هوش مصنوعی در دسترس نیست، لطفاً لحظاتی دیگر تلاش کنید.");
    }
  } catch (err) {
    await sendMessage(token, chatId, "خطا در پردازش سریع پیام: " + err.message);
  }
}

async function sendMessage(token, chatId, text) {
  return fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: text
    })
  });
}
