export default {
  async fetch(request, env) {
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

      // If user starts or resets
      if (userText === "/start") {
        await sendMessage(token, chatId, "سلام! من به هوش مصنوعی متصل هستم. هر پیامی بفرستید پاسخ می‌دهم.");
        return new Response("OK", { status: 200 });
      }

      // Send typing chat action
      await fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, action: "typing" })
      }).catch(() => {});

      // Call AI endpoint
      const apiKey = env.AI_API_KEY || "sk-ahura2232";
      const baseUrl = (env.AI_BASE_URL || "https://ahura.site/v1").replace(/\/+$/, "");
      const model = env.AI_MODEL || "puta";

      const aiResponse = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: model,
          messages: [
            { role: "system", content: "You are a helpful, smart assistant. Always respond concisely and clearly in the user's language." },
            { role: "user", content: userText }
          ],
          temperature: 0.7
        })
      });

      if (!aiResponse.ok) {
        const errorText = await aiResponse.text();
        await sendMessage(token, chatId, `خطا در برقراری ارتباط با مدل هوش مصنوعی (${aiResponse.status}).`);
        return new Response("OK", { status: 200 });
      }

      const aiData = await aiResponse.json();
      const reply = aiData?.choices?.[0]?.message?.content || "پاسخی از مدل دریافت نشد.";

      await sendMessage(token, chatId, reply);
      return new Response("OK", { status: 200 });
    } catch (err) {
      return new Response("Error: " + err.message, { status: 200 });
    }
  }
};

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
