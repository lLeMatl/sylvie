export default {
  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("Telegram Bot Running", { status: 200 });
    }

    try {
      const update = await request.json();
      const message = update?.message || update?.edited_message;

      if (!message || !message.text || !message.chat?.id) {
        return new Response("OK", { status: 200 });
      }

      const chatId = message.chat.id;
      const text = message.text.trim();

      if (text === "/start" || text.startsWith("/start")) {
        const token = env.TELEGRAM_BOT_TOKEN;
        if (token) {
          await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: chatId,
              text: "سلام"
            })
          });
        }
      }

      return new Response("OK", { status: 200 });
    } catch (err) {
      return new Response("Error: " + err.message, { status: 200 });
    }
  }
};
