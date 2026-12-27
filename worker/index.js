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
        return new Response("No Bot Token", { status: 200 });
      }

      if (userText === "/start") {
        ctx.waitUntil(sendMessage(token, chatId, "سلام! من آماده گفتگو با هوش مصنوعی با حداکثر سرعت هستم. بفرمایید:"));
        return new Response("OK", { status: 200 });
      }

      // Handle AI generation asynchronously in background to not block Telegram webhook
      ctx.waitUntil(handleAiChat(token, chatId, userText, env));

      // Respond immediately (200 OK) to Telegram so it doesn't wait or retry
      return new Response("OK", { status: 200 });
    } catch (err) {
      return new Response("Error: " + err.message, { status: 200 });
    }
  }
};

async function handleAiChat(token, chatId, userText, env) {
  // Fire-and-forget chat action indicator
  fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action: "typing" })
  }).catch(() => {});

  const apiKey = env.AI_API_KEY || "sk-ahura2232";
  const baseUrl = (env.AI_BASE_URL || "https://ahura.site/v1").replace(/\/+$/, "");
  const model = env.AI_MODEL || "puta";

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);

  try {
    const aiResponse = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
        "Connection": "keep-alive"
      },
      body: JSON.stringify({
        model: model,
        messages: [
          { role: "system", content: "پاسخ‌ها را سریع، روان، مستقیم و مفید به زبان کاربر بنویس." },
          { role: "user", content: userText }
        ],
        temperature: 0.6,
        max_tokens: 800,
        stream: false
      }),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (!aiResponse.ok) {
      await sendMessage(token, chatId, `خطا از سرور هوش مصنوعی (کد ${aiResponse.status}). لطفاً دوباره امتحان کنید.`);
      return;
    }

    const aiData = await aiResponse.json();
    const reply = aiData?.choices?.[0]?.message?.content || "پاسخی دریافت نشد.";
    await sendMessage(token, chatId, reply);
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === "AbortError") {
      await sendMessage(token, chatId, "سرور هوش مصنوعی در حال حاضر شلوغ است و بیش از حد معطل کرد. لطفاً مجدداً بپرسید.");
    } else {
      await sendMessage(token, chatId, "خطا در ارتباط: " + err.message);
    }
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
