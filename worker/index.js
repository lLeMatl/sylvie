import { getSkillPrompt, trySolveCalculation, searchWeb, buildImageGenerationUrl, buildTtsAudioUrl, exportChatHistoryAsMarkdown, buildSummarizerPrompt, processJsonFormatting, analyzeSentimentAndTone, buildCodeReviewPrompt, optimizeUserPrompt, explainRegexPattern, generateCommitMessagePrompt, buildSqlOptimizerPrompt, explainCronExpression, processEncodingDecoding, processTimestampConversion, generateSecureUuid, formatOrMinifyCode, generateMarkdownTable, calculateStringHash, generateStrongPassword, parseAndAnalyzeUrl, analyzeTextStatistics, convertUnits, compareTextDiff, analyzeIpAddress, generateQrCodeUrl, convertColorCode, decodeJwtToken } from "./skills.js";
import { getOrderedProviders, recordStats, providerRegistry, getCircuitStatus } from "./sylvie/router.js";
import { createMemoryStore } from "./sylvie/memory.js";
import { GODMODE_GUIDANCE, isGodmodeEnabled } from "./sylvie/godmode.js";
import { fetchPublicText } from "./sylvie/netguard.js";

// Constant-time secret comparison: hash both values with SHA-256 and
// XOR-fold the digests, so neither length nor content leaks via timing.
async function secretTokenMatches(received, expected) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(received || ""))),
    crypto.subtle.digest("SHA-256", enc.encode(String(expected || ""))),
  ]);
  const ua = new Uint8Array(a);
  const ub = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

// Structured JSON logging for Workers Logs / Observability: one JSON
// object per line so dashboard queries can filter by event + fields.
function logEvent(level, event, fields = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      return new Response("Sylvie Pro Enterprise Multi-Engine AI Gateway is active", { status: 200 });
    }

    // Optional Telegram webhook authentication: when the owner sets
    // TELEGRAM_WEBHOOK_SECRET (Worker secret + setWebhook secret_token),
    // only requests carrying the matching X-Telegram-Bot-Api-Secret-Token
    // header are processed. Unset = previous behavior (zero config).
    if (env.TELEGRAM_WEBHOOK_SECRET) {
      const provided = request.headers.get("x-telegram-bot-api-secret-token") || "";
      const valid = await secretTokenMatches(provided, env.TELEGRAM_WEBHOOK_SECRET);
      if (!valid) {
        logEvent("warn", "webhook_secret_rejected");
        return new Response("Unauthorized", { status: 401 });
      }
    }

    try {
      const update = await request.json();

      // 1. Inline Queries
      if (update.inline_query) {
        ctx.waitUntil(handleInlineQuery(env.TELEGRAM_BOT_TOKEN, update.inline_query, env));
        return new Response("OK", { status: 200 });
      }

      // 2. Interactive Callback Queries
      if (update.callback_query) {
        ctx.waitUntil(handleCallbackQuery(env.TELEGRAM_BOT_TOKEN, update.callback_query, env));
        return new Response("OK", { status: 200 });
      }

      const message = update?.message || update?.edited_message;
      if (!message || !message.chat?.id) {
        return new Response("OK", { status: 200 });
      }

      const chatId = message.chat.id;
      const token = env.TELEGRAM_BOT_TOKEN;
      if (!token) return new Response("OK", { status: 200 });

      // 3. Text & Commands
      if (message.text) {
        const text = message.text.trim();

        if (text === "/start") {
          const activeSkill = userSkills[chatId] || "general";
          const skillNames = {
            general: "دستیار عمومی",
            code: "مهندسی نرم‌افزار",
            security: "امنیت و DevSecOps",
            writer: "نویسندگی خلاق",
            research: "پژوهش و تحلیل",
            translator: "ترجمه تخصصی"
          };
          const modeNames = {
            auto: "هوشمند و خودکار",
            fast: "سرعت توربو (Groq)",
            uncensored: "بدون سانسور"
          };
          const currentMode = modeNames[userModes[chatId] || "auto"];
          const currentSkill = skillNames[activeSkill] || "دستیار عمومی";

          const welcome = `✨ <b>سلام! من Sylvie هستم؛ دستیار هوش مصنوعی شما.</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n` +
            `💡 <i>هر سوالی دارید بنویسید، یا عکس، ویس و کدهایتان را ارسال کنید.</i>\n\n` +
            `⚙️ <b>وضعیت کنونی:</b>\n` +
            `▫️ مهارت فعال: <b>${currentSkill}</b>\n` +
            `▫️ حالت پردازش: <b>${currentMode}</b>\n\n` +
            `🔹 <b>نمونه کارهایی که برایتان انجام می‌دهم:</b>\n` +
            `▫️ 🗣 <b>تبدیل متن به صوت:</b> <code>/tts متن دلخواه</code>\n` +
            `▫️ 🎨 <b>خلق تصویر:</b> <code>/draw توصیف تصویر</code>\n` +
            `▫️ 📝 <b>خلاصه‌سازی متن:</b> <code>/summarize متن</code>\n` +
            `▫️ 🧮 <b>محاسبه ریاضی:</b> <code>محاسبه کن: ۱۲ × ۸</code>\n` +
            `▫️ 🌐 <b>جستجوی زنده وب:</b> <code>/search موضوع</code>\n\n` +
            `<i>👇 از دکمه‌های زیر برای انتخاب تخصص یا باز کردن جعبه‌ابزار استفاده کنید:</i>`;

          const currentSkillKey = userSkills[chatId] || "general";
          const currentModeKey = userModes[chatId] || "auto";

          const keyboard = {
            inline_keyboard: [
              [
                { text: "🧰 جعبه‌ابزار کاربردی", callback_data: "cmd_tools_menu" },
                { text: "📖 راهنمای کامل", callback_data: "cmd_help" }
              ],
              [
                { text: (currentSkillKey === "code" ? "🔘 " : "") + "💻 کدنویسی", callback_data: "skill_code" },
                { text: (currentSkillKey === "security" ? "🔘 " : "") + "🛡 امنیت سایبری", callback_data: "skill_security" }
              ],
              [
                { text: (currentSkillKey === "writer" ? "🔘 " : "") + "✍️ نویسندگی", callback_data: "skill_writer" },
                { text: (currentSkillKey === "research" ? "🔘 " : "") + "🔬 پژوهش و تحلیل", callback_data: "skill_research" }
              ],
              [
                { text: (currentSkillKey === "translator" ? "🔘 " : "") + "🌍 ترجمه متون", callback_data: "skill_translator" },
                { text: "📦 خروجی چت", callback_data: "cmd_export" }
              ],
              [
                { text: (currentModeKey === "fast" ? "🔘 " : "") + "⚡️ حالت پرسرعت", callback_data: "set_mode_fast" },
                { text: (currentModeKey === "uncensored" ? "🔘 " : "") + "🔓 حالت نامحدود", callback_data: "set_mode_uncensored" }
              ],
              [
                { text: "📊 وضعیت سیستم", callback_data: "cmd_status" },
                { text: "🧹 شروع گفتگوی جدید", callback_data: "cmd_clear" }
              ]
            ]
          };

          ctx.waitUntil(sendMessageWithKeyboard(token, chatId, welcome, keyboard));
          return new Response("OK", { status: 200 });
        }

        if (text === "/status") {
          ctx.waitUntil(sendStatusReport(token, chatId));
          return new Response("OK", { status: 200 });
        }

        if (text === "/clear") {
          chatMemory[chatId] = [];
          ctx.waitUntil(sendMessage(token, chatId, "✨ <b>حافظه گفتگو با موفقیت پاکسازی شد.</b>\nاکنون می‌توانید موضوع جدیدی را آغاز کنید."));
          return new Response("OK", { status: 200 });
        }

        // Help / Documentation Trigger
        if (text === "/help" || text === "راهنما") {
          const helpMsg = `📖 <b>راهنمای جامع دستورات Sylvie AI Pro</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `🔹 <b>چندرسانه‌ای و ارتباطی:</b>\n` +
            `▫️ <code>/draw</code> : تولید تصویر هوش مصنوعی\n` +
            `▫️ <code>/tts</code> : تبدیل متن به گفتار صوتی\n` +
            `▫️ <code>/export</code> : دانلود تاریخچه چت\n` +
            `▫️ <code>/search</code> : جستجوی زنده وب\n\n` +
            `🔹 <b>ابزارهای تخصصی و مهندسی:</b>\n` +
            `▫️ <code>/summarize</code> : خلاصه‌سازی متن و مقالات\n` +
            `▫️ <code>/json</code> : فرمت‌دهی و اعتبارسنجی JSON\n` +
            `▫️ <code>/sentiment</code> : تحلیل لحن و بار عاطفی\n` +
            `▫️ <code>/review</code> : ممیزی امنیتی و بررسی کد\n` +
            `▫️ <code>/prompt</code> : بهینه‌سازی پرامپت\n` +
            `▫️ <code>/regex</code> : کالبدشکافی عبارات منظم\n` +
            `▫️ <code>/commit</code> : پیشنهاد پیام کامیت گیت\n` +
            `▫️ <code>/sql</code> : تحلیل و بهینه‌سازی کوئری\n` +
            `▫️ <code>/cron</code> : ترجمه زمان‌بندی Cron Job\n` +
            `▫️ <code>/base64</code> : انکود و دیکود بیس۶۴\n` +
            `▫️ <code>/time</code> : تبدیل تایم‌استمپ یونیکس\n` +
            `▫️ <code>/uuid</code> : ساخت شناسه امن UUIDv4\n` +
            `▫️ <code>/minify</code> : فشرده‌سازی و پاکسازی کد\n` +
            `▫️ <code>/table</code> : تبدیل داده به جدول مارک‌داون\n` +
            `▫️ <code>/hash</code> : محاسبه هش امن SHA-256\n` +
            `▫️ <code>/password</code> : تولید گذرواژه تصادفی امن\n` +
            `▫️ <code>/url</code> : آنالیز و کالبدشکافی لینک وب\n` +
            `▫️ <code>/stats</code> : آمار کلمات و زمان مطالعه\n` +
            `▫️ <code>/convert</code> : مبدل واحدهای فیزیکی و داده\n` +
            `▫️ <code>/diff</code> : مقایسه سطر به سطر دو متن\n` +
            `▫️ <code>/ip</code> : محاسبه شبکه، ساب‌نت و CIDR\n` +
            `▫️ <code>/jwt</code> : کالبدشکافی و آنالیز توکن JWT\n` +
            `▫️ <code>/qr</code> : ساخت بارکد تصویری QR Code\n` +
            `▫️ <code>/color</code> : تبدیل کدهای رنگ و کنتراست\n` +
            `▫️ <code>/quote</code> : سخن و اندیشه روز بزرگان\n` +
            `▫️ <code>محاسبه کن</code> : حل قطعی و فوری ریاضیات\n\n` +
            `<i>💡 همچنین بدون دستورات بالا، می‌توانید مستقیماً سوال، متن، عکس یا ویس بفرستید.</i>`;
          ctx.waitUntil(sendMessage(token, chatId, helpMsg));
          return new Response("OK", { status: 200 });
        }

        // Chat Export Trigger (/export or "خروجی چت")
        if (text === "/export" || text === "خروجی چت" || text === "دانلود چت") {
          ctx.waitUntil(handleExportChatPipeline(token, chatId, env));
          return new Response("OK", { status: 200 });
        }

        // Text-to-Speech (TTS) Trigger (/tts, "بخوان", "تلفظ کن", "صدا بساز")
        if (text.startsWith("/tts ") || text.startsWith("بخوان ") || text.startsWith("تلفظ کن ") || text.startsWith("صدا بساز ")) {
          const ttsText = text.replace(/^(\/tts|بخوان|تلفظ کن|صدا بساز)\s+/i, "").trim();
          ctx.waitUntil(handleTtsPipeline(token, chatId, ttsText));
          return new Response("OK", { status: 200 });
        }

        // Image Generation Trigger (/draw, /image, "نقاشی کن", "عکس بساز", "تصویر بساز")
        if (text.startsWith("/draw ") || text.startsWith("/image ") || text.startsWith("نقاشی کن ") || text.startsWith("عکس بساز ") || text.startsWith("تصویر بساز ")) {
          const prompt = text.replace(/^(\/draw|\/image|نقاشی کن|عکس بساز|تصویر بساز)\s+/i, "").trim();
          ctx.waitUntil(handleImageGenerationPipeline(token, chatId, prompt));
          return new Response("OK", { status: 200 });
        }

        // Web Search Trigger: explicit topic ("سرچ کن قیمت دلار"), bare
        // command ("سرچ کن" alone -> default headlines), and short
        // news-intent phrases ("چخبر", "آخرین اخبار") all route to live
        // search so answers come from real web results, not caveats.
        // Matching runs on a normalized copy (ZWNJ removed, Arabic
        // ي/ك folded to Persian ی/ک) so typing variants still trigger.
        const intentText = text.replace(/[\u200c\u200d]/g, "").replace(/\u064a/g, "\u06cc").replace(/\u0643/g, "\u06a9");
        const searchMatch = intentText.match(/^\/?(?:search|سرچ کن|جستجو کن|سرچ|جستجو)(?:\s+(.*))?$/i);
        const isNewsIntent = /^(چخبر|چه خبر|آخرین خبرها|آخرین اخبار|اخبار امروز|خبرهای امروز|خبر تازه|تازهترین خبرها|خبرها چیه|latest news|top news today)$/i.test(intentText);
        if (searchMatch || isNewsIntent) {
          const rawQuery = (searchMatch?.[1] || "").trim();
          const searchQuery = rawQuery || (/[\u0600-\u06FF]/.test(intentText) ? "آخرین اخبار ایران و جهان" : "top news today");
          ctx.waitUntil(handleWebSearchPipeline(token, chatId, searchQuery, env));
          return new Response("OK", { status: 200 });
        }

        // Text Summarizer Trigger (/summarize, /sum, "خلاصه کن", "چکیده بساز")
        if (text.startsWith("/summarize ") || text.startsWith("/sum ") || text.startsWith("خلاصه کن ") || text.startsWith("چکیده بساز ")) {
          const contentToSummarize = text.replace(/^(\/summarize|\/sum|خلاصه کن|چکیده بساز)\s+/i, "").trim();
          const summaryPrompt = buildSummarizerPrompt(contentToSummarize);
          ctx.waitUntil(handleUnifiedAiPipeline(token, chatId, summaryPrompt, env));
          return new Response("OK", { status: 200 });
        }

        // Developer JSON Formatter & Linter Trigger (/json, "فرمت کن", "جیسون کن")
        if (text.startsWith("/json ") || text.startsWith("فرمت کن ") || text.startsWith("جیسون کن ")) {
          const rawJson = text.replace(/^(\/json|فرمت کن|جیسون کن)\s+/i, "").trim();
          const jsonResult = processJsonFormatting(rawJson);
          if (jsonResult.success) {
            const respMsg = `🔍 <b>اعتبارسنجی و فرمت استاندارد JSON:</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n` +
              `<i>نوع داده: ${jsonResult.type} | تعداد مؤلفه‌ها: ${jsonResult.elementsCount}</i>\n\n` +
              `<pre><code class="language-json">${escapeHtml(jsonResult.formatted)}</code></pre>`;
            ctx.waitUntil(sendMessage(token, chatId, respMsg));
          } else {
            const errorMsg = `⚠️ <b>خطا در ساختار JSON:</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n` +
              `<code>${escapeHtml(jsonResult.error)}</code>\n\n` +
              `<i>لطفاً از صحت علامت‌های نقل‌قول دوتایی، آکولادها و ویرگول‌ها اطمینان حاصل فرمایید.</i>`;
            ctx.waitUntil(sendMessage(token, chatId, errorMsg));
          }
          return new Response("OK", { status: 200 });
        }

        // Sentiment & Tone Analyzer Trigger (/sentiment, "تحلیل لحن", "تحلیل حس")
        if (text.startsWith("/sentiment ") || text.startsWith("تحلیل لحن ") || text.startsWith("تحلیل حس ")) {
          const targetText = text.replace(/^(\/sentiment|تحلیل لحن|تحلیل حس)\s+/i, "").trim();
          const analysis = analyzeSentimentAndTone(targetText);
          const sentimentMsg = `📊 <b>آنالیز هوشمند لحن و احساسات متن:</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `▫️ <b>نتیجه ارزیابی:</b> ${analysis.sentiment}\n` +
            `▫️ <b>امتیاز توازن واژگانی:</b> <code>${analysis.score}</code>\n` +
            `▫️ <b>تعداد کلمات:</b> <code>${analysis.wordCount}</code>\n` +
            `▫️ <b>طول متن:</b> <code>${analysis.textLength} کاراکتر</code>`;
          ctx.waitUntil(sendMessage(token, chatId, sentimentMsg));
          return new Response("OK", { status: 200 });
        }

        // Code Review & DevSecOps Auditor Trigger (/review, /audit, "بررسی کد", "ممیزی کد")
        if (text.startsWith("/review ") || text.startsWith("/audit ") || text.startsWith("بررسی کد ") || text.startsWith("ممیزی کد ")) {
          const rawCode = text.replace(/^(\/review|\/audit|بررسی کد|ممیزی کد)\s+/i, "").trim();
          const reviewPrompt = buildCodeReviewPrompt(rawCode);
          ctx.waitUntil(handleUnifiedAiPipeline(token, chatId, reviewPrompt, env));
          return new Response("OK", { status: 200 });
        }

        // Prompt Optimizer Trigger (/prompt, "بهبود پرامپت", "پرامپت بساز")
        if (text.startsWith("/prompt ") || text.startsWith("بهبود پرامپت ") || text.startsWith("پرامپت بساز ")) {
          const rawPrompt = text.replace(/^(\/prompt|بهبود پرامپت|پرامپت بساز)\s+/i, "").trim();
          const optimized = optimizeUserPrompt(rawPrompt);
          ctx.waitUntil(handleUnifiedAiPipeline(token, chatId, optimized, env));
          return new Response("OK", { status: 200 });
        }

        // Regex Explainer Trigger (/regex, "ریجکس", "تحلیل ریجکس")
        if (text.startsWith("/regex ") || text.startsWith("ریجکس ") || text.startsWith("تحلیل ریجکس ")) {
          const rawRegex = text.replace(/^(\/regex|ریجکس|تحلیل ریجکس)\s+/i, "").trim();
          const regexPrompt = explainRegexPattern(rawRegex);
          ctx.waitUntil(handleUnifiedAiPipeline(token, chatId, regexPrompt, env));
          return new Response("OK", { status: 200 });
        }

        // Conventional Commit Generator Trigger (/commit, "کامیت بساز", "پیام کامیت")
        if (text.startsWith("/commit ") || text.startsWith("کامیت بساز ") || text.startsWith("پیام کامیت ")) {
          const summaryOrDiff = text.replace(/^(\/commit|کامیت بساز|پیام کامیت)\s+/i, "").trim();
          const commitPrompt = generateCommitMessagePrompt(summaryOrDiff);
          ctx.waitUntil(handleUnifiedAiPipeline(token, chatId, commitPrompt, env));
          return new Response("OK", { status: 200 });
        }

        // SQL Query Optimizer Trigger (/sql, "اس‌کیوال", "بهبود کوئری")
        if (text.startsWith("/sql ") || text.startsWith("اس‌کیوال ") || text.startsWith("بهبود کوئری ")) {
          const rawSql = text.replace(/^(\/sql|اس‌کیوال|بهبود کوئری)\s+/i, "").trim();
          const sqlPrompt = buildSqlOptimizerPrompt(rawSql);
          ctx.waitUntil(handleUnifiedAiPipeline(token, chatId, sqlPrompt, env));
          return new Response("OK", { status: 200 });
        }

        // Cron Schedule Explainer Trigger (/cron, "کران", "زمان‌بندی")
        if (text.startsWith("/cron ") || text.startsWith("کران ") || text.startsWith("زمان‌بندی ")) {
          const rawCron = text.replace(/^(\/cron|کران|زمان‌بندی)\s+/i, "").trim();
          const cronInfo = explainCronExpression(rawCron);
          const cronMsg = `⏰ <b>تحلیل زمان‌بندی Cron Job:</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `▫️ <b>الگوی ورودی:</b> <code>${escapeHtml(cronInfo.expression)}</code>\n` +
            `▫️ <b>توضیح زمان‌بندی:</b> ${cronInfo.description}\n` +
            `▫️ <b>وضعیت فرمت:</b> ${cronInfo.isValidLength ? "✅ معتبر (Standard 5/6 fields)" : "⚠️ نیازمند بررسی ساختار ۵ فیلدی"}`;
          ctx.waitUntil(sendMessage(token, chatId, cronMsg));
          return new Response("OK", { status: 200 });
        }

        // Base64 Encoder / Decoder Trigger (/base64, /b64, "انکود", "دیکود")
        if (text.startsWith("/base64 ") || text.startsWith("/b64 ") || text.startsWith("انکود ") || text.startsWith("دیکود ")) {
          const rawPayload = text.replace(/^(\/base64|\/b64|انکود|دیکود)\s+/i, "").trim();
          const codecResult = processEncodingDecoding(rawPayload);
          let codecMsg;
          if (codecResult.action === "error") {
            codecMsg = `⚠️ <b>خطا در پردازش Base64:</b>\n<code>${escapeHtml(codecResult.result)}</code>`;
          } else {
            codecMsg = `🔐 <b>پردازش و تبدیل رشته (Base64 Codec):</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `▫️ <b>عملیات:</b> <code>${codecResult.action === "decode" ? "دیکود (Decode)" : "انکود (Encode)"}</code>\n` +
              `▫️ <b>قالب داده:</b> <i>${codecResult.format}</i>\n\n` +
              `▫️ <b>نتیجه:</b>\n<code>${escapeHtml(codecResult.result)}</code>`;
          }
          ctx.waitUntil(sendMessage(token, chatId, codecMsg));
          return new Response("OK", { status: 200 });
        }

        // Unix Timestamp Converter Trigger (/time, /timestamp, "تایم‌استمپ", "زمان")
        if (text.startsWith("/time") || text.startsWith("/timestamp") || text.startsWith("تایم‌استمپ") || text.startsWith("زمان ")) {
          const rawTime = text.replace(/^(\/time|\/timestamp|تایم‌استمپ|زمان)\s*/i, "").trim();
          const timeResult = processTimestampConversion(rawTime);
          if (timeResult.success) {
            const timeMsg = `🕒 <b>تبدیل و تحلیل تایم‌استمپ یونیکس:</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `▫️ <b>تقویم خورشیدی (تهران):</b> <code>${timeResult.localFaString}</code>\n` +
              `▫️ <b>ثانیه یونیکس (Epoch):</b> <code>${timeResult.unixSeconds}</code>\n` +
              `▫️ <b>میلی‌ثانیه:</b> <code>${timeResult.unixMillis}</code>\n` +
              `▫️ <b>فرمت استاندارد ISO:</b> <code>${timeResult.isoUtc}</code>\n` +
              `▫️ <b>فرمت جهانی UTC:</b> <code>${timeResult.utcString}</code>`;
            ctx.waitUntil(sendMessage(token, chatId, timeMsg));
          } else {
            ctx.waitUntil(sendMessage(token, chatId, `⚠️ <b>خطا در تبدیل زمان:</b>\n${escapeHtml(timeResult.error)}`));
          }
          return new Response("OK", { status: 200 });
        }

        // UUIDv4 Generator Trigger (/uuid, "شناسه بساز", "یویید")
        if (text === "/uuid" || text === "شناسه بساز" || text === "یویید") {
          const uuid = generateSecureUuid();
          const uuidMsg = `🆔 <b>تولید شناسه استاندارد امن (UUIDv4):</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `<code>${uuid}</code>\n\n` +
            `<i>🔒 تولید شده توسط مولد تصادفی امن رمزارزی (CSPRNG).</i>`;
          ctx.waitUntil(sendMessage(token, chatId, uuidMsg));
          return new Response("OK", { status: 200 });
        }

        // Code Minifier Trigger (/minify, "فشرده کن")
        if (text.startsWith("/minify ") || text.startsWith("فشرده کن ")) {
          const rawCode = text.replace(/^(\/minify|فشرده کن)\s+/i, "").trim();
          const minResult = formatOrMinifyCode(rawCode, "minify");
          const minMsg = `📦 <b>فشرده‌سازی کد (Code Minifier):</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `▫️ <b>طول اولیه:</b> <code>${minResult.originalLength} کاراکتر</code>\n` +
            `▫️ <b>طول فشرده‌شده:</b> <code>${minResult.resultLength} کاراکتر</code>\n` +
            `▫️ <b>میزان بهینه‌سازی حجم:</b> <b>${minResult.savingsPercent}%</b>\n\n` +
            `<pre><code>${escapeHtml(minResult.result)}</code></pre>`;
          ctx.waitUntil(sendMessage(token, chatId, minMsg));
          return new Response("OK", { status: 200 });
        }

        // Markdown Table Generator Trigger (/table, "جدول بساز")
        if (text.startsWith("/table ") || text.startsWith("جدول بساز ")) {
          const rawTable = text.replace(/^(\/table|جدول بساز)\s+/i, "").trim();
          const lines = rawTable.split("\n").filter(Boolean);
          if (lines.length >= 2) {
            const separator = lines[0].includes(";") ? ";" : (lines[0].includes("\t") ? "\t" : ",");
            const headers = lines[0].split(separator).map(h => h.trim());
            const rows = lines.slice(1).map(line => line.split(separator).map(c => c.trim()));
            const tableMd = generateMarkdownTable(headers, rows);
            ctx.waitUntil(sendMessage(token, chatId, `📊 <b>جدول ساختاریافته مارک‌داون:</b>\n━━━━━━━━━━━━━━━━━━━━━━\n\n<pre><code>${escapeHtml(tableMd)}</code></pre>`));
          } else {
            ctx.waitUntil(sendMessage(token, chatId, "⚠️ <b>فرمت نامعتبر جدول:</b>\n━━━━━━━━━━━━━━━━━━━━━━\nلطفاً سطر اول را هدرها و سطرهای بعد را مقادیر با ویرگول (CSV) یا سمی‌کالن جدا کنید.\n\n<b>مثال:</b>\n<code>/table نام, سن, شغل\nعلی, ۲۵, مهندس\nسارا, ۲۸, مدیر</code>"));
          }
          return new Response("OK", { status: 200 });
        }

        // Cryptographic Hash Calculator Trigger (/hash, /sha256, "هش", "هش بساز")
        if (text.startsWith("/hash ") || text.startsWith("/sha256 ") || text.startsWith("هش ") || text.startsWith("هش بساز ")) {
          const rawText = text.replace(/^(\/hash|\/sha256|هش|هش بساز)\s+/i, "").trim();
          ctx.waitUntil((async () => {
            const hashRes = await calculateStringHash(rawText, "SHA-256");
            const hashMsg = `🔐 <b>محاسبه چکیده‌پیام رمزارزی (SHA-256):</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `▫️ <b>الگوریتم:</b> <code>${hashRes.algorithm}</code>\n` +
              `▫️ <b>طول کلید خروجی:</b> <code>256 bits (64 hex chars)</code>\n\n` +
              `▫️ <b>مقدار هش:</b>\n<code>${hashRes.hash}</code>`;
            await sendMessage(token, chatId, hashMsg);
          })());
          return new Response("OK", { status: 200 });
        }

        // Strong Password / Token Generator Trigger (/password, /pass, "رمز بساز", "پسورد")
        if (text === "/password" || text === "/pass" || text === "رمز بساز" || text === "پسورد") {
          const pass = generateStrongPassword(18);
          const passMsg = `🔑 <b>تولید گذرواژه تصادفی امن و پیچیده:</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `<code>${escapeHtml(pass)}</code>\n\n` +
            `<i>🔒 تولید شده با ۱۸ کاراکتر ترکیبی و استانداردهای CSPRNG.</i>`;
          ctx.waitUntil(sendMessage(token, chatId, passMsg));
          return new Response("OK", { status: 200 });
        }

        // URL Parser / Analyzer Trigger (/url, "تحلیل لینک", "آنالیز لینک")
        if (text.startsWith("/url ") || text.startsWith("تحلیل لینک ") || text.startsWith("آنالیز لینک ")) {
          const rawUrl = text.replace(/^(\/url|تحلیل لینک|آنالیز لینک)\s+/i, "").trim();
          const urlInfo = parseAndAnalyzeUrl(rawUrl);
          if (urlInfo.success) {
            const queryKeys = Object.keys(urlInfo.queryParams);
            let paramsText = "<i>(پارامتری ندارد)</i>";
            if (queryKeys.length > 0) {
              paramsText = queryKeys.map(k => `▫️ <code>${escapeHtml(k)}</code>: <code>${escapeHtml(urlInfo.queryParams[k])}</code>`).join("\n");
            }
            const urlMsg = `🌐 <b>کالبدشکافی و آنالیز آدرس وب (URL Breakdown):</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `▫️ <b>پروتکل:</b> <code>${urlInfo.protocol}</code>\n` +
              `▫️ <b>هاست و دامنه:</b> <code>${urlInfo.host}</code>\n` +
              `▫️ <b>پورت:</b> <code>${urlInfo.port}</code>\n` +
              `▫️ <b>مسیر (Path):</b> <code>${urlInfo.pathname}</code>\n` +
              `▫️ <b>قطعه هش (Anchor):</b> <code>${urlInfo.hash}</code>\n\n` +
              `📦 <b>پارامترهای جستجو (Query Params):</b>\n${paramsText}`;
            ctx.waitUntil(sendMessage(token, chatId, urlMsg));
          } else {
            ctx.waitUntil(sendMessage(token, chatId, `⚠️ <b>خطا:</b> ${urlInfo.error}`));
          }
          return new Response("OK", { status: 200 });
        }

        // Text Statistics Trigger (/stats, /wc, "آمار متن", "شمارش کلمات")
        if (text.startsWith("/stats ") || text.startsWith("/wc ") || text.startsWith("آمار متن ") || text.startsWith("شمارش کلمات ")) {
          const rawText = text.replace(/^(\/stats|\/wc|آمار متن|شمارش کلمات)\s+/i, "").trim();
          const stats = analyzeTextStatistics(rawText);
          const statsMsg = `📊 <b>آمار و سنجش ابعاد متن (Text Statistics):</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `▫️ <b>تعداد کلمات:</b> <code>${stats.wordCount}</code>\n` +
            `▫️ <b>حروف با فاصله:</b> <code>${stats.charCountWithSpaces}</code>\n` +
            `▫️ <b>حروف بدون فاصله:</b> <code>${stats.charCountWithoutSpaces}</code>\n` +
            `▫️ <b>تعداد پاراگراف‌ها:</b> <code>${stats.paragraphCount}</code>\n` +
            `▫️ <b>زمان تخمینی مطالعه:</b> <b>~${stats.estimatedReadingMinutes} دقیقه</b>`;
          ctx.waitUntil(sendMessage(token, chatId, statsMsg));
          return new Response("OK", { status: 200 });
        }

        // Unit Converter Trigger (/convert, /unit, "تبدیل واحد")
        if (text.startsWith("/convert ") || text.startsWith("/unit ") || text.startsWith("تبدیل واحد ")) {
          const rawQuery = text.replace(/^(\/convert|\/unit|تبدیل واحد)\s+/i, "").trim();
          const conv = convertUnits(rawQuery);
          if (conv.success) {
            const convMsg = `📐 <b>نتیجه تبدیل واحد (${conv.category}):</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `<code>${conv.originalValue} ${conv.fromUnit}</code> = <b><code>${conv.convertedValue} ${conv.toUnit}</code></b>`;
            ctx.waitUntil(sendMessage(token, chatId, convMsg));
          } else {
            ctx.waitUntil(sendMessage(token, chatId, `⚠️ <b>خطا:</b> ${conv.error}`));
          }
          return new Response("OK", { status: 200 });
        }

        // Text Diff Tool (/diff, "مقایسه متن", "تفاوت متن")
        if (text.startsWith("/diff ") || text.startsWith("مقایسه متن ") || text.startsWith("تفاوت متن ")) {
          const rawContent = text.replace(/^(\/diff|مقایسه متن|تفاوت متن)\s+/i, "").trim();
          const parts = rawContent.split(/\n---\n|\s+VS\s+|\s+با\s+/i);
          if (parts.length >= 2) {
            const diffRes = compareTextDiff(parts[0].trim(), parts[1].trim());
            const diffMsg = `🔍 <b>مقایسه و تفاوت متن‌ها (Text Diff):</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `🟢 سطرهای افزوده: <b>${diffRes.addedCount}</b> | 🔴 سطرهای حذف شده: <b>${diffRes.removedCount}</b>\n\n` +
              `<pre><code class="language-diff">${escapeHtml(diffRes.diffText)}</code></pre>`;
            ctx.waitUntil(sendMessage(token, chatId, diffMsg));
          } else {
            ctx.waitUntil(sendMessage(token, chatId, "⚠️ لطفا دو متن را با علامت <code>---</code> در خط جدید یا کلمه <code>VS</code> از هم تفکیک کنید."));
          }
          return new Response("OK", { status: 200 });
        }

        // IP / Subnet CIDR Calculator (/ip, "تحلیل آی پی", "بررسی آی پی")
        if (text.startsWith("/ip ") || text.startsWith("تحلیل آی پی ") || text.startsWith("بررسی آی پی ")) {
          const rawIp = text.replace(/^(\/ip|تحلیل آی پی|بررسی آی پی)\s+/i, "").trim();
          const ipData = analyzeIpAddress(rawIp);
          if (ipData.success) {
            const ipMsg = `🖥️ <b>محاسبات و تحلیل شبکه و آی‌پی (IP / CIDR Info):</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `▫️ <b>آدرس:</b> <code>${ipData.ip}${ipData.cidr}</code> (${ipData.ipType})\n` +
              `▫️ <b>ساب‌نت ماسک (Subnet):</b> <code>${ipData.subnetMask}</code>\n` +
              `▫️ <b>آدرس شبکه (Network):</b> <code>${ipData.networkAddress}</code>\n` +
              `▫️ <b>آدرس برودکست (Broadcast):</b> <code>${ipData.broadcastAddress}</code>\n` +
              `▫️ <b>تعداد هاست قابل استفاده:</b> <code>${ipData.usableHosts}</code> (کل: ${ipData.totalHosts})\n` +
              `▫️ <b>نمایش باینری:</b> <code>${ipData.binaryIp}</code>`;
            ctx.waitUntil(sendMessage(token, chatId, ipMsg));
          } else {
            ctx.waitUntil(sendMessage(token, chatId, `⚠️ <b>خطا:</b> ${ipData.error}`));
          }
          return new Response("OK", { status: 200 });
        }

        // QR Code Generator (/qr, /qrcode, "تولید کیو آر", "بارکد")
        if (text.startsWith("/qr ") || text.startsWith("/qrcode ") || text.startsWith("تولید کیو آر ") || text.startsWith("بارکد ")) {
          const rawContent = text.replace(/^(\/qr|\/qrcode|تولید کیو آر|بارکد)\s+/i, "").trim();
          const qrRes = generateQrCodeUrl(rawContent);
          if (qrRes.success) {
            const caption = `📱 <b>بارکد اختصاصی QR Code:</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `<code>${escapeHtml(qrRes.data)}</code>`;
            ctx.waitUntil(sendPhoto(token, chatId, qrRes.qrUrl, caption));
          } else {
            ctx.waitUntil(sendMessage(token, chatId, `⚠️ <b>خطا:</b> ${qrRes.error}`));
          }
          return new Response("OK", { status: 200 });
        }

        // Color Code Converter (/color, /hex, /rgb, "کد رنگ", "تحلیل رنگ")
        if (text.startsWith("/color ") || text.startsWith("/hex ") || text.startsWith("/rgb ") || text.startsWith("کد رنگ ") || text.startsWith("تحلیل رنگ ")) {
          const rawColor = text.replace(/^(\/color|\/hex|\/rgb|کد رنگ|تحلیل رنگ)\s+/i, "").trim();
          const colorData = convertColorCode(rawColor);
          if (colorData.success) {
            const colorMsg = `🎨 <b>مشخصات و تبدیل کد رنگ (Color Inspector):</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `▫️ <b>فرمت HEX:</b> <code>${colorData.hex}</code>\n` +
              `▫️ <b>فرمت RGB:</b> <code>${colorData.rgb}</code>\n` +
              `▫️ <b>فرمت HSL:</b> <code>${colorData.hsl}</code>\n` +
              `▫️ <b>روشنایی نسبی (Luminance):</b> <code>${colorData.luminance}</code>\n` +
              `▫️ <b>رنگ متن پیشنهادی برای کنتراست:</b> <b>${escapeHtml(colorData.recommendedTextColor)}</b>`;
            ctx.waitUntil(sendMessage(token, chatId, colorMsg));
          } else {
            ctx.waitUntil(sendMessage(token, chatId, `⚠️ <b>خطا:</b> ${escapeHtml(colorData.error)}`));
          }
          return new Response("OK", { status: 200 });
        }

        // JWT Token Decoder Trigger (/jwt, "توکن", "دیکود توکن")
        if (text.startsWith("/jwt ") || text.startsWith("توکن ") || text.startsWith("دیکود توکن ")) {
          const rawJwt = text.replace(/^(\/jwt|توکن|دیکود توکن)\s+/i, "").trim();
          const jwtInfo = decodeJwtToken(rawJwt);
          if (jwtInfo.success) {
            const expStatus = jwtInfo.expDate ? (jwtInfo.isExpired ? `🔴 منقضی شده (${jwtInfo.expDate})` : `🟢 از نظر تاریخ انقضا معتبر (${jwtInfo.expDate})`) : "<i>ندارد</i>";
            const jwtMsg = `🛡 <b>کالبدشکافی JWT</b> <i>(فقط خواندن داده‌ها؛ امضا بررسی نمی‌شود)</i>:\n` +
              `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              `▫️ <b>الگوریتم:</b> <code>${escapeHtml(jwtInfo.algorithm)}</code> | <b>نوع:</b> <code>${escapeHtml(jwtInfo.type)}</code>\n` +
              `▫️ <b>وضعیت انقضا:</b> ${expStatus}\n\n` +
              `📦 <b>محتوای پی‌لود (Payload):</b>\n` +
              `<pre><code class="language-json">${escapeHtml(JSON.stringify(jwtInfo.payload, null, 2))}</code></pre>`;
            ctx.waitUntil(sendMessage(token, chatId, jwtMsg));
          } else {
            ctx.waitUntil(sendMessage(token, chatId, `⚠️ <b>خطا در پردازش توکن:</b>\n${escapeHtml(jwtInfo.error)}`));
          }
          return new Response("OK", { status: 200 });
        }

        // Quote & Wisdom Trigger (/quote, "سخن روز", "جمله انگیزشی")
        if (text === "/quote" || text === "سخن روز" || text === "جمله انگیزشی") {
          const quotes = [
            { quote: "تنها راه انجام کارهای بزرگ، عشق ورزیدن به کاری است که انجام می‌دهید.", author: "استیو جابز" },
            { quote: "تخیل مهم‌تر از دانش است. دانش محدود است، اما تخیل جهان را در بر می‌گیرد.", author: "آلبرت اینشتین" },
            { quote: "بهترین زمان برای کاشت یک درخت ۲۰ سال پیش بود؛ دومین زمان مناسب همین الان است.", author: "ضرب‌المثل" },
            { quote: "سادگی نهایت پیچیدگی و کمال است.", author: "لئوناردو داوینچی" },
            { quote: "آینده متعلق به کسانی است که به زیبایی رویاهایشان باور دارند.", author: "النور روزولت" },
            { quote: "تغییری باش که می‌خواهی در دنیا ببینی.", author: "مهاتما گاندی" }
          ];
          const selected = quotes[Math.floor(Math.random() * quotes.length)];
          const quoteMsg = `✨ <b>سخن روز و اندیشه برگزیده:</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `<blockquote>«${selected.quote}»</blockquote>\n` +
            `✍️ <b>${selected.author}</b>`;
          ctx.waitUntil(sendMessage(token, chatId, quoteMsg));
          return new Response("OK", { status: 200 });
        }

        // Deterministic Math Solver
        const calcResult = trySolveCalculation(text);
        if (calcResult !== null) {
          const calcMsg = `🧮 <b>محاسبه دقیق ریاضی:</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `<pre><code class="language-math">${escapeHtml(calcResult.expression)} = ${calcResult.result}</code></pre>`;
          ctx.waitUntil(sendMessage(token, chatId, calcMsg));
          return new Response("OK", { status: 200 });
        }

        // Sylvie long-term memory triggers (/remember, /memory, /forget)
        if (text.startsWith("/remember ") || text.startsWith("به خاطر بسپار ")) {
          const memText = text.replace(/^(\/remember|به خاطر بسپار)\s+/i, "").trim();
          if (memText) {
            ctx.waitUntil((async () => {
              await createMemoryStore(env).remember(chatId, "user", memText).catch(() => {});
              await sendMessage(token, chatId, "🧠 <b>در حافظه بلندمدت ثبت شد:</b>\n" + escapeHtml(memText));
            })());
          }
          return new Response("OK", { status: 200 });
        }
        if (text === "/memory" || text === "حافظه من") {
          ctx.waitUntil((async () => {
            const items = await createMemoryStore(env).list(chatId, 20).catch(() => []);
            const body = items.length ? items.map((m, i) => `${i + 1}. ${escapeHtml(m.text)}`).join("\n") : "حافظه شما خالی است.";
            await sendMessage(token, chatId, `🧠 <b>حافظه بلندمدت شما:</b>\n━━━━━━━━━━━━━━━━━━━━━━\n${body}`);
          })());
          return new Response("OK", { status: 200 });
        }
        if (text === "/forget" || text === "فراموش کن") {
          ctx.waitUntil((async () => {
            await createMemoryStore(env).clear(chatId).catch(() => {});
            chatMemory[chatId] = [];
            await sendMessage(token, chatId, "🧹 حافظه بلندمدت شما پاک شد.");
          })());
          return new Response("OK", { status: 200 });
        }

        // Sylvie web fetch tool (SSRF-guarded) (/fetch <url>)
        if (text.startsWith("/fetch ")) {
          const fetchUrl = text.slice("/fetch ".length).trim();
          ctx.waitUntil((async () => {
            try {
              const body = await fetchPublicText(fetchUrl, { maxChars: 3500 });
              await sendMessage(token, chatId, `🌐 <b>محتوای صفحه:</b>\n<pre><code>${escapeHtml(body)}</code></pre>`);
            } catch (err) {
              await sendMessage(token, chatId, `⚠️ <b>خطا در دریافت صفحه:</b>\n<code>${escapeHtml(err.message)}</code>`);
            }
          })());
          return new Response("OK", { status: 200 });
        }

        ctx.waitUntil(handleUnifiedAiPipeline(token, chatId, text, env));
        return new Response("OK", { status: 200 });
      }

      // 4. Documents / Code files
      if (message.document) {
        const fileId = message.document.file_id;
        const fileName = message.document.file_name || "file";
        const fileSize = message.document.file_size || 0;
        if (fileSize > 20 * 1024 * 1024) {
          ctx.waitUntil(sendMessage(token, chatId, "⚠️ حجم فایل بیش از حد مجاز تلگرام بات (۲۰ مگابایت) است."));
          return new Response("OK", { status: 200 });
        }
        const caption = message.caption || "محتوای این فایل را بررسی، تحلیل و نکات مهم آن را تشریح کن.";
        ctx.waitUntil(handleDocumentPipeline(token, chatId, fileId, fileName, caption, env));
        return new Response("OK", { status: 200 });
      }

      // 5. Photos / Vision
      if (message.photo && message.photo.length > 0) {
        const highestResPhoto = message.photo[message.photo.length - 1];
        const caption = message.caption || "این تصویر را با جزییات کامل، استدلال دقیق و ساختاربندی تمیز تحلیل کن.";
        ctx.waitUntil(handleVisionPipeline(token, chatId, highestResPhoto.file_id, caption, env));
        return new Response("OK", { status: 200 });
      }

      // 6. Voice / Audio (STT)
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
const userModes = {};
const userSkills = {};

async function handleCallbackQuery(token, callbackQuery, env) {
  const data = callbackQuery.data;
  const chatId = callbackQuery.message?.chat?.id;
  const queryId = callbackQuery.id;

  fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: queryId })
  }).catch(() => {});

  if (!chatId) return;

  if (data === "cmd_status") {
    await sendStatusReport(token, chatId);
  } else if (data === "cmd_clear") {
    chatMemory[chatId] = [];
    await sendMessage(token, chatId, "✨ <b>حافظه گفتگو با موفقیت پاکسازی شد.</b>\nاکنون می‌توانید موضوع جدیدی را آغاز کنید.");
  } else if (data === "cmd_export") {
    await handleExportChatPipeline(token, chatId, env);
  } else if (data === "cmd_help") {
    const helpMsg = `📖 <b>راهنمای جامع دستورات Sylvie AI Pro</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `🔹 <b>چندرسانه‌ای و ارتباطی:</b>\n` +
      `▫️ <code>/draw</code> : تولید تصویر هوش مصنوعی\n` +
      `▫️ <code>/tts</code> : تبدیل متن به گفتار صوتی\n` +
      `▫️ <code>/export</code> : دانلود تاریخچه چت\n` +
      `▫️ <code>/search</code> : جستجوی زنده وب\n\n` +
      `🔹 <b>ابزارهای تخصصی و مهندسی:</b>\n` +
      `▫️ <code>/summarize</code> : خلاصه‌سازی متن و مقالات\n` +
      `▫️ <code>/json</code> : فرمت‌دهی و اعتبارسنجی JSON\n` +
      `▫️ <code>/sentiment</code> : تحلیل لحن و بار عاطفی\n` +
      `▫️ <code>/review</code> : ممیزی امنیتی و بررسی کد\n` +
      `▫️ <code>/prompt</code> : بهینه‌سازی پرامپت\n` +
      `▫️ <code>/regex</code> : کالبدشکافی عبارات منظم\n` +
      `▫️ <code>/commit</code> : پیشنهاد پیام کامیت گیت\n` +
      `▫️ <code>/sql</code> : تحلیل و بهینه‌سازی کوئری\n` +
      `▫️ <code>/cron</code> : ترجمه زمان‌بندی Cron Job\n` +
      `▫️ <code>/base64</code> : انکود و دیکود بیس۶۴\n` +
      `▫️ <code>/time</code> : تبدیل تایم‌استمپ یونیکس\n` +
      `▫️ <code>/uuid</code> : ساخت شناسه امن UUIDv4\n` +
      `▫️ <code>/minify</code> : فشرده‌سازی و پاکسازی کد\n` +
      `▫️ <code>/table</code> : تبدیل داده به جدول مارک‌داون\n` +
      `▫️ <code>/hash</code> : محاسبه هش امن SHA-256\n` +
      `▫️ <code>/password</code> : تولید گذرواژه تصادفی امن\n` +
      `▫️ <code>/url</code> : آنالیز و کالبدشکافی لینک وب\n` +
      `▫️ <code>/stats</code> : آمار کلمات و زمان مطالعه\n` +
      `▫️ <code>/convert</code> : مبدل واحدهای فیزیکی و داده\n` +
      `▫️ <code>/diff</code> : مقایسه سطر به سطر دو متن\n` +
      `▫️ <code>/ip</code> : محاسبه شبکه، ساب‌نت و CIDR\n` +
      `▫️ <code>/jwt</code> : کالبدشکافی و آنالیز توکن JWT\n` +
      `▫️ <code>/qr</code> : ساخت بارکد تصویری QR Code\n` +
      `▫️ <code>/color</code> : تبدیل کدهای رنگ و کنتراست\n` +
      `▫️ <code>/quote</code> : سخن و اندیشه روز بزرگان\n` +
      `▫️ <code>محاسبه کن</code> : حل قطعی و فوری ریاضیات\n\n` +
      `<i>💡 همچنین بدون دستورات بالا، می‌توانید مستقیماً سوال، متن، عکس یا ویس بفرستید.</i>`;
    await sendMessage(token, chatId, helpMsg);
  } else if (data === "set_mode_fast") {
    userModes[chatId] = "fast";
    await sendMessage(token, chatId, "⚡️ <b>حالت پردازش: سرعت توربو فعال شد</b>\nپاسخ‌ها توسط پردازشگر پرسرعت Groq LPU تولید خواهند شد.");
    await handleCallbackQuery(token, { data: "cmd_main_menu", message: callbackQuery.message, id: queryId }, env);
  } else if (data === "set_mode_uncensored") {
    userModes[chatId] = "uncensored";
    await sendMessage(token, chatId, "🔓 <b>حالت پردازش: بدون سانسور فعال شد</b>\nپاسخ‌ها با بهره‌گیری از مدل‌های نامحدود Nemotron 550B و Qwen4 تولید خواهند شد.");
    await handleCallbackQuery(token, { data: "cmd_main_menu", message: callbackQuery.message, id: queryId }, env);
  } else if (data === "skill_code") {
    userSkills[chatId] = "code";
    await sendMessage(token, chatId, "💻 <b>مهارت فعال: مهندسی ارشد نرم‌افزار</b>\n━━━━━━━━━━━━━━━━━━━━━━\nتمرکز بر معماری تمیز، امنیت، پیچیدگی Big-O و کدهای آماده پروداکشن.");
    await handleCallbackQuery(token, { data: "cmd_main_menu", message: callbackQuery.message, id: queryId }, env);
  } else if (data === "skill_security") {
    userSkills[chatId] = "security";
    await sendMessage(token, chatId, "🛡 <b>مهارت فعال: امنیت سایبری و DevSecOps</b>\n━━━━━━━━━━━━━━━━━━━━━━\nتمرکز بر ممیزی امنیتی، استانداردهای OWASP و کاهش سطح حمله.");
    await handleCallbackQuery(token, { data: "cmd_main_menu", message: callbackQuery.message, id: queryId }, env);
  } else if (data === "skill_writer") {
    userSkills[chatId] = "writer";
    await sendMessage(token, chatId, "✍️ <b>مهارت فعال: نویسندگی خلاق و سناریونویسی</b>\n━━━━━━━━━━━━━━━━━━━━━━\nتمرکز بر لحن جذاب، نگارش گیرا و ادبیات مخاطب‌پسند.");
    await handleCallbackQuery(token, { data: "cmd_main_menu", message: callbackQuery.message, id: queryId }, env);
  } else if (data === "skill_research") {
    userSkills[chatId] = "research";
    await sendMessage(token, chatId, "🔬 <b>مهارت فعال: پژوهش و تفکر اصولی</b>\n━━━━━━━━━━━━━━━━━━━━━━\nتحلیل عمیق منطقی، استدلال از اصول اولیه و استخراج فکت‌های موثق.");
    await handleCallbackQuery(token, { data: "cmd_main_menu", message: callbackQuery.message, id: queryId }, env);
  } else if (data === "skill_translator") {
    userSkills[chatId] = "translator";
    await sendMessage(token, chatId, "🌍 <b>مهارت فعال: مترجم و ویراستار تخصصی</b>\n━━━━━━━━━━━━━━━━━━━━━━\nترجمه طبیعی، روان و تطبیق اصطلاحات بومی با حفظ لحن زبان مبدا.");
    await handleCallbackQuery(token, { data: "cmd_main_menu", message: callbackQuery.message, id: queryId }, env);
  } else if (data === "cmd_draw_help") {
    const drawHelp = `🎨 <b>راهنمای تولید تصویر هوش مصنوعی</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `برای تولید تصویر هنری دلخواه، پیام خود را با فرمت زیر بنویسید:\n\n` +
      `▫️ <code>/draw منظره غروب خورشید در کوهستان سایبرپانک</code>\n` +
      `▫️ <code>عکس بساز از فضانوردی که روی مریخ چای می‌نوشد</code>\n\n` +
      `<i>🖼 تصویر با وضوح بالا (۱۰۲۴ × ۱۰۲۴) مستقیماً در چت برایتان ارسال می‌شود.</i>`;
    await sendMessage(token, chatId, drawHelp);
  } else if (data === "cmd_tools_menu") {
    const toolsMenuMsg = `🧰 <b>جعبه‌ابزار تخصصی و کاربردی Sylvie AI Pro</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `برای استفاده سریع، روی هر دستور زیر کلیک کنید یا دکمه‌های شیشه‌ای را بزنید:\n\n` +
      `▫️ 🖥 <b>تحلیل شبکه و آی‌پی:</b> <code>/ip 1.1.1.1</code>\n` +
      `▫️ 🛡 <b>کالبدشکافی توکن:</b> <code>/jwt eyJhbGci...</code>\n` +
      `▫️ 📱 <b>ساخت بارکد کیو‌آر:</b> <code>/qr https://google.com</code>\n` +
      `▫️ 🎨 <b>تحلیل رنگ و کنتراست:</b> <code>/color #3498db</code>\n` +
      `▫️ 🔐 <b>تولید گذرواژه امن:</b> <code>/password 20</code>\n` +
      `▫️ 🆔 <b>تولید شناسه یونیک:</b> <code>/uuid</code>\n` +
      `▫️ 🔒 <b>محاسبه هش SHA-256:</b> <code>/hash متن نمونه</code>\n` +
      `▫️ 🌐 <b>کالبدشکافی لینک وب:</b> <code>/url https://example.com/api?id=5</code>\n` +
      `▫️ 📐 <b>تبدیل واحدها:</b> <code>/convert 100 km to mi</code>\n` +
      `▫️ 📊 <b>آمار و سنجش متن:</b> <code>/stats متن مورد نظر</code>\n` +
      `▫️ 🔍 <b>مقایسه و تفاوت متن:</b> <code>/diff متن الف --- متن ب</code>\n` +
      `▫️ ✨ <b>سخن و اندیشه روز:</b> <code>/quote</code>`;
    const toolsKeyboard = {
      inline_keyboard: [
        [
          { text: "🆔 شناسه UUID", callback_data: "tool_uuid" },
          { text: "🔐 پسورد امن", callback_data: "tool_password" }
        ],
        [
          { text: "🕒 زمان و تقویم", callback_data: "tool_time" },
          { text: "✨ سخن روز", callback_data: "tool_quote" }
        ],
        [
          { text: "📊 وضعیت سیستم", callback_data: "cmd_status" },
          { text: "📖 راهنمای کامل", callback_data: "cmd_help" }
        ],
        [
          { text: "🔙 منوی اصلی", callback_data: "cmd_main_menu" }
        ]
      ]
    };
    await sendMessageWithKeyboard(token, chatId, toolsMenuMsg, toolsKeyboard);
  } else if (data === "cmd_main_menu") {
    const activeSkill = userSkills[chatId] || "general";
    const skillNames = {
      general: "دستیار عمومی",
      code: "مهندسی نرم‌افزار",
      security: "امنیت و DevSecOps",
      writer: "نویسندگی خلاق",
      research: "پژوهش و تحلیل",
      translator: "ترجمه تخصصی"
    };
    const modeNames = {
      auto: "هوشمند و خودکار",
      fast: "سرعت توربو (Groq)",
      uncensored: "بدون سانسور"
    };
    const currentMode = modeNames[userModes[chatId] || "auto"];
    const currentSkill = skillNames[activeSkill] || "دستیار عمومی";
    const currentSkillKey = userSkills[chatId] || "general";
    const currentModeKey = userModes[chatId] || "auto";

    const welcome = `✨ <b>سلام! من Sylvie هستم؛ دستیار هوش مصنوعی شما.</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `💡 <i>هر سوالی دارید بنویسید، یا عکس، ویس و کدهایتان را ارسال کنید.</i>\n\n` +
      `⚙️ <b>وضعیت کنونی:</b>\n` +
      `▫️ مهارت فعال: <b>${currentSkill}</b>\n` +
      `▫️ حالت پردازش: <b>${currentMode}</b>\n\n` +
      `<i>👇 از گزینه‌های زیر استفاده کنید:</i>`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: "🧰 جعبه‌ابزار کاربردی", callback_data: "cmd_tools_menu" },
          { text: "📖 راهنمای کامل", callback_data: "cmd_help" }
        ],
        [
          { text: (currentSkillKey === "code" ? "🔘 " : "") + "💻 کدنویسی", callback_data: "skill_code" },
          { text: (currentSkillKey === "security" ? "🔘 " : "") + "🛡 امنیت سایبری", callback_data: "skill_security" }
        ],
        [
          { text: (currentSkillKey === "writer" ? "🔘 " : "") + "✍️ نویسندگی", callback_data: "skill_writer" },
          { text: (currentSkillKey === "research" ? "🔘 " : "") + "🔬 پژوهش و تحلیل", callback_data: "skill_research" }
        ],
        [
          { text: (currentSkillKey === "translator" ? "🔘 " : "") + "🌍 ترجمه متون", callback_data: "skill_translator" },
          { text: "📦 خروجی چت", callback_data: "cmd_export" }
        ],
        [
          { text: (currentModeKey === "fast" ? "🔘 " : "") + "⚡️ حالت پرسرعت", callback_data: "set_mode_fast" },
          { text: (currentModeKey === "uncensored" ? "🔘 " : "") + "🔓 حالت نامحدود", callback_data: "set_mode_uncensored" }
        ],
        [
          { text: "📊 وضعیت سیستم", callback_data: "cmd_status" },
          { text: "🧹 شروع گفتگوی جدید", callback_data: "cmd_clear" }
        ]
      ]
    };
    await sendMessageWithKeyboard(token, chatId, welcome, keyboard);
  } else if (data === "tool_uuid") {
    const uuid = generateSecureUuid();
    await sendMessage(token, chatId, `🆔 <b>تولید شناسه استاندارد امن (UUIDv4):</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `<code>${uuid}</code>\n\n` +
      `<i>🔒 تولید شده توسط مولد تصادفی امن رمزارزی (CSPRNG).</i>`);
  } else if (data === "tool_password") {
    const pass = generateStrongPassword(18);
    await sendMessage(token, chatId, `🔐 <b>گذرواژه تصادفی امن و پیچیده:</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `<code>${escapeHtml(pass)}</code>\n\n` +
      `<i>🔒 تولید شده با ۱۸ کاراکتر ترکیبی و استانداردهای CSPRNG.</i>`);
  } else if (data === "tool_time") {
    const timeResult = processTimestampConversion("");
    const timeMsg = `🕒 <b>زمان زنده و تبدیل تایم‌استمپ:</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `▫️ <b>تقویم خورشیدی (تهران):</b> <code>${timeResult.localFaString}</code>\n` +
      `▫️ <b>ثانیه یونیکس (Epoch):</b> <code>${timeResult.unixSeconds}</code>\n` +
      `▫️ <b>فرمت استاندارد ISO:</b> <code>${timeResult.isoUtc}</code>`;
    await sendMessage(token, chatId, timeMsg);
  } else if (data === "tool_quote") {
    const quotes = [
      { quote: "تنها راه انجام کارهای بزرگ، عشق ورزیدن به کاری است که انجام می‌دهید.", author: "استیو جابز" },
      { quote: "تخیل مهم‌تر از دانش است. دانش محدود است، اما تخیل جهان را در بر می‌گیرد.", author: "آلبرت اینشتین" },
      { quote: "بهترین زمان برای کاشت یک درخت ۲۰ سال پیش بود؛ دومین زمان مناسب همین الان است.", author: "ضرب‌المثل" },
      { quote: "سادگی نهایت پیچیدگی و کمال است.", author: "لئوناردو داوینچی" },
      { quote: "آینده متعلق به کسانی است که به زیبایی رویاهایشان باور دارند.", author: "النور روزولت" },
      { quote: "تغییری باش که می‌خواهی در دنیا ببینی.", author: "مهاتما گاندی" }
    ];
    const selected = quotes[Math.floor(Math.random() * quotes.length)];
    const quoteMsg = `✨ <b>سخن روز و اندیشه برگزیده:</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `<blockquote>«${selected.quote}»</blockquote>\n` +
      `✍️ <b>${selected.author}</b>`;
    await sendMessage(token, chatId, quoteMsg);
  } else if (data === "cmd_tts_help") {
    const ttsHelp = `🗣 <b>راهنمای تبدیل متن به گفتار صوتی (TTS)</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `برای تبدیل متن به وویس طبیعی، پیام خود را با یکی از عبارات زیر بنویسید:\n\n` +
      `▫️ <code>/tts سلام به ربات هوش مصنوعی خوش آمدید</code>\n` +
      `▫️ <code>بخوان این متن را به صورت صوت برای من</code>\n\n` +
      `<i>🎙 فایل صوتی با لهجه استاندارد به‌صورت وویس تلگرام ارسال می‌شود.</i>`;
    await sendMessage(token, chatId, ttsHelp);
  }
}

async function handleInlineQuery(token, inlineQuery, env) {
  const query = inlineQuery.query.trim();
  const inlineId = inlineQuery.id;

  if (!query) {
    await fetch(`https://api.telegram.org/bot${token}/answerInlineQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        inline_query_id: inlineId,
        results: [
          {
            type: "article",
            id: "guide",
            title: "پرسش از Sylvie AI",
            description: "سوال خود را پس از نام ربات تایپ کنید...",
            input_message_content: {
              message_text: "💡 متن یا سوال خود را بعد از تگ ربات بنویسید.",
              parse_mode: "HTML"
            }
          }
        ],
        cache_time: 10
      })
    });
    return;
  }

  const calc = trySolveCalculation(query);
  if (calc !== null) {
    await fetch(`https://api.telegram.org/bot${token}/answerInlineQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        inline_query_id: inlineId,
        results: [
          {
            type: "article",
            id: "calc_res",
            title: `محاسبه: ${calc.result}`,
            description: `${calc.expression} = ${calc.result}`,
            input_message_content: {
              message_text: `🧮 <b>محاسبه ریاضی:</b>\n<pre><code class="language-math">${escapeHtml(calc.expression)} = ${calc.result}</code></pre>`,
              parse_mode: "HTML"
            }
          }
        ],
        cache_time: 30
      })
    });
    return;
  }

  const answerViaProviders = async () => {
    const messages = [
      { role: "system", content: "پاسخ را بسیار دقیق، خوانا، جذاب و فشرده، دقیقاً به زبان کاربر بنویس. هرگز ادعا نکن به اینترنت/جستجو دسترسی نداری؛ این بات جستجوی زندهٔ وب دارد." },
      { role: "user", content: query }
    ];
    const providers = getOrderedProviders(env, "auto").slice(0, 3);
    for (const provider of providers) {
      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        if (provider.type === "gemini") {
          const resp = await fetch(provider.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: messages[0].content }] },
              contents: [{ role: "user", parts: [{ text: query }] }],
              generationConfig: { temperature: 0.6, maxOutputTokens: 400 }
            }),
            signal: controller.signal
          });
          if (resp.ok) {
            const data = await resp.json();
            const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (text && text.trim()) {
              recordStats(provider.id, Date.now() - startedAt, true);
              return text.trim();
            }
          }
        } else {
          const headers = { "Content-Type": "application/json" };
          if (provider.key) headers["Authorization"] = `Bearer ${provider.key}`;
          const resp = await fetch(provider.url, {
            method: "POST",
            headers,
            body: JSON.stringify({ model: provider.model, messages, temperature: 0.6, max_tokens: 400 }),
            signal: controller.signal
          });
          if (resp.ok) {
            const data = await resp.json();
            const text = data?.choices?.[0]?.message?.content;
            if (text && text.trim()) {
              recordStats(provider.id, Date.now() - startedAt, true);
              return text.trim();
            }
          }
        }
      } catch {
        // fall through to the next provider
      } finally {
        clearTimeout(timer);
      }
      recordStats(provider.id, Date.now() - startedAt, false);
    }
    return null;
  };

  try {
    const answer = (await answerViaProviders()) || "پاسخی دریافت نشد. لطفاً کمی بعد دوباره تلاش کنید.";

    await fetch(`https://api.telegram.org/bot${token}/answerInlineQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        inline_query_id: inlineId,
        results: [
          {
            type: "article",
            id: "res_inline",
            title: "پاسخ هوش مصنوعی",
            description: answer.slice(0, 100) + "...",
            input_message_content: {
              message_text: `<b>پرسش:</b> <i>${escapeHtml(query)}</i>\n\n<b>پاسخ Sylvie AI:</b>\n${escapeHtml(answer)}`,
              parse_mode: "HTML"
            }
          }
        ],
        cache_time: 5
      })
    });
  } catch (err) {
    logEvent("warn", "inline_query_failed", { error: String(err?.message || err) });
  }
}

async function handleExportChatPipeline(token, chatId, env) {
  try {
    const history = chatMemory[chatId] || [];
    let memories = [];
    try {
      memories = await createMemoryStore(env || {}).list(chatId, 200);
    } catch {}
    const mdContent = exportChatHistoryAsMarkdown(chatId, history, memories);

    const formData = new FormData();
    formData.append("chat_id", chatId.toString());
    formData.append("document", new Blob([mdContent], { type: "text/markdown; charset=utf-8" }), `chat_history_${chatId}.md`);
    formData.append("caption", "📦 <b>فایل تاریخچه کامل گفتگو آماده شد.</b>");
    formData.append("parse_mode", "HTML");

    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: "POST",
      body: formData
    });
    if (!res.ok) {
      logEvent("warn", "export_send_failed", { status: res.status });
      await sendMessage(token, chatId, "⚠️ خطا در ارسال فایل تاریخچه گفتگو.");
    }
  } catch (err) {
    logEvent("warn", "export_failed", { error: String(err?.message || err) });
    await sendMessage(token, chatId, "⚠️ خطا در ساخت فایل تاریخچه گفتگو.").catch(() => {});
  }
}

async function handleTtsPipeline(token, chatId, text) {
  fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action: "record_voice" })
  }).catch(() => {});

  await sendMessage(token, chatId, `🗣 <i>در حال تبدیل متن به گفتار صوتی...</i>`);

  const audioUrl = buildTtsAudioUrl(text);

  const res = await fetch(`https://api.telegram.org/bot${token}/sendVoice`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      voice: audioUrl,
      caption: `🗣 <i>"${escapeHtml(text)}"</i>`,
      parse_mode: "HTML"
    })
  });

  if (!res.ok) {
    await sendMessage(token, chatId, `⚠️ خطا در ارسال فایل صوتی. می‌توانید صوت را از اینجا گوش دهید:\n${audioUrl}`);
  }
}

async function handleImageGenerationPipeline(token, chatId, prompt) {
  fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action: "upload_photo" })
  }).catch(() => {});

  await sendMessage(token, chatId, `🎨 <i>در حال خلق تصویر هوش مصنوعی برای: "${escapeHtml(prompt)}"...</i>`);

  const imageUrl = buildImageGenerationUrl(prompt);

  const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      photo: imageUrl,
      caption: `✨ <b>تصویر ساخته‌شده با هوش مصنوعی:</b>\n<i>"${escapeHtml(prompt)}"</i>`,
      parse_mode: "HTML"
    })
  });

  if (!res.ok) {
    await sendMessage(token, chatId, `⚠️ خطا در ارسال تصویر. می‌توانید مستقیماً از لینک مشاهده فرمایید:\n${imageUrl}`);
  }
}

async function handleWebSearchPipeline(token, chatId, query, env) {
  await sendMessage(token, chatId, `🌐 <i>در حال جستجوی وب درباره: "${escapeHtml(query)}"...</i>`);

  const webResults = await searchWeb(query);
  const searchPrompt = webResults
    ? `یافته‌های زنده وب:\n"""\n${webResults}\n"""\n\nبا تکیه بر اطلاعات زنده فوق و دانش خود، پاسخ مستند، جامع و ساختاریافته به این موضوع بده:\n${query}`
    : `${query}\n\n[جستجوی زندهٔ وب برای این پرسش نتیجه‌ای برنگرداند. بر اساس دانش خودت پاسخ بده و در یک جملهٔ کوتاه اشاره کن که دادهٔ لحظه‌ای این بار در دسترس نبود — اما هرگز نگو به اینترنت دسترسی نداری.]`;

  await handleUnifiedAiPipeline(token, chatId, searchPrompt, env);
}

// Capability facts appended to every skill prompt. Without this,
// free-tier models reflexively claim they have no internet access —
// even though this bot ships a real web-search tool.
const SYLVIE_CAPABILITIES_PROMPT = `[Your capabilities as Sylvie in Telegram (always true — never contradict them):
- You HAVE live web search. When the user message contains a "یافته‌های زنده وب" (live web findings) block, base your answer on it and mention the sources it names. Never say you have no internet access, cannot browse, or cannot search.
- If asked about breaking news and no live findings are attached this turn, briefly say live data is not attached this time and point to the best sources — but never claim you entirely lack internet/search tools; this bot has them.
- Always reply in exactly the user's language (Persian message -> Persian reply, English message -> English reply). Never switch languages mid-conversation.]`;

async function handleUnifiedAiPipeline(token, chatId, userText, env) {
  fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action: "typing" })
  }).catch(() => {});

  if (!chatMemory[chatId]) chatMemory[chatId] = [];
  chatMemory[chatId].push({ role: "user", content: userText });
  if (chatMemory[chatId].length > 8) chatMemory[chatId] = chatMemory[chatId].slice(-8);

  const activeSkill = userSkills[chatId] || "general";
  let systemPrompt = getSkillPrompt(activeSkill);
  systemPrompt += "\n\n" + SYLVIE_CAPABILITIES_PROMPT;

  // Sylvie long-term memory: recall relevant context, then store this turn.
  const memoryStore = createMemoryStore(env);
  const recalled = await memoryStore.recall(chatId, userText, 4).catch(() => []);
  if (recalled.length) {
    systemPrompt += "\n\n[یادآوری از حافظه بلندمدت همین کاربر:\n" + recalled.map((m) => `- ${m.text}`).join("\n") + "\n]";
  }
  if (isGodmodeEnabled(env)) systemPrompt += "\n\n" + GODMODE_GUIDANCE;
  await memoryStore.remember(chatId, "user", userText).catch(() => {});

  const history = [
    { role: "system", content: systemPrompt },
    ...chatMemory[chatId]
  ];

  const mode = userModes[chatId] || "auto";
  const providers = getOrderedProviders(env, mode);

  let messageId = null;
  let accumulatedText = "";
  let lastEditTime = 0;
  let isInitialSent = false;
  let isEditing = false;

  // Immediate visual feedback to satisfy human micro-expectation (UX Psychology)
  const initialPlaceholder = await sendMessage(token, chatId, "💭 <i>در حال تفکر و پردازش...</i>");
  const initialData = await initialPlaceholder.json().catch(() => ({}));
  if (initialData?.result?.message_id) {
    messageId = initialData.result.message_id;
    isInitialSent = true;
  }

  const queueEdit = async () => {
    if (isEditing || !messageId) return;
    isEditing = true;
    lastEditTime = Date.now();
    await editMessage(token, chatId, messageId, accumulatedText + " ✍️").catch(() => {});
    isEditing = false;
  };

  const pipelineStartedAt = Date.now();
  const PIPELINE_BUDGET_MS = 90000;
  for (const provider of providers) {
    if (Date.now() - pipelineStartedAt > PIPELINE_BUDGET_MS) break;
    const startTime = Date.now();
    try {
      if (provider.type === "gemini") {
        const geminiContents = chatMemory[chatId].map(msg => ({
          role: msg.role === "assistant" ? "model" : "user",
          parts: [{ text: msg.content }]
        }));

        const geminiController = new AbortController();
        const geminiTimeoutId = setTimeout(() => geminiController.abort(), 11000);
        const resp = await fetch(provider.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: geminiContents.length > 0 ? geminiContents : [{ role: "user", parts: [{ text: userText }] }],
            generationConfig: { temperature: 0.7 }
          }),
          signal: geminiController.signal
        });
        clearTimeout(geminiTimeoutId);

        if (resp.ok) {
          const data = await resp.json();
          const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (reply && reply.trim()) {
            recordStats(provider.id, Date.now() - startTime, true);
            chatMemory[chatId].push({ role: "assistant", content: reply.trim() });
            await memoryStore.remember(chatId, "assistant", reply.trim()).catch(() => {});
            if (messageId) {
              await editMessage(token, chatId, messageId, reply.trim()).catch(async () => {
                await deliverFinalResponse(token, chatId, reply.trim());
              });
            } else {
              await deliverFinalResponse(token, chatId, reply.trim());
            }
            return;
          }
        }
        recordStats(provider.id, Date.now() - startTime, false);
        continue;
      }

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
      const streamDeadline = Date.now() + 30000;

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
        if (Date.now() > streamDeadline) {
          try { await reader.cancel(); } catch {}
          break;
        }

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
        await memoryStore.remember(chatId, "assistant", accumulatedText.trim()).catch(() => {});
        if (messageId) {
          const editRes = await editMessage(token, chatId, messageId, accumulatedText.trim());
          if (!editRes.ok) {
            await deliverFinalResponse(token, chatId, accumulatedText.trim());
          }
        } else {
          await deliverFinalResponse(token, chatId, accumulatedText.trim());
        }
        return;
      } else {
        recordStats(provider.id, Date.now() - startTime, false);
      }
    } catch {
      recordStats(provider.id, Date.now() - startTime, false);
    }
  }

  await sendMessage(token, chatId, "خطا در پردازش پیام از طریق همه ارائه‌دهنده‌ها. لطفاً مجدداً امتحان کنید.");
}

async function deliverFinalResponse(token, chatId, fullText) {
  if (fullText.length <= 4000) {
    await sendMessage(token, chatId, fullText);
    return;
  }

  const chunks = [];
  let remaining = fullText;
  while (remaining.length > 0) {
    if (remaining.length <= 3900) {
      chunks.push(remaining);
      break;
    }
    let splitIdx = remaining.lastIndexOf("\n", 3900);
    if (splitIdx < 2000) splitIdx = 3900;
    // Never split a surrogate pair (emoji) across chunks: if the
    // boundary lands right after a high surrogate, move it back one
    // code unit so the pair stays together in the next chunk.
    const beforeBoundary = remaining.charCodeAt(splitIdx - 1);
    if (beforeBoundary >= 0xd800 && beforeBoundary <= 0xdbff) splitIdx -= 1;
    chunks.push(remaining.slice(0, splitIdx));
    remaining = remaining.slice(splitIdx);
  }

  for (const chunk of chunks) {
    await sendMessage(token, chatId, chunk.trim());
  }
}

async function handleDocumentPipeline(token, chatId, fileId, fileName, caption, env) {
  await sendMessage(token, chatId, `📄 <i>فایل "${escapeHtml(fileName)}" دریافت شد؛ در حال بررسی...</i>`);

  try {
    const fileInfo = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${fileId}`).then(r => r.json());
    const filePath = fileInfo?.result?.file_path;
    if (!filePath) {
      await sendMessage(token, chatId, "خطا در دریافت فایل از سرور تلگرام.");
      return;
    }

    const fileContent = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`).then(r => r.text());
    const truncatedContent = fileContent.slice(0, 12000);

    const prompt = `این فایل با نام "${fileName}" برای شما ارسال شده است.\n\nتوضیحات کاربر: ${caption}\n\nمحتوای فایل:\n\`\`\`\n${truncatedContent}\n\`\`\``;
    await handleUnifiedAiPipeline(token, chatId, prompt, env);
  } catch (err) {
    await sendMessage(token, chatId, "خطا در خواندن فایل: " + err.message);
  }
}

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

    const geminiKey = env.GEMINI_API_KEY;
    if (!geminiKey) {
      await sendMessage(token, chatId, "سرویس بینایی ماشین پیکربندی نشده است (GEMINI_API_KEY).");
      return;
    }
    const visionUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`;

    const resp = await fetch(visionUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: caption },
              { inline_data: { mime_type: "image/jpeg", data: base64Image } }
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
        await deliverFinalResponse(token, chatId, `🔍 <b>تحلیل هوشمند تصویر:</b>\n\n${analysis.trim()}`);
        return;
      }
    }

    await sendMessage(token, chatId, "سرویس بینایی ماشین در این لحظه پاسخگو نبود.");
  } catch (err) {
    await sendMessage(token, chatId, "خطا در پردازش تصویر: " + err.message);
  }
}

async function handleVoicePipeline(token, chatId, fileId, env) {
  await sendMessage(token, chatId, "🎙 <i>صوت دریافت شد؛ در حال پیاده‌سازی متن...</i>");

  try {
    const fileInfo = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${fileId}`).then(r => r.json());
    const filePath = fileInfo?.result?.file_path;
    if (!filePath) {
      await sendMessage(token, chatId, "خطا در دریافت فایل صوتی.");
      return;
    }

    const audioBytes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`).then(r => r.arrayBuffer());
    const groqKey = env.GROQ_API_KEY;
    if (!groqKey) {
      await sendMessage(token, chatId, "سرویس تبدیل گفتار به متن پیکربندی نشده است (GROQ_API_KEY).");
      return;
    }

    const formData = new FormData();
    formData.append("file", new Blob([audioBytes], { type: "audio/ogg" }), "voice.ogg");
    formData.append("model", "whisper-large-v3-turbo");

    const sttResp = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${groqKey}` },
      body: formData
    });

    if (!sttResp.ok) {
      await sendMessage(token, chatId, "خطا در تبدیل گفتار به متن.");
      return;
    }

    const sttData = await sttResp.json();
    const transcript = sttData?.text;

    if (!transcript || !transcript.trim()) {
      await sendMessage(token, chatId, "صدایی از پیام صوتی تشخیص داده نشد.");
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
  const circuits = getCircuitStatus();
  let report = `📊 <b>داشبورد پایش زنده و وضعیت مدل‌ها</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

  for (const [id, data] of sorted) {
    const circuit = circuits[id];
    const circuitOpen = !!(circuit && circuit.open);
    const healthIcon = circuitOpen ? "🔴" : (data.fail === 0 ? "🟢" : "🟡");
    const circuitLine = circuitOpen
      ? `   ⛔ مدار باز است — تلاش مجدد تا <code>${Math.ceil(circuit.retryInMs / 1000)}s</code> دیگر\n`
      : "";
    report += `${healthIcon} <b>${data.name}</b> · <code>${data.tier}</code>\n` +
      `   ⚡️ تاخیر: <b>${data.latency}ms</b>  |  🎯 امتیاز: <code>${data.score}</code>\n` +
      `   ✅ موفق: <code>${data.ok}</code>  |  ❌ خطا: <code>${data.fail}</code>\n` +
      circuitLine + `\n`;
  }

  report += `<i>💡 چیدمان و هدایت درخواست‌ها به‌صورت بلادرنگ بر اساس سلامت و کمترین تاخیر انجام می‌گیرد.</i>`;
  await sendMessage(token, chatId, report);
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
  if (typeof str !== "string") return "";
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Fallback used when Telegram rejects the HTML variant: strip the
// formatting tags we generate ourselves so the plain-text resend
// stays readable instead of showing raw markup.
function stripTelegramHtml(text) {
  return String(text).replace(/<\/?(b|strong|i|em|u|s|strike|code|pre|a|blockquote|span|sub|sup|tg-spoiler)\b[^>]*>/gi, "");
}

// Telegram has no table rendering: pipe tables arrive as raw
// "| --- |" noise (especially garbled in RTL). Convert each markdown
// table into titled lines: <b>first cell</b> — remaining cells joined
// with " · ". Placeholder-only cells (empty or a lone dash, e.g. a
// missing link column) are dropped. Pure-Latin/number cells are
// wrapped in <code> so they keep stable LTR ordering inside RTL text.
// Runs after HTML escaping, so cell contents are already safe to embed.
function convertMarkdownTables(text) {
  const isSeparator = (l) => /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.includes("---");
  const isPipeRow = (l) => l.includes("|") && l.trim() !== "";
  const cellsOf = (l) => {
    let t = l.trim();
    if (t.startsWith("|")) t = t.slice(1);
    if (t.endsWith("|")) t = t.slice(0, -1);
    return t.split("|").map((c) => c.trim());
  };
  const fmtCell = (c) =>
    /[A-Za-z0-9]/.test(c) && !/[\u0600-\u06FF]/.test(c) ? `<code>${c}</code>` : c;
  const lines = text.split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (isPipeRow(lines[i]) && i + 1 < lines.length && isSeparator(lines[i + 1])) {
      i += 2; // header row + separator row consumed
      const rows = [];
      while (i < lines.length && isPipeRow(lines[i]) && !isSeparator(lines[i])) {
        const cells = cellsOf(lines[i]).filter((c) => c !== "" && !/^[-—–]+$/.test(c));
        if (cells.length >= 2) {
          rows.push(`<b>${cells[0]}</b> — ${cells.slice(1).map(fmtCell).join(" · ")}`);
        } else if (cells.length === 1) {
          rows.push(fmtCell(cells[0]));
        }
        i++;
      }
      if (rows.length) {
        if (out.length && out[out.length - 1].trim() !== "") out.push("");
        out.push(...rows);
        if (i < lines.length) out.push("");
      }
      continue;
    }
    out.push(lines[i]);
    i++;
  }
  return out.join("\n");
}

function markdownToTelegramHtml(md) {
  if (typeof md !== "string") return "";

  // Step 1: Protect code blocks and inline codes first
  const codeBlocks = [];
  let text = md.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (m, l, code) => {
    const placeholder = `@@@CODEBLOCK${codeBlocks.length}@@@`;
    codeBlocks.push(`<pre><code>${code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</code></pre>`);
    return placeholder;
  });

  const inlineCodes = [];
  text = text.replace(/`([^`]+)`/g, (m, code) => {
    const placeholder = `@@@INLINECODE${inlineCodes.length}@@@`;
    inlineCodes.push(`<code>${code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</code>`);
    return placeholder;
  });

  // Step 2: Protect pre-existing valid Telegram HTML tags
  const validHtmlTags = [];
  text = text.replace(/<\/?(?:b|strong|i|em|code|pre|a|blockquote|s|strike|u)\b[^>]*>/gi, (tag) => {
    const placeholder = `@@@HTMLTAG${validHtmlTags.length}@@@`;
    validHtmlTags.push(tag);
    return placeholder;
  });

  // Step 3: Escape raw HTML entities (&, <, >) that are not protected tags
  text = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // Step 3b: Markdown tables -> Telegram-friendly titled lines
  text = convertMarkdownTables(text);

  // Step 4: Markdown link formatting
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s\)]+)\)/g, '<a href="$2">$1</a>');

  // Step 5: Headers, blockquotes, bullet points
  text = text.replace(/^#{1,4}\s+(.+)$/gm, "<b>$1</b>");
  text = text.replace(/^>\s+(.+)$/gm, "<blockquote>$1</blockquote>");
  text = text.replace(/^[*-]\s+(.+)$/gm, "▫️ $1");

  // Step 6: Markdown bold, italic, strikethrough
  text = text.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  text = text.replace(/(^|[^\*])\*([^\*]+)\*([^\*]|$)/g, "$1<i>$2</i>$3");
  text = text.replace(/(^|[^_])_([^_]+)_([^_]|$)/g, "$1<i>$2</i>$3");
  text = text.replace(/~~([^~]+)~~/g, "<s>$1</s>");

  // Step 7: Restore protected valid HTML tags
  validHtmlTags.forEach((t, idx) => {
    text = text.replaceAll(`@@@HTMLTAG${idx}@@@`, t);
  });

  // Step 8: Restore codes
  inlineCodes.forEach((c, idx) => {
    text = text.replaceAll(`@@@INLINECODE${idx}@@@`, c);
  });
  codeBlocks.forEach((c, idx) => {
    text = text.replaceAll(`@@@CODEBLOCK${idx}@@@`, c);
  });

  return text;
}

// POST to the Telegram Bot API with one bounded retry on HTTP 429:
// Telegram reports the flood-control wait in parameters.retry_after;
// we honor it (capped at 15s) plus a small jitter, then repeat once.
async function telegramPost(token, method, payload) {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  };
  let res = await fetch(url, init);
  if (res.status === 429) {
    const data = await res.json().catch(() => null);
    const waitSec = Math.min(Math.max(Number(data?.parameters?.retry_after) || 1, 0), 15);
    await new Promise((resolve) => setTimeout(resolve, waitSec * 1000 + Math.floor(Math.random() * 250)));
    res = await fetch(url, init);
  }
  return res;
}

async function sendMessage(token, chatId, text) {
  const html = markdownToTelegramHtml(text);
  const res = await telegramPost(token, "sendMessage", { chat_id: chatId, text: html, parse_mode: "HTML" });
  if (!res.ok) {
    return telegramPost(token, "sendMessage", { chat_id: chatId, text: stripTelegramHtml(text) });
  }
  return res;
}

async function sendMessageWithKeyboard(token, chatId, text, keyboard) {
  const html = markdownToTelegramHtml(text);
  return telegramPost(token, "sendMessage", { chat_id: chatId, text: html, parse_mode: "HTML", reply_markup: keyboard });
}

async function editMessage(token, chatId, messageId, text) {
  const html = markdownToTelegramHtml(text);
  const res = await telegramPost(token, "editMessageText", { chat_id: chatId, message_id: messageId, text: html, parse_mode: "HTML" });
  if (!res.ok) {
    return telegramPost(token, "editMessageText", { chat_id: chatId, message_id: messageId, text: stripTelegramHtml(text) });
  }
  return res;
}
