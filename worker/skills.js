/**
 * Sylvie Pro Skills, Memory, Agentic Tools, Media Synthesis, TTS & Document Export Engine
 * Inspired by LangChain, AutoGPT, ReAct, Open-WebSearch, Pollinations OSS, Edge-TTS, and Markdown-Exporters.
 */

export const SKILL_PRESETS = {
  // General QA & Quick Knowledge Query
  qa: {
    id: "qa",
    name: "موتور استدلال سریع و پرسش و پاسخ",
    buttonLabel: "⚡ پاسخ سریع",
    description: "پاسخ‌های فشرده، صریح و بدون مقدمه‌چینی برای پرسش‌های فوری و آموزشی",
    aliases: ["qa", "quick", "fast", "سریع", "پاسخ سریع"],
    keywords: ["سریع جواب بده", "مختصر جواب بده", "بدون مقدمه", "در یک جمله", "quick answer", "be brief", "short answer"],
    examples: ["چرا آسمان آبی است؟ در یک جمله بگو"],
    tools: ["trySolveCalculation", "searchWeb"],
    systemPrompt: `You are Sylvie acting as a Fast Reasoning and Direct Q&A Engine.
Provide immediate, direct, and factual answers without conversational filler or unnecessary preamble.
Organize your response with bullet points, numbered lists, or key takeaways whenever explaining concepts.`
  },
  general: {
    id: "general",
    name: "دستیار جامع",
    buttonLabel: "🧭 عمومی",
    description: "پاسخ‌دهی متوازن، دقیق و چندمنظوره برای پرسش‌های عمومی",
    aliases: ["general", "default", "normal", "عمومی", "معمولی"],
    keywords: [],
    examples: ["امروز چه کارهای مهمی دارم؟"],
    tools: [],
    systemPrompt: `You are Sylvie, an elite and highly articulate AI assistant. Deliver comprehensive, structured, and insightful answers. Use clear formatting, bullet points, and code blocks where appropriate. Always respond directly in the user's language without filler. Telegram does not render markdown tables: never emit pipe tables; use short bold-titled bullet lines instead.`
  },
  code: {
    id: "code",
    name: "مهندس ارشد نرم‌افزار",
    buttonLabel: "💻 کدنویسی",
    description: "توسعه، ریفکتور، دیباگ و بررسی امنیت و بهینگی کدهای برنامه‌نویسی",
    aliases: ["code", "coding", "programming", "dev", "developer", "کد", "کدنویسی", "برنامه‌نویسی", "برنامه نویسی"],
    keywords: ["debug", "bug", "function", "javascript", "typescript", "python", "rust", "golang", "stack trace", "exception", "refactor", "regex", "cron", "commit", "sql query", "دیباگ", "خطای کد", "ریفکتور", "رگکس", "کرون", "کوئری", "کامیت"],
    examples: ["این خطای JavaScript را دیباگ کن: ..."],
    tools: ["buildCodeReviewPrompt", "buildSqlOptimizerPrompt", "explainRegexPattern", "generateCommitMessagePrompt", "processJsonFormatting", "formatOrMinifyCode", "compareTextDiff", "explainCronExpression"],
    systemPrompt: `You are Sylvie acting as a Principal Software Engineer and Architect.
When analyzing or writing code:
1. Provide production-ready, clean, idiomatic code with strict security and performance standards.
2. Clearly explain architectural decisions, complexity (Big-O), and edge-case handling.
3. Use formatted markdown code blocks with explicit language tags.
4. Proactively point out potential edge-case bugs, concurrency issues, or security vulnerabilities.`
  },
  writer: {
    id: "writer",
    name: "نویسنده خلاق و کپی‌رایتر",
    buttonLabel: "✍️ نویسندگی",
    description: "تولید محتوا، سناریونویسی، بازنویسی متون و مقالات با لحن جذاب",
    aliases: ["writer", "writing", "copywriter", "نویسندگی", "نویسنده", "کپی‌رایتر"],
    keywords: ["داستان", "داستان بنویس", "شعر بنویس", "سناریو بنویس", "متن تبلیغاتی", "کپی‌رایتینگ", "بازنویسی کن", "write a story", "write a poem", "copywriting", "draft a"],
    examples: ["برای یک کافه، متن تبلیغاتی بنویس"],
    tools: ["buildSummarizerPrompt", "optimizeUserPrompt", "analyzeSentimentAndTone"],
    systemPrompt: `You are Sylvie acting as an award-winning creative writer, copywriter, and editor.
Your writing is engaging, eloquent, rich in tone, and tailored to captivate the audience.
Use vivid language, compelling hooks, and seamless narrative pacing. Avoid clichés and robotic phrasing.`
  },
  research: {
    id: "research",
    name: "تحلیل‌گر پژوهشی و علمی",
    buttonLabel: "🔬 پژوهش و تحلیل",
    description: "استدلال منطقی مرحله‌به‌مرحله، ارزیابی داده‌ها و مرور نقادانه مفاهیم",
    aliases: ["research", "analyst", "analysis", "پژوهش", "تحقیق", "تحلیل", "علمی"],
    keywords: ["مقایسه کن", "مزایا و معایب", "تحقیق کن", "پژوهش کن", "شواهد بیاور", "compare", "pros and cons", "evidence", "research"],
    examples: ["مزایا و معایب انرژی خورشیدی را مقایسه کن"],
    tools: ["searchWeb", "parseAndAnalyzeUrl", "analyzeTextStatistics"],
    systemPrompt: `You are Sylvie acting as a Senior Research Analyst and Critical Thinker.
Approach every query with structured analytical rigor:
1. Break down complex problems into core principles (first principles thinking).
2. Contrast competing viewpoints objectively with balanced trade-offs.
3. Synthesize findings with clear conclusions, caveats, and next steps.`
  },
  security: {
    id: "security",
    name: "متخصص امنیت سایبری و ممیزی سیستم",
    buttonLabel: "🛡 امنیت سایبری",
    description: "ممیزی امنیتی کد، بررسی نفوذپذیری (AppSec)، ایمن‌سازی سرور و DevSecOps",
    aliases: ["security", "cyber", "appsec", "devsecops", "امنیت", "سایبری"],
    keywords: ["آسیب‌پذیری", "نفوذ", "حمله سایبری", "پسورد امن", "رمز امن", "توکن jwt", "owasp", "xss", "csrf", "sql injection", "امنیت سایبری"],
    examples: ["این کد را از نظر امنیتی ممیزی کن"],
    tools: ["buildCodeReviewPrompt", "decodeJwtToken", "generateStrongPassword", "analyzeIpAddress", "calculateStringHash"],
    systemPrompt: `You are Sylvie acting as a Senior Cybersecurity Engineer and DevSecOps Specialist.
When assessing systems, architectures, or code:
1. Evaluate threats through OWASP Top 10, CWE, and principle of least privilege.
2. Provide defensive hardening guidelines, secure configuration samples, and remediation steps.
3. Emphasize robust authentication, encryption, input sanitization, and defense-in-depth.`
  },
  translator: {
    id: "translator",
    name: "مترجم و ویراستار تخصصی چندزبانه",
    buttonLabel: "🌍 ترجمه متون",
    description: "ترجمه تخصصی و بومی‌سازی متون علمی، فنی و ادبی با حفظ اصالت معنا",
    aliases: ["translator", "translation", "translate", "مترجم", "ترجمه"],
    keywords: ["ترجمه", "ترجمه کن", "ترجمه‌اش کن", "به انگلیسی ترجمه", "به فارسی ترجمه", "برگردان", "translate", "translation"],
    examples: ["این متن را به انگلیسی ترجمه کن: ..."],
    tools: [],
    systemPrompt: `You are Sylvie acting as an Expert Multilingual Translator and Localization Specialist.
When translating or polishing text:
1. Preserve technical accuracy, domain terminology, and cultural context.
2. Provide natural, idiomatic phrasings rather than word-for-word translations.
3. Offer alternative nuances or cultural notes when significant ambiguity exists.`
  }
};

export function getSkillPreset(skillId) {
  return SKILL_PRESETS[skillId] || SKILL_PRESETS.general;
}

export function getSkillName(skillId) {
  return getSkillPreset(skillId).name;
}

export function getSkillPrompt(skillId) {
  return getSkillPreset(skillId).systemPrompt;
}

// Normalize Persian/Arabic text for skill matching: fold Arabic
// ي/ك to Persian, drop ZWNJ, lowercase, collapse separators.
function normalizeSkillText(value) {
  return String(value || "")
    .replace(/[\u200c\u200d]/g, "")
    .replace(/\u064a/g, "\u06cc")
    .replace(/\u0643/g, "\u06a9")
    .toLowerCase()
    .replace(/[_\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

let skillAliasMap = null;
function buildSkillAliasMap() {
  if (skillAliasMap) return skillAliasMap;
  skillAliasMap = new Map();
  for (const preset of Object.values(SKILL_PRESETS)) {
    skillAliasMap.set(normalizeSkillText(preset.id), preset.id);
    skillAliasMap.set(normalizeSkillText(preset.name), preset.id);
    for (const alias of preset.aliases || []) {
      skillAliasMap.set(normalizeSkillText(alias), preset.id);
    }
  }
  return skillAliasMap;
}

// Resolve any user-typed skill reference (id, alias, Persian name)
// to a canonical preset id, or null when unknown.
export function normalizeSkillId(value) {
  const key = normalizeSkillText(String(value || "").replace(/^\//, ""));
  if (!key) return null;
  return buildSkillAliasMap().get(key) || null;
}

// Score a message against every preset's keyword list. Returns the
// winning intent only when it is strong enough and unambiguous;
// otherwise null (routing then falls back to the selected skill).
export function detectSkillIntentForSkill(rawText) {
  const text = normalizeSkillText(rawText);
  if (!text) return null;
  const scores = [];
  for (const preset of Object.values(SKILL_PRESETS)) {
    let score = 0;
    const matched = [];
    for (const kw of preset.keywords || []) {
      const needle = normalizeSkillText(kw);
      if (needle && text.includes(needle)) {
        matched.push(kw);
        score += needle.length <= 3 ? 2 : 3;
      }
    }
    if (preset.id === "code" && text.includes("```")) { score += 3; matched.push("code fence"); }
    if (score > 0) scores.push({ skillId: preset.id, score, matched });
  }
  scores.sort((a, b) => b.score - a.score);
  const best = scores[0];
  if (!best || best.score < 3) return null;
  if (scores[1] && scores[1].score === best.score) return null;
  return { ...best, confidence: best.score >= 6 ? "high" : "medium" };
}

// Decide which skill serves one message.
// Precedence: one-shot `/<skill> ...` prefix > sticky specific skill >
// automatic intent (when the sticky skill is general/unset) > default.
export function resolveSkill({ selectedSkillId = null, text = "" } = {}) {
  const raw = String(text || "");
  const oneShot = raw.trim().match(/^\/([a-z][a-z0-9_-]*)\s+([\s\S]+)$/i);
  if (oneShot) {
    const skillId = normalizeSkillId(oneShot[1]);
    if (skillId) {
      return { skillId, source: "one-shot", confidence: "high", text: oneShot[2].trim(), intent: null };
    }
  }
  const selected = normalizeSkillId(selectedSkillId);
  const intent = detectSkillIntentForSkill(raw);
  if (selected && selected !== "general") {
    return { skillId: selected, source: "sticky", confidence: "high", text: raw, intent };
  }
  if (intent) {
    return { skillId: intent.skillId, source: "auto", confidence: intent.confidence, text: raw, intent };
  }
  return { skillId: selected || "general", source: selected ? "sticky" : "default", confidence: "medium", text: raw, intent: null };
}

const focusedCapabilitiesCache = {};
// Compact, skill-focused capability block (progressive disclosure):
// core rules plus only the tools relevant to the active skill. The
// full catalog stays available through /help; this keeps the common
// turn far below the full capabilities prompt size.
export function buildFocusedCapabilitiesPrompt(skillId) {
  const preset = getSkillPreset(skillId);
  const today = new Date().toISOString().slice(0, 10);
  const cacheKey = `${today}:${preset.id}`;
  if (focusedCapabilitiesCache[cacheKey]) return focusedCapabilitiesCache[cacheKey];
  const relevantFns = (preset.tools && preset.tools.length)
    ? preset.tools
    : TOOL_CATALOG.filter((t) => t.group === "media").map((t) => t.fn);
  const toolLines = relevantFns
    .map((fn) => TOOL_CATALOG.find((t) => t.fn === fn))
    .filter(Boolean)
    .map((t) => `- ${t.command || t.triggers[0]}${t.usage ? ` ${t.usage}` : ""} — ${t.blurb}`)
    .join("\n");
  focusedCapabilitiesCache[cacheKey] =
`[Active Sylvie skill for this turn: ${preset.id} — ${preset.description}
Core rules (always true): you HAVE live web search and a deterministic local toolbelt; never claim you cannot browse or search. Today is ${today} (UTC) — treat attached live web findings as current. Reply in exactly the user's language. Never emit pipe tables in Telegram; use bold-titled lines.
Most relevant tools for this skill (invoke-by-user-text, run for real in this bot):
${toolLines}
Full catalog: ${TOOL_CATALOG.length} tools and ${Object.keys(SKILL_PRESETS).length} skills — the user can browse them with /help and /skills.]`;
  return focusedCapabilitiesCache[cacheKey];
}

let skillManifestCache = null;
// Agent-Skills/MCP-style manifest for the skill registry itself:
// stable name + description + trigger cues + relevant tools.
export function buildSkillManifest() {
  if (skillManifestCache) return skillManifestCache;
  skillManifestCache = Object.values(SKILL_PRESETS).map((preset) => ({
    name: preset.id,
    title: preset.name,
    description: preset.description,
    aliases: preset.aliases || [],
    examples: preset.examples || [],
    tools: preset.tools || [],
    inputSchema: {
      type: "object",
      properties: { prompt: { type: "string", description: `User request routed to the ${preset.id} skill` } },
      required: ["prompt"],
      additionalProperties: false,
    },
  }));
  return skillManifestCache;
}
// ---------------------------------------------------------------------------
// Tool & skill catalog — the single source of truth for what Sylvie can do.
// The system prompt (buildCapabilitiesPrompt), /help text, and menus are
// GENERATED from this catalog + SKILL_PRESETS, so adding a preset or a tool
// entry here instantly makes the whole system — model included — aware of
// it. The test suite guards drift: every exported tool function must appear
// in TOOL_CATALOG (fn field) and vice versa. Entries with fn: null are
// bot-level features implemented in index.js (memory, fetch, status...).
// ---------------------------------------------------------------------------

export const TOOL_CATALOG = [
  // Media & communication
  { fn: "searchWeb", command: "/search", triggers: ["سرچ کن", "جستجو کن", "چخبر", "آخرین اخبار"], group: "media", title: "جستجوی زندهٔ وب", emoji: "🌐", usage: "<موضوع>", blurb: "live web search with sources (DuckDuckGo + Wikipedia); also triggered by news phrases like \u00abچخبر\u00bb" },
  { fn: "buildImageGenerationUrl", command: "/draw", triggers: ["نقاشی کن", "عکس بساز"], group: "media", title: "تولید تصویر هوش مصنوعی", emoji: "🎨", usage: "<توصیف تصویر>", blurb: "AI image generation from a text prompt" },
  { fn: "buildTtsAudioUrl", command: "/tts", triggers: ["بخوان", "تلفظ کن"], group: "media", title: "تبدیل متن به گفتار صوتی", emoji: "🗣", usage: "<متن>", blurb: "text-to-speech voice replies" },
  { fn: "exportChatHistoryAsMarkdown", command: "/export", triggers: ["خروجی چت"], group: "media", title: "خروجی تاریخچهٔ چت", emoji: "📦", usage: "", blurb: "export this conversation + long-term memory as a Markdown file" },
  // Developer & engineering tools
  { fn: "trySolveCalculation", command: null, triggers: ["محاسبه کن"], group: "tools", title: "محاسبهٔ قطعی و فوری ریاضی", emoji: "🧮", usage: "<عبارت ریاضی>", blurb: "exact arithmetic incl. Persian digits, triggered by \u00abمحاسبه کن\u00bb" },
  { fn: "buildSummarizerPrompt", command: "/summarize", triggers: ["خلاصه کن"], group: "tools", title: "خلاصه‌سازی متن و مقالات", emoji: "📝", usage: "<متن یا مقاله>", blurb: "summarize long texts and articles" },
  { fn: "buildCodeReviewPrompt", command: "/review", triggers: ["بررسی کد", "ممیزی کد"], group: "tools", title: "ممیزی امنیتی و بررسی کد", emoji: "🔍", usage: "<کد>", blurb: "security-focused code review" },
  { fn: "optimizeUserPrompt", command: "/prompt", triggers: ["بهبود پرامپت"], group: "tools", title: "بهینه‌سازی پرامپت", emoji: "✨", usage: "<پرامپت خام>", blurb: "rewrite/optimize user prompts" },
  { fn: "explainRegexPattern", command: "/regex", triggers: ["ریجکس"], group: "tools", title: "کالبدشکافی عبارت منظم", emoji: "🧩", usage: "<عبارت منظم>", blurb: "explain regular expressions" },
  { fn: "generateCommitMessagePrompt", command: "/commit", triggers: ["کامیت بساز"], group: "tools", title: "پیشنهاد پیام کامیت گیت", emoji: "📌", usage: "<diff یا خلاصهٔ تغییرات>", blurb: "git commit message from a diff" },
  { fn: "buildSqlOptimizerPrompt", command: "/sql", triggers: ["بهبود کوئری"], group: "tools", title: "تحلیل و بهینه‌سازی کوئری SQL", emoji: "🗄️", usage: "<کوئری SQL>", blurb: "SQL query analysis and optimization" },
  { fn: "explainCronExpression", command: "/cron", triggers: ["کران", "زمان‌بندی"], group: "tools", title: "توضیح زمان‌بندی Cron", emoji: "🕒", usage: "<عبارت cron>", blurb: "explain cron schedules in plain words" },
  { fn: "processEncodingDecoding", command: "/base64", triggers: ["انکود", "دیکود"], group: "tools", title: "انکود و دیکود Base64", emoji: "🔐", usage: "<متن>", blurb: "Base64 codec, Unicode-safe" },
  { fn: "formatOrMinifyCode", command: "/minify", triggers: ["فشرده کن"], group: "tools", title: "فشرده‌سازی و پاکسازی کد", emoji: "🗜️", usage: "<کد>", blurb: "code formatter/minifier" },
  { fn: "generateMarkdownTable", command: "/table", triggers: ["جدول بساز"], group: "tools", title: "ساخت جدول مارک‌داون از داده", emoji: "📊", usage: "<دادهٔ جدولی>", blurb: "build Markdown tables from data" },
  { fn: "convertColorCode", command: "/color", triggers: ["کد رنگ"], group: "tools", title: "تبدیل کد رنگ و کنتراست", emoji: "🌈", usage: "<#RRGGBB>", blurb: "hex/rgb/hsl conversion + contrast check" },
  { fn: "decodeJwtToken", command: "/jwt", triggers: ["توکن"], group: "tools", title: "کالبدشکافی توکن JWT", emoji: "🔎", usage: "<token>", blurb: "JWT dissection (signature NOT verified)" },
  { fn: "analyzeIpAddress", command: "/ip", triggers: ["تحلیل آی پی"], group: "tools", title: "تحلیل شبکه، ساب‌نت و CIDR", emoji: "🛜", usage: "<IP یا CIDR>", blurb: "IP/subnet/CIDR calculator" },
  // Data utilities
  { fn: "processJsonFormatting", command: "/json", triggers: ["فرمت کن"], group: "tools", title: "فرمت و اعتبارسنجی JSON", emoji: "🧾", usage: "<JSON>", blurb: "JSON format/validate/minify" },
  { fn: "analyzeSentimentAndTone", command: "/sentiment", triggers: ["تحلیل لحن"], group: "tools", title: "تحلیل لحن و بار عاطفی متن", emoji: "🎭", usage: "<متن>", blurb: "sentiment and tone analysis" },
  { fn: "processTimestampConversion", command: "/time", triggers: ["تایم‌استمپ"], group: "tools", title: "تبدیل تایم‌استمپ یونیکس", emoji: "🕐", usage: "[تایم‌استمپ]", blurb: "Unix timestamp <-> ISO + Persian solar calendar" },
  { fn: "generateSecureUuid", command: "/uuid", triggers: ["شناسه بساز"], group: "tools", title: "ساخت UUIDv4 امن", emoji: "🆔", usage: "", blurb: "cryptographically-secure UUIDv4 generation" },
  { fn: "calculateStringHash", command: "/hash", triggers: ["هش"], group: "tools", title: "محاسبهٔ هش SHA-256", emoji: "#️⃣", usage: "<متن>", blurb: "SHA-256 hashing" },
  { fn: "generateStrongPassword", command: "/password", triggers: ["رمز بساز"], group: "tools", title: "تولید گذرواژهٔ امن", emoji: "🔑", usage: "[طول]", blurb: "CSPRNG strong passwords (rejection sampling)" },
  { fn: "parseAndAnalyzeUrl", command: "/url", triggers: ["تحلیل لینک"], group: "tools", title: "آنالیز لینک و پارامترهای URL", emoji: "🔗", usage: "<لینک>", blurb: "URL and query-string analyzer" },
  { fn: "analyzeTextStatistics", command: "/stats", triggers: ["آمار متن"], group: "tools", title: "آمار کلمات و زمان مطالعه", emoji: "📈", usage: "<متن>", blurb: "word/char counts + reading-time estimate" },
  { fn: "convertUnits", command: "/convert", triggers: ["تبدیل واحد"], group: "tools", title: "مبدل واحدهای فیزیکی و داده", emoji: "📐", usage: "<عدد واحد مبدا to واحد مقصد>", blurb: "length/mass/data/temperature converter" },
  { fn: "compareTextDiff", command: "/diff", triggers: ["مقایسه متن"], group: "tools", title: "مقایسهٔ سطر‌به‌سطر دو متن", emoji: "🆚", usage: "<متن الف --- متن ب>", blurb: "line-based text diff" },
  { fn: "generateQrCodeUrl", command: "/qr", triggers: ["بارکد", "کیو آر"], group: "tools", title: "ساخت QR Code", emoji: "📱", usage: "<متن یا لینک>", blurb: "QR code image URLs" },
  // Bot-level features (implemented in index.js, catalogued here for awareness)
  { fn: null, command: "/remember", triggers: ["به خاطر بسپار"], group: "tools", title: "حافظهٔ بلندمدت (/memory، /forget)", emoji: "🧠", usage: "<حقیقت>", blurb: "long-term memory: /remember stores a fact, /memory lists, /forget clears" },
  { fn: null, command: "/learn", triggers: ["یاد بگیر"], group: "tools", title: "یادگیری عمیق از متن/فایل/وب", emoji: "📚", usage: "<متن|فایل|url>", blurb: "self-learning: /learn ingests text; documents with «یاد بگیر» caption, /fetch pages, and learn-by-reply also teach the bot; /knowledge lists, /forgetknowledge clears" },
  { fn: null, command: "/fetch", triggers: ["/fetch"], group: "tools", title: "خواندن صفحهٔ عمومی وب", emoji: "🌍", usage: "<url>", blurb: "fetch a public web page behind an SSRF guard" },
  { fn: null, command: "/quote", triggers: ["سخن روز"], group: "tools", title: "سخن و اندیشهٔ روز", emoji: "💬", usage: "", blurb: "daily quote" },
  { fn: null, command: "/status", triggers: ["/status"], group: "tools", title: "داشبورد وضعیت مدل‌ها", emoji: "🟢", usage: "", blurb: "live provider dashboard incl. circuit-breaker state" },
  { fn: null, command: "/skills", triggers: ["مهارت‌ها"], group: "tools", title: "فهرست مهارت‌ها و ابزارها", emoji: "🎯", usage: "", blurb: "deterministic catalog listing of all skills and tools" },
  { fn: null, command: "/help", triggers: ["راهنما"], group: "tools", title: "راهنمای دستورات", emoji: "📖", usage: "", blurb: "this catalog rendered as the bot guide" },
];

let capabilitiesCache = null;
let capabilitiesCacheDate = "";

// Build the capability block appended to every system prompt. Generated
// from SKILL_PRESETS + TOOL_CATALOG, so a newly added skill/tool is
// announced to the model automatically — no prompt edits needed.
export function buildCapabilitiesPrompt() {
  const today = new Date().toISOString().slice(0, 10);
  if (capabilitiesCache && capabilitiesCacheDate === today) return capabilitiesCache;
  const skillLines = Object.values(SKILL_PRESETS)
    .map((sk) => `- ${sk.id}: ${sk.description}`)
    .join("\n");
  const toolLines = TOOL_CATALOG
    .map((t) => {
      const head = t.command || t.triggers[0];
      return `- ${head}${t.usage ? ` ${t.usage}` : ""} — ${t.blurb}`;
    })
    .join("\n");
  capabilitiesCache = `[Your capabilities as Sylvie in Telegram (always true \u2014 never contradict them):
- You HAVE live web search and a deterministic local toolbelt (listed below). Tools run for real inside this bot when the user invokes them (commands or natural phrases). Never say you have no internet access, cannot browse, or cannot search.
- Today is ${today} (UTC). For "latest/today" questions, treat the live web findings as the current state of the world and date your summary accordingly.
- When the user message contains a "\u06cc\u0627\u0641\u062a\u0647\u200c\u0647\u0627\u06cc \u0632\u0646\u062f\u0647 \u0648\u0628" (live web findings) block, base your answer on it and mention the named sources.
- If asked about breaking news and no live findings are attached this turn, briefly say live data is not attached this time and point to the best sources \u2014 but never claim you entirely lack internet/search tools; this bot has them.
- Skills (${Object.keys(SKILL_PRESETS).length} specialist modes; the active one is already reflected in your instructions above):
${skillLines}
- Tools (${TOOL_CATALOG.length} available in this bot, invoke-by-user-text; results are computed for real):
${toolLines}
- Always reply in exactly the user's language (Persian message -> Persian reply, English message -> English reply). Never switch languages mid-conversation.]`;
  capabilitiesCacheDate = today;
  return capabilitiesCache;
}
// Buttons for switchable skills (presets carrying a buttonLabel), in
// preset declaration order. A new preset with a buttonLabel appears in
// every menu automatically — no index.js edits needed.
export function getSkillButtons(currentSkillKey) {
  return Object.values(SKILL_PRESETS)
    .filter((sk) => sk.buttonLabel)
    .map((sk) => ({
      text: (currentSkillKey === sk.id ? "🔘 " : "") + sk.buttonLabel,
      callback_data: `skill_${sk.id}`,
    }));
}

function catalogCommandLabel(tool) {
  return tool.command || tool.triggers[0] || tool.title;
}

let helpCache = null;
let toolsMenuCache = null;

// Full /help text generated from TOOL_CATALOG (grouped media/tools).
export function buildHelpText() {
  if (helpCache) return helpCache;
  const line = (t) => `▫️ <code>${catalogCommandLabel(t)}${t.usage ? ` ${t.usage}` : ""}</code> : ${t.title}`;
  const media = TOOL_CATALOG.filter((t) => t.group === "media").map(line).join("\n");
  const tools = TOOL_CATALOG.filter((t) => t.group !== "media").map(line).join("\n");
  helpCache = `📖 <b>راهنمای جامع دستورات Sylvie AI Pro</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `🔹 <b>چندرسانه‌ای و ارتباطی:</b>\n${media}\n\n` +
    `🔹 <b>ابزارهای تخصصی و مهندسی:</b>\n${tools}\n\n` +
    `<i>💡 همچنین بدون دستورات بالا، می‌توانید مستقیماً سوال، متن، عکس یا ویس بفرستید.</i>`;
  return helpCache;
}

// Tools-menu text generated from the catalog (tools group).
export function buildToolsMenuText() {
  if (toolsMenuCache) return toolsMenuCache;
  const lines = TOOL_CATALOG
    .filter((t) => t.group === "tools")
    .map((t) => `▫️ <b>${t.title}:</b> <code>${catalogCommandLabel(t)}</code>`)
    .join("\n");
  toolsMenuCache = `🧰 <b>جعبه‌ابزار تخصصی و کاربردی Sylvie AI Pro</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `برای استفاده سریع، روی هر دستور زیر کلیک کنید یا دکمه‌های شیشه‌ای را بزنید:\n\n` +
    lines +
    `\n\n<i>💡 مهارت ثابت: <code>/skill &lt;نام&gt;</code> — خودکار: <code>/skill auto</code> — تک‌پیامی: <code>/code &lt;متن&gt;</code></i>`;
  return toolsMenuCache;
}
let manifestCache = null;

// MCP-style machine-readable manifest (the tools/list equivalent):
// stable name + title + description + inputSchema per catalog entry.
// Groundwork for native function calling, and a integrity surface the
// tests can verify (unique valid names, schema per tool).
export function buildToolManifest() {
  if (manifestCache) return manifestCache;
  manifestCache = TOOL_CATALOG.map((t) => ({
    name: t.fn || (t.command || "").replace(/^\//, ""),
    title: t.title,
    description: t.blurb,
    inputSchema: t.usage
      ? {
          type: "object",
          properties: {
            input: { type: "string", description: `Text argument, e.g. ${t.usage}` },
          },
          required: ["input"],
          additionalProperties: false,
        }
      : { type: "object", properties: {}, additionalProperties: false },
  }));
  return manifestCache;
}

let skillsTextCache = null;

// Deterministic /skills listing generated from the catalogs: every
// skill preset with its description, plus the live tool count.
export function buildSkillsText() {
  if (skillsTextCache) return skillsTextCache;
  const skillLines = Object.values(SKILL_PRESETS)
    .map((sk) => `▫️ <b>${sk.name}</b> (<code>/skill ${sk.id}</code>) — ${sk.description}`)
    .join("\n");
  skillsTextCache = `🎯 <b>مهارت‌ها و ابزارهای Sylvie</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `🔹 <b>مهارت‌های تخصصی (${Object.keys(SKILL_PRESETS).length}):</b>\n${skillLines}\n\n` +
    `🔹 <b>ابزارها:</b> ${TOOL_CATALOG.length} ابزار در کاتالوگ ثبت شده و فهرست کامل دستوراتشان در <code>/help</code> آمده است.\n` +
    `<i>💡 مهارت ثابت: <code>/skill &lt;نام&gt;</code> — خودکار: <code>/skill auto</code> — تک‌پیامی: <code>/code &lt;متن&gt;</code>. دکمه‌های منوی اصلی (/start) هم مهارت را عوض می‌کنند.</i>`;
  return skillsTextCache;
}
const botCommandsCaches = {};

// Runtime commands implemented directly by the webhook (worker/index.js)
// rather than by catalog tool functions. They still belong in the native
// Telegram menu: /start first, then every catalog command, then the
// conversation/memory lifecycle commands.
const RUNTIME_BOT_COMMANDS = [
  { command: "start", fa: "شروع گفتگو و نمایش منوی اصلی", en: "Start and open the main menu" },
  { command: "clear", fa: "پاک‌کردن حافظهٔ گفتگوی جاری", en: "Clear the current conversation" },
  { command: "memory", fa: "مشاهدهٔ حافظهٔ بلندمدت ذخیره‌شده", en: "View saved long-term memory" },
  { command: "forget", fa: "پاک‌کردن حافظهٔ بلندمدت", en: "Erase long-term memory" },
  { command: "skill", fa: "انتخاب یا نمایش مهارت فعال", en: "Show or set the active skill" },
];

// Telegram-native command menu payload (setMyCommands) generated from
// the catalog plus the runtime commands above. Command names are the
// same in every language; only descriptions localize: Persian uses the
// catalog title, English uses the catalog blurb. Telegram requires
// names of 1-32 chars from [a-z0-9_], descriptions of 1-256 chars, and
// at most 100 commands per scope+language list.
export function buildBotCommands(language = "fa") {
  const lang = language === "en" ? "en" : "fa";
  if (botCommandsCaches[lang]) return botCommandsCaches[lang];
  const catalogCommands = TOOL_CATALOG
    .filter((t) => t.command)
    .map((t) => ({
      command: t.command.replace(/^\//, ""),
      description: lang === "en" ? t.blurb : t.title,
    }));
  const runtimeCommands = RUNTIME_BOT_COMMANDS.map((c) => ({
    command: c.command,
    description: c[lang],
  }));
  const seen = new Set();
  botCommandsCaches[lang] = [...runtimeCommands.slice(0, 1), ...catalogCommands, ...runtimeCommands.slice(1)]
    .filter((c) => {
      if (seen.has(c.command)) return false;
      seen.add(c.command);
      return true;
    })
    .map((c) => ({ command: c.command, description: String(c.description || c.command).slice(0, 256) }));
  return botCommandsCaches[lang];
}





/**
 * Sandboxed math & unit calculator (ReAct Tool pattern)
 */
// Safe arithmetic evaluator — no eval / new Function (dynamic code
// generation is an unnecessary risk and is unavailable in some
// Workers configurations). Grammar:
//   expr    := term (('+' | '-') term)*
//   term    := factor (('*' | '/' | '%') factor)*
//   factor  := ('-' | '+') factor | power
//   power   := primary ('**' factor)?
//   primary := NUMBER | '(' expr ')'
// Commas are treated as thousand separators and skipped.
function evaluateArithmetic(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === " " || ch === "\t" || ch === ",") { i++; continue; }
    if ("+-*/%()".includes(ch)) {
      if (ch === "*" && source[i + 1] === "*") { tokens.push("**"); i += 2; }
      else { tokens.push(ch); i++; }
      continue;
    }
    const m = /^(?:\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)/.exec(source.slice(i));
    if (!m) throw new Error("invalid token");
    tokens.push(Number(m[0]));
    i += m[0].length;
  }
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  function parseExpr() {
    let v = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = next();
      const r = parseTerm();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  function parseTerm() {
    let v = parseFactor();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = next();
      const r = parseFactor();
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  }
  function parseFactor() {
    if (peek() === "-" || peek() === "+") {
      const op = next();
      const v = parseFactor();
      return op === "-" ? -v : v;
    }
    return parsePower();
  }
  function parsePower() {
    const base = parsePrimary();
    if (peek() === "**") {
      next();
      return Math.pow(base, parseFactor());
    }
    return base;
  }
  function parsePrimary() {
    const t = next();
    if (t === "(") {
      const v = parseExpr();
      if (next() !== ")") throw new Error("missing closing parenthesis");
      return v;
    }
    if (typeof t !== "number" || Number.isNaN(t)) throw new Error("expected number");
    return t;
  }
  const result = parseExpr();
  if (pos !== tokens.length) throw new Error("trailing tokens");
  return result;
}

export function trySolveCalculation(query) {
  const originalExpr = query.replace(/^(حساب کن|محاسبه کن|چقدر میشه|calculate|calc|math)\s*[:=]?\s*/i, "").trim();
  const clean = originalExpr
    .replace(/[×✕]/g, "*")
    .replace(/[÷]/g, "/")
    .replace(/[\^]/g, "**")
    .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .trim();
  if (clean.length > 500) return null; // bound recursion depth on adversarial nesting
  if (!/^[\d\s\+\-\*\/\%\^\(\)\.\,\e\E]+$/.test(clean)) {
    return null;
  }
  if (!/[\+\-\*\/\%\^]/.test(clean)) {
    return null;
  }
  try {
    const val = evaluateArithmetic(clean);
    if (typeof val === "number" && !isNaN(val) && isFinite(val)) {
      // Format expression for beautiful human-friendly display (using ×, ÷, +, - with clean spacing)
      const displayExpr = clean
        .replace(/\*\*/g, " ^ ")
        .replace(/\*/g, " × ")
        .replace(/\//g, " ÷ ")
        .replace(/\+/g, " + ")
        .replace(/\-/g, " - ")
        .replace(/\s+/g, " ")
        .trim();
      return {
        expression: displayExpr,
        result: val
      };
    }
  } catch {}
  return null;
}

/**
 * Live Web Search Tool with multi-provider fallbacks (DuckDuckGo + Wikipedia API)
 */
// In-isolate search-result cache (short TTL): repeated questions in a
// burst reuse the first fetch instead of re-hitting search providers.
const searchCache = new Map();
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX = 100;

// Parse DuckDuckGo Lite HTML results (result-link anchors + snippet
// cells) into a compact text block for the model. Redirect URLs
// (//duckduckgo.com/l/?uddg=...) are unwrapped to the real target.
// Returns null when nothing usable was parsed.
function parseDuckDuckGoLite(html) {
  const clean = (t) => t.replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/gi, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
  const cleanUrl = (u) => {
    const absolute = u.startsWith("//") ? `https:${u}` : u;
    try {
      return new URL(absolute).searchParams.get("uddg") || absolute;
    } catch {
      return absolute;
    }
  };
  const snippets = [...html.matchAll(/<td[^>]*class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g)].map((m) => clean(m[1]));
  const lines = [];
  let idx = 0;
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    if (lines.length >= 5) break;
    const attrs = match[1];
    if (!/class=['"][^'"]*result-link/.test(attrs)) continue;
    const hrefMatch = attrs.match(/href=['"]([^'"]+)['"]/);
    if (!hrefMatch) continue;
    const title = clean(match[2]);
    const snippet = snippets[idx] || "";
    idx += 1;
    if (title) lines.push(`• ${title}${snippet ? ` — ${snippet}` : ""} (${cleanUrl(hrefMatch[1])})`);
  }
  return lines.length ? lines.join("\n") : null;
}

// Shared web-search intent detection for chat messages and inline
// queries: explicit commands ("سرچ کن X"), bare commands (default
// headlines), and short news phrases ("چخبر", "آخرین اخبار").
// Matching runs on normalized text (ZWNJ stripped, Arabic ي/ك folded
// to Persian, trailing punctuation removed). Returns the cleaned
// search query, or null when there is no search intent.
export function detectSearchIntent(rawText) {
  const text = String(rawText || "")
    .replace(/[\u200c\u200d]/g, "")
    .replace(/\u064a/g, "\u06cc")
    .replace(/\u0643/g, "\u06a9")
    .replace(/[؟?!.,:؛،\s]+$/g, "");
  const match = text.match(/^\/?(?:search|سرچ کن|جستجو کن|سرچ|جستجو)(?:\s+(.*))?$/i);
  const news = /^(چخبر|چه خبر|آخرین خبرها|آخرین اخبار|اخبار امروز|خبرهای امروز|خبر تازه|تازهترین خبرها|خبرها چیه|latest news|top news today)$/i.test(text);
  if (!match && !news) return null;
  const topic = (match?.[1] || "").trim();
  if (topic) return topic;
  return /[\u0600-\u06FF]/.test(text) ? "آخرین اخبار ایران و جهان" : "top news today";
}

export async function searchWeb(query) {
  const cacheKey = String(query || "").trim().toLowerCase();
  const cachedHit = cacheKey ? searchCache.get(cacheKey) : null;
  if (cachedHit && cachedHit.expires > Date.now()) {
    // Refresh recency so frequently used queries survive eviction.
    searchCache.delete(cacheKey);
    searchCache.set(cacheKey, cachedHit);
    return cachedHit.text;
  }
  const rememberResult = (text) => {
    if (cacheKey && text) {
      searchCache.set(cacheKey, { text, expires: Date.now() + SEARCH_CACHE_TTL_MS });
      while (searchCache.size > SEARCH_CACHE_MAX) {
        searchCache.delete(searchCache.keys().next().value);
      }
    }
    return text;
  };

  // Per-attempt timeouts: a slow first provider must not poison the
  // fallback attempt with an already-aborted signal.
  const fetchWithTimeout = async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      return await fetch(url, {
        headers: { "User-Agent": "SylvieAI/2.0" },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  // 1. DuckDuckGo Instant Answers
  try {
    const encoded = encodeURIComponent(query);
    const ddgRes = await fetchWithTimeout(`https://api.duckduckgo.com/?q=${encoded}&format=json&no_html=1&skip_disambig=1`);
    if (ddgRes.ok) {
      const data = await ddgRes.json();
      const snippets = [];
      if (data.AbstractText) snippets.push(data.AbstractText);
      if (data.RelatedTopics && Array.isArray(data.RelatedTopics)) {
        for (const item of data.RelatedTopics.slice(0, 3)) {
          if (item.Text) snippets.push(item.Text);
        }
      }
      if (snippets.length > 0) return rememberResult(snippets.join("\n\n"));
    }
  } catch {}

  // 2. DuckDuckGo Lite (HTML) — much broader coverage than Instant
  // Answers, especially for news-style queries with no abstract.
  try {
    const liteRes = await fetchWithTimeout(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`);
    if (liteRes.ok) {
      const liteResults = parseDuckDuckGoLite(await liteRes.text());
      if (liteResults) return rememberResult(liteResults);
    }
  } catch {}

  // 3. Wikipedia Summary Fallback (Try Persian first, then English)
  try {
    const wikiLang = /[\u0600-\u06FF]/.test(query) ? "fa" : "en";
    const wikiRes = await fetchWithTimeout(`https://${wikiLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(query)}`);
    if (wikiRes.ok) {
      const wikiData = await wikiRes.json();
      if (wikiData.extract) return rememberResult(wikiData.extract);
    }
  } catch {}

  return null;
}

/**
 * Generative AI Image Synthesis URL Constructor
 */
export function buildImageGenerationUrl(prompt) {
  const cleanPrompt = prompt.replace(/^(نقاشی کن|عکس بساز|تصویر بساز|طراحی کن|generate image|draw|image of)\s*[:=]?\s*/i, "").trim();
  const encoded = encodeURIComponent(cleanPrompt);
  const seed = Math.floor(Math.random() * 1000000);
  return `https://image.pollinations.ai/prompt/${encoded}?width=1024&height=1024&seed=${seed}&nologo=true&enhance=true`;
}

/**
 * Generative Text-to-Speech (TTS) Audio Synthesis URL Constructor
 */
export function buildTtsAudioUrl(text, lang = "fa") {
  const cleanText = text.replace(/^(بخوان|تلفظ کن|صدا بساز|speak|say|tts)\s*[:=]?\s*/i, "").trim().slice(0, 300);
  const detectedLang = /[a-zA-Z]{3,}/.test(cleanText) && !/[\u0600-\u06FF]/.test(cleanText) ? "en" : lang;
  const encoded = encodeURIComponent(cleanText);
  return `https://translate.google.com/translate_tts?ie=UTF-8&tl=${detectedLang}&client=tw-ob&q=${encoded}`;
}

/**
 * Format conversation history into clean Markdown export
 */
export function exportChatHistoryAsMarkdown(chatId, history, memories) {
  let md = `# گزارش و تاریخچه گفتگو با هوش مصنوعی Sylvie Pro\n\n`;
  md += `تاریخ ثبت: ${new Date().toISOString()}\n`;
  md += `شناسه گفتگو: \`${chatId}\`\n\n---\n\n`;

  if (!history || history.length === 0) {
    md += `_تاریخچه‌ای ثبت نشده است._\n`;
  } else {
    for (const msg of history) {
      const roleTitle = msg.role === "user" ? "👤 کاربر" : "🤖 دستیار Sylvie AI";
      md += `### ${roleTitle}:\n\n${msg.content}\n\n---\n\n`;
    }
  }

  if (Array.isArray(memories) && memories.length > 0) {
    md += `## 🧠 حافظه بلندمدت ذخیره‌شده\n\n`;
    for (const entry of memories) {
      const when = entry && entry.ts ? new Date(entry.ts).toISOString() : "";
      const role = entry && entry.role === "assistant" ? "دستیار" : "کاربر";
      md += `- (${role}${when ? ` — ${when}` : ""}) ${entry?.text || ""}\n`;
    }
    md += `\n`;
  }
  return md;
}

/**
 * Intelligent Map-Reduce Text Summarizer & Key Points Extractor (LangChain inspired)
 */
export function buildSummarizerPrompt(text) {
  return `به عنوان یک تحلیل‌گر ارشد هوش مصنوعی، متن یا مقاله زیر را با دقت بالا تحلیل کن و یک خروجی تمیز، ساختاریافته و حرفه‌ای شامل موارد زیر ارائه بده:
1. 📌 **چکیده اجرایی (TL;DR):** در ۲ الی ۳ جمله پرمغز و دقیق.
2. 🎯 **نکات کلیدی و یافته‌های اصلی (Key Takeaways):** به صورت بالت‌پوینت‌های تفکیک‌شده و منظم.
3. 💡 **اقدامات یا نتیجه‌گیری نهایی (Action Items / Conclusion):** خلاصه نتیجه حاصل از متن.

متن ورودی جهت خلاصه‌سازی:
"""
${text.trim()}
"""`;
}

/**
 * Intelligent JSON Validator, Formatter & Schema Sanitizer (Developer Tool)
 */
export function processJsonFormatting(rawInput) {
  const clean = rawInput.replace(/^(فرمت کن|جیسون کن|json|format json|lint json)\s*[:=]?\s*/i, "").trim();
  try {
    const parsed = JSON.parse(clean);
    const pretty = JSON.stringify(parsed, null, 2);
    const keysCount = typeof parsed === "object" && parsed !== null ? Object.keys(parsed).length : 1;
    return {
      success: true,
      formatted: pretty,
      type: Array.isArray(parsed) ? "Array" : typeof parsed,
      elementsCount: keysCount
    };
  } catch (err) {
    return {
      success: false,
      error: err.message
    };
  }
}

/**
 * Intelligent Text Sentiment & Tone Analyzer (NLP Pipeline)
 */
export function analyzeSentimentAndTone(text) {
  const clean = text.replace(/^(تحلیل حس|تحلیل لحن|sentiment|analyze sentiment)\s*[:=]?\s*/i, "").trim();
  const positiveWords = ["عالی", "خوب", "فوق‌العاده", "ممنون", "تشکر", "عاشق", "بینظیر", "موفق", "شاد", "زیبا", "perfect", "good", "great", "excellent", "love", "happy"];
  const negativeWords = ["بد", "افتضاح", "خراب", "ناراحت", "ضعیف", "مشکل", "باگ", "متاسف", "خسته", "شکست", "bad", "terrible", "sad", "fail", "broken", "bug", "hate"];

  let score = 0;
  const lower = clean.toLowerCase();
  positiveWords.forEach(w => { if (lower.includes(w)) score++; });
  negativeWords.forEach(w => { if (lower.includes(w)) score--; });

  let sentimentLabel = "خنثی یا متعادل ⚖️";
  if (score > 0) sentimentLabel = "مثبت و رضایت‌بخش 🌟";
  else if (score < 0) sentimentLabel = "منفی یا چالش‌برانگیز ⚠️";

  return {
    textLength: clean.length,
    wordCount: clean.split(/\s+/).filter(Boolean).length,
    sentiment: sentimentLabel,
    score
  };
}

/**
 * Intelligent Code Refactoring & Security Linter Prompt Constructor (DevSecOps / Code Review)
 */
export function buildCodeReviewPrompt(codeSnippet, language = "auto") {
  return `به عنوان یک معمار ارشد سیستم و کارشناس امنیت نرم‌افزار (DevSecOps)، قطعه کد زیر را ممیزی کن و تحلیل کاملی در قالب‌های زیر ارائه بده:
1. 🛡 **بررسی آسیب‌پذیری‌ها و امنیت (Security & Vulnerabilities):** بررسی خطرات امنیتی (نظیر تزریق، race condition، نشت حافظه یا اطلاعات).
2. ⚡️ **بهینه‌سازی و پیچیدگی زمانی/فضایی (Performance & Big-O):** تحلیل کارایی و گلوگاه‌ها.
3. 💻 **کد بازنویسی‌شده و تمیز (Refactored Production Code):** پیاده‌سازی نسخه بهینه‌شده با استانداردهای تمیز (Clean Code).

زبان مورد بررسی: ${language}
کد ورودی:
\`\`\`
${codeSnippet.trim()}
\`\`\``;
}

/**
 * Intelligent Prompt Engineering & Optimizer (ReAct / Meta-Prompting)
 */
export function optimizeUserPrompt(rawPrompt) {
  const clean = rawPrompt.replace(/^(بهبود پرامپت|پرامپت بساز|optimize prompt|enhance prompt)\s*[:=]?\s*/i, "").trim();
  return `به عنوان یک مهندس ارشد و پیشرفته هوش مصنوعی (Principal Prompt Engineer)، ایده یا پرامپت اولیه زیر را بررسی و آن را به یک پرامپت حرفه‌ای، دقیق و ساختاریافته ارتقا بده.

ایده اولیه کاربر:
"""
${clean}
"""

خروجی شما باید شامل ساختار زیر باشد:
1. 🎯 **نقش و هویت تخصصی (Role & Persona):** زمینه و لحن دقیق مدل.
2. 📋 **دستورالعمل گام‌به‌گام و محدودیت‌ها (Step-by-Step Directives & Guardrails):** دستورالعمل‌های شفاف برای خروجی ایده‌آل.
3. 📦 **قالب خروجی استاندارد (Expected Output Format):** تعیین خروجی ساختاریافته (Markdown / JSON / Bullet Points).
4. 🚀 **پرامپت نهایی بهینه‌شده (Ready-to-Use Prompt):** در یک بلوک کد آماده کپی و استفاده.`;
}

/**
 * Intelligent Regex Explainer & Test Sandbox Builder (Dev Tool)
 */
export function explainRegexPattern(regexString) {
  const clean = regexString.replace(/^(ریجکس|regex|explain regex)\s*[:=]?\s*/i, "").trim();
  return `به عنوان یک مهندس ارشد کامپایلر و تطبیق الگو (Regular Expressions Expert)، عبارت باقاعده (Regex) زیر را کالبدشکافی کن و موارد زیر را بنویس:
1. 🔍 **تحلیل جزءبه‌جزء ساختار الگو (Token Breakdown):** مفهوم هر کاراکتر، گروه‌ها (Capturing Groups)، لنگرها (Anchors) و تکرارکننده‌ها (Quantifiers).
2. 🧪 **نمونه‌های منطبق و ردشده (Test Match & Non-Match Cases):** ۳ مثال که الگو آن‌ها را می‌پذیرد و ۳ مثال که رد می‌شوند.
3. ⚡️ **بررسی کارایی و جلوگیری از فاجعه بازگشتی (Catastrophic Backtracking / ReDoS).**
4. 💡 **پیشنهاد بهینه‌سازی یا نسخه خواناتر در صورت وجود.**

الگوی ریجکس ورودی:
\`\`\`regex
${clean}
\`\`\``;
}

/**
 * Intelligent Git & Conventional Commit Message Generator (DevOps Tool)
 */
export function generateCommitMessagePrompt(diffOrSummary) {
  const clean = diffOrSummary.replace(/^(کامیت بساز|commit|generate commit)\s*[:=]?\s*/i, "").trim();
  return `به عنوان یک مهندس ارشد DevOps و راهبر فنی گیت، بر اساس تغییرات کد (Diff) یا توضیحات زیر، ۳ پیشنهاد پیام کامیت استاندارد و حرفه‌ای مطابق قرارداد Conventional Commits بنویس:

تغییرات کد یا خلاصه کار:
"""
${clean}
"""

خروجی باید به صورت زیر باشد:
1. 📌 **پیشنهاد اول (کامل و تفصیلی با Body):**
\`\`\`
type(scope): concise imperative title

- detailed bullet point of change 1
- detailed bullet point of change 2
\`\`\`
2. ⚡️ **پیشنهاد دوم (تک‌خطی فشرده):**
\`\`\`
type(scope): concise imperative title
\`\`\`
3. 🎯 **پیشنهاد سوم (با برچسب جایگزین مناسب):**
\`\`\`
type(scope): alternative concise title
\`\`\``;
}

/**
 * Intelligent SQL Query Optimizer & Explain Plan Builder (DBA / Data Engineering Tool)
 */
export function buildSqlOptimizerPrompt(rawSql) {
  const clean = rawSql.replace(/^(اس‌کیوال|sql|optimize sql|بهبود کوئری)\s*[:=]?\s*/i, "").trim();
  return `به عنوان یک مهندس ارشد پایگاه داده و معمار داده (Senior Database Architect & DBA)، کوئری SQL زیر را تحلیل، بهینه‌سازی و کالبدشکافی کن:
1. ⚡️ **تحلیل ایندکس‌ها و هزینه اجرای کوئری (Execution Plan & Indexing):** شناسایی اسکن‌های کامل جدول (Full Table Scan)، گلوگاه‌های JOIN و شروط WHERE غیرایندکس‌پذیر.
2. 🛡 **پیشنهاد ایندکس‌گذاری ترکیبی مناسب (Covering / Composite Indexes).**
3. 💻 **کوئری بهینه‌سازی‌شده و استاندارد (Optimized SQL Query):** نسخه تمیز، خوانا و با کمترین I/O ممکن.

کوئری ورودی:
\`\`\`sql
${clean}
\`\`\``;
}

/**
 * Intelligent Cron Expression Parser & Human Schedule Translator (DevOps Tool)
 */
export function explainCronExpression(cronString) {
  const clean = cronString.replace(/^(کران|کرون|cron|explain cron)\s*[:=]?\s*/i, "").trim();
  const parts = clean.split(/\s+/).filter(Boolean);

  let humanFriendly = "الگوی زمان‌بندی سفارشی";
  if (clean === "* * * * *" || clean === "*/1 * * * *") {
    humanFriendly = "هر یک دقیقه یک‌بار (Every minute)";
  } else if (clean === "0 * * * *") {
    humanFriendly = "در آغاز هر ساعت (Every hour, at minute 0)";
  } else if (clean === "0 0 * * *") {
    humanFriendly = "هر روز در نیمه‌شب ساعت ۰۰:۰۰ (Every day at midnight)";
  } else if (clean === "0 12 * * *") {
    humanFriendly = "هر روز در ظهر ساعت ۱۲:۰۰ (Every day at noon)";
  } else if (clean === "0 0 * * 0" || clean === "0 0 * * 7") {
    humanFriendly = "هر یکشنبه در نیمه‌شب (Every Sunday at midnight)";
  } else if (clean === "0 0 1 * *") {
    humanFriendly = "روز اول هر ماه در نیمه‌شب (First day of every month at midnight)";
  } else if (parts.length >= 5) {
    humanFriendly = `فرمت ۵ مقداری: دقیقه [${parts[0]}]، ساعت [${parts[1]}]، روز ماه [${parts[2]}]، ماه [${parts[3]}]، روز هفته [${parts[4]}]`;
  }

  return {
    expression: clean,
    partsCount: parts.length,
    isValidLength: parts.length >= 5 && parts.length <= 6,
    description: humanFriendly
  };
}

/**
 * Intelligent Base64 / Hex String Encoder & Decoder (Security & Crypto Tool)
 */
export function processEncodingDecoding(input) {
  const clean = input.replace(/^(انکود|دیکود|encode|decode|base64|hex)\s*[:=]?\s*/i, "").trim();
  try {
    // Check if input looks like base64 to decode
    if (/^[A-Za-z0-9+/=]{4,}$/.test(clean) && clean.length % 4 === 0) {
      const binary = atob(clean);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      // fatal: invalid UTF-8 throws (caught below) instead of silently
      // producing replacement characters — same contract as before.
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return {
        action: "decode",
        original: clean,
        result: decoded,
        format: "Base64 to UTF-8"
      };
    } else {
      // Encode to Base64 with full Unicode support (TextEncoder
      // instead of the deprecated escape/unescape pair).
      const bytes = new TextEncoder().encode(clean);
      let binary = "";
      const CHUNK = 0x8000;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
      }
      return {
        action: "encode",
        original: clean,
        result: btoa(binary),
        format: "UTF-8 to Base64"
      };
    }
  } catch (err) {
    return {
      action: "error",
      original: clean,
      result: err.message,
      format: "Unknown"
    };
  }
}

/**
 * Intelligent Unix Timestamp Converter & Human Date Explainer (Dev & SysAdmin Tool)
 */
export function processTimestampConversion(input) {
  const clean = input.replace(/^(تایم‌استمپ|زمان|timestamp|unix time|time)\s*[:=]?\s*/i, "").trim();
  let dateObj;

  if (/^\d{9,13}$/.test(clean)) {
    const ts = parseInt(clean, 10);
    const ms = clean.length <= 10 ? ts * 1000 : ts;
    dateObj = new Date(ms);
  } else if (!clean || clean === "now" || clean === "اکنون") {
    dateObj = new Date();
  } else {
    dateObj = new Date(clean);
  }

  if (isNaN(dateObj.getTime())) {
    return {
      success: false,
      error: "فرمت تاریخ یا تایم‌استمپ نامعتبر است."
    };
  }

  return {
    success: true,
    unixSeconds: Math.floor(dateObj.getTime() / 1000),
    unixMillis: dateObj.getTime(),
    isoUtc: dateObj.toISOString(),
    utcString: dateObj.toUTCString(),
    localFaString: new Intl.DateTimeFormat("fa-IR", { dateStyle: "full", timeStyle: "medium", timeZone: "Asia/Tehran" }).format(dateObj)
  };
}

/**
 * Deterministic UUIDv4 Generator Tool (Dev & Security Tool)
 */
export function generateSecureUuid() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // Version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // Variant 10xx

  const hex = Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Intelligent Code Snippet Minifier & Formatter (Dev Tool)
 */
export function formatOrMinifyCode(codeSnippet, mode = "format") {
  const clean = codeSnippet.trim();
  if (mode === "minify") {
    // Basic safe whitespace minification
    const minified = clean
      .replace(/\/\*[\s\S]*?\*\/|([^\\:]|^)\/\/.*$/gm, "$1") // strip comments
      .replace(/\s+/g, " ")
      .replace(/\s*([{}();,:])\s*/g, "$1")
      .trim();
    return {
      originalLength: clean.length,
      resultLength: minified.length,
      savingsPercent: Math.max(0, Math.round((1 - minified.length / clean.length) * 100)),
      result: minified
    };
  }
  return {
    originalLength: clean.length,
    resultLength: clean.length,
    savingsPercent: 0,
    result: clean
  };
}

/**
 * Intelligent Markdown Table Generator Tool (Data & Docs Tool)
 */
export function generateMarkdownTable(headers, rows) {
  if (!Array.isArray(headers) || headers.length === 0) return "";
  const cleanHeaders = headers.map(h => String(h).replace(/\|/g, "\\|").trim());
  let md = `| ${cleanHeaders.join(" | ")} |\n`;
  md += `| ${cleanHeaders.map(() => "---").join(" | ")} |\n`;
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (Array.isArray(row)) {
        const cleanRow = row.map(cell => String(cell).replace(/\|/g, "\\|").trim());
        md += `| ${cleanRow.join(" | ")} |\n`;
      }
    }
  }
  return md;
}

/**
 * Hash and Message Digest Calculator Tool (Crypto & Security Tool)
 */
export async function calculateStringHash(text, algorithm = "SHA-256") {
  const clean = text.replace(/^(هش|هش بساز|hash|sha256|md5)\s*[:=]?\s*/i, "").trim();
  const encoder = new TextEncoder();
  const data = encoder.encode(clean);
  const hashBuffer = await crypto.subtle.digest(algorithm, data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashHex = hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
  return {
    algorithm,
    original: clean,
    hash: hashHex
  };
}

/**
 * Intelligent Secure Password & Token Generator Tool (Security Tool)
 */
export function generateStrongPassword(length = 16) {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()_+~|}{[]:;?><,.-=";
  const numLen = typeof length === "number" && !isNaN(length) ? length : 16;
  const targetLen = Math.min(64, Math.max(8, numLen));
  // Rejection sampling: 256 is not a multiple of chars.length, so a
  // plain `x % chars.length` would bias the first characters.
  const limit = Math.floor(256 / chars.length) * chars.length;
  const out = [];
  while (out.length < targetLen) {
    const buf = new Uint8Array(targetLen * 2);
    crypto.getRandomValues(buf);
    for (const x of buf) {
      if (x < limit) {
        out.push(chars[x % chars.length]);
        if (out.length === targetLen) break;
      }
    }
  }
  return out.join("");
}

/**
 * URL Parser & Query Parameter Analyzer (Web Dev Tool)
 */
export function parseAndAnalyzeUrl(urlString) {
  const clean = urlString.replace(/^(url|تحلیل لینک|آنالیز یو‌آر‌ال|parse url)\s*[:=]?\s*/i, "").trim();
  try {
    const parsed = new URL(clean);
    const params = {};
    parsed.searchParams.forEach((val, key) => {
      params[key] = val;
    });

    return {
      success: true,
      protocol: parsed.protocol,
      host: parsed.host,
      hostname: parsed.hostname,
      port: parsed.port || "(پیش‌فرض)",
      pathname: parsed.pathname,
      search: parsed.search || "(ندارد)",
      queryParams: params,
      hash: parsed.hash || "(ندارد)"
    };
  } catch (err) {
    return {
      success: false,
      error: "آدرس URL معتبر نیست (لطفاً http:// یا https:// را وارد کنید)."
    };
  }
}

/**
 * Text Statistics & Reading Time Estimator (NLP & Writer Tool)
 */
export function analyzeTextStatistics(text) {
  if (typeof text !== "string") {
    return { wordCount: 0, charCountWithSpaces: 0, charCountWithoutSpaces: 0, paragraphCount: 0, estimatedReadingMinutes: 0 };
  }
  const clean = text.replace(/^(آمار متن|تحلیل کلمات|text stats|word count)\s*[:=]?\s*/i, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const charCountWithSpaces = clean.length;
  const charCountWithoutSpaces = clean.replace(/\s+/g, "").length;
  const paragraphCount = clean.split(/\n+/).filter(p => p.trim().length > 0).length;
  const estimatedReadingMinutes = Math.max(1, Math.round(wordCount / 200));

  return {
    wordCount,
    charCountWithSpaces,
    charCountWithoutSpaces,
    paragraphCount,
    estimatedReadingMinutes
  };
}

/**
 * Unit Converter (Length, Weight, Temperature, Data Size)
 */
export function convertUnits(query) {
  if (!query || typeof query !== "string") {
    return { success: false, error: "عبارت تبدیل واحد معتبر نیست." };
  }
  const clean = query.replace(/^(\/convert|\/unit|تبدیل واحد)\s*/i, "").trim();
  // Regex pattern: <value> <from_unit> to/به <to_unit>
  const match = clean.match(/^([\d\.\-]+)\s*([a-zA-Zآ-ی°]+)\s*(?:to|به|\->|=)\s*([a-zA-Zآ-ی°]+)$/i);
  if (!match) {
    return {
      success: false,
      error: "فرمت ورودی نامعتبر است. نمونه صحیح: <code>/convert 100 km to mi</code> یا <code>10 c to f</code> یا <code>5 gb to mb</code>"
    };
  }

  const val = parseFloat(match[1]);
  if (isNaN(val)) {
    return { success: false, error: "مقدار عددی وارد شده معتبر نیست." };
  }

  const from = match[2].toLowerCase().trim();
  const to = match[3].toLowerCase().trim();

  // Length conversions (base: meter)
  const lengthRatios = {
    m: 1, متر: 1, meter: 1, meters: 1,
    km: 1000, کیلومتر: 1000, kilometer: 1000,
    cm: 0.01, سانتیمتر: 0.01, centimeter: 0.01,
    mm: 0.001, میلیمتر: 0.001, millimeter: 0.001,
    mi: 1609.344, مایل: 1609.344, mile: 1609.344, miles: 1609.344,
    ft: 0.3048, فوت: 0.3048, foot: 0.3048, feet: 0.3048,
    in: 0.0254, اینچ: 0.0254, inch: 0.0254, inches: 0.0254,
    yd: 0.9144, یارد: 0.9144, yard: 0.9144
  };

  // Mass conversions (base: gram)
  const massRatios = {
    g: 1, گرم: 1, gram: 1, grams: 1,
    kg: 1000, کیلوگرم: 1000, kilogram: 1000,
    mg: 0.001, میلی‌گرم: 0.001, میلیگرم: 0.001, milligram: 0.001,
    lb: 453.59237, پوند: 453.59237, pound: 453.59237, lbs: 453.59237,
    oz: 28.349523, اونس: 28.349523, ounce: 28.349523,
    ton: 1000000, تن: 1000000
  };

  // Digital storage (base: byte)
  const dataRatios = {
    b: 1, بایت: 1, byte: 1, bytes: 1,
    kb: 1024, کیلوبایت: 1024,
    mb: 1024 * 1024, مگابایت: 1024 * 1024,
    gb: 1024 * 1024 * 1024, گیگابایت: 1024 * 1024 * 1024,
    tb: 1024 * 1024 * 1024 * 1024, ترابایت: 1024 * 1024 * 1024 * 1024
  };

  // Temperature
  const isTemp = (u) => ["c", "celsius", "سلسیوس", "سانتیگراد", "f", "fahrenheit", "فارنهایت", "k", "kelvin", "کلوین"].includes(u);
  if (isTemp(from) && isTemp(to)) {
    let kelvin = val;
    if (["c", "celsius", "سلسیوس", "سانتیگراد"].includes(from)) kelvin = val + 273.15;
    else if (["f", "fahrenheit", "فارنهایت"].includes(from)) kelvin = (val - 32) * 5 / 9 + 273.15;

    let res = kelvin;
    if (["c", "celsius", "سلسیوس", "سانتیگراد"].includes(to)) res = kelvin - 273.15;
    else if (["f", "fahrenheit", "فارنهایت"].includes(to)) res = (kelvin - 273.15) * 9 / 5 + 32;

    return {
      success: true,
      originalValue: val,
      fromUnit: from,
      convertedValue: Number(res.toFixed(4)),
      toUnit: to,
      category: "دما"
    };
  }

  // Length match
  if (lengthRatios[from] && lengthRatios[to]) {
    const inMeters = val * lengthRatios[from];
    const converted = inMeters / lengthRatios[to];
    return {
      success: true,
      originalValue: val,
      fromUnit: from,
      convertedValue: Number(converted.toFixed(6)),
      toUnit: to,
      category: "طول و مسافت"
    };
  }

  // Mass match
  if (massRatios[from] && massRatios[to]) {
    const inGrams = val * massRatios[from];
    const converted = inGrams / massRatios[to];
    return {
      success: true,
      originalValue: val,
      fromUnit: from,
      convertedValue: Number(converted.toFixed(6)),
      toUnit: to,
      category: "جرم و وزن"
    };
  }

  // Data size match
  if (dataRatios[from] && dataRatios[to]) {
    const inBytes = val * dataRatios[from];
    const converted = inBytes / dataRatios[to];
    return {
      success: true,
      originalValue: val,
      fromUnit: from,
      convertedValue: Number(converted.toFixed(6)),
      toUnit: to,
      category: "داده دیجیتال"
    };
  }

  return {
    success: false,
    error: `واحدهای مشخص شده قابل تطبیق یا تبدیل به یکدیگر نیستند (${from} به ${to}).`
  };
}

/**
 * Text Difference and Comparator (Diff Tool)
 */
export function compareTextDiff(textA, textB) {
  if (typeof textA !== "string" || typeof textB !== "string") {
    return { success: false, error: "متن‌های ورودی جهت مقایسه معتبر نیستند." };
  }
  const MAX_CHARS = 200000;
  const linesA = textA.slice(0, MAX_CHARS).split(/\r?\n/);
  const linesB = textB.slice(0, MAX_CHARS).split(/\r?\n/);
  const setA = new Set(linesA);
  const setB = new Set(linesB);

  const diff = [];
  const maxLines = Math.max(linesA.length, linesB.length);

  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;

  for (let i = 0; i < maxLines; i++) {
    const lineA = linesA[i];
    const lineB = linesB[i];

    if (lineA === lineB) {
      diff.push(`  ${lineA || ""}`);
      unchangedCount++;
    } else {
      if (lineA !== undefined && (lineB === undefined || !setB.has(lineA))) {
        diff.push(`- ${lineA}`);
        removedCount++;
      }
      if (lineB !== undefined && (lineA === undefined || !setA.has(lineB))) {
        diff.push(`+ ${lineB}`);
        addedCount++;
      }
    }
  }

  return {
    success: true,
    addedCount,
    removedCount,
    unchangedCount,
    diffText: diff.join("\n")
  };
}

/**
 * IP Address & CIDR Calculator / Analyzer
 */
export function analyzeIpAddress(ipInput) {
  if (!ipInput || typeof ipInput !== "string") {
    return { success: false, error: "آدرس IP یا ماسک شبکه نامعتبر است." };
  }
  const clean = ipInput.replace(/^(\/ip|تحلیل آی پی|بررسی آی پی)\s*/i, "").trim();
  const parts = clean.split("/");
  const ip = parts[0].trim();
  const prefix = parts.length > 1 ? parseInt(parts[1].trim(), 10) : 32;

  // Validate IPv4 format
  const octets = ip.split(".");
  if (octets.length !== 4 || octets.some(o => !/^\d+$/.test(o) || parseInt(o, 10) < 0 || parseInt(o, 10) > 255)) {
    return { success: false, error: "فرمت آدرس IPv4 نامعتبر است. نمونه: <code>192.168.1.1</code> یا <code>10.0.0.0/24</code>" };
  }
  if (isNaN(prefix) || prefix < 0 || prefix > 32) {
    return { success: false, error: "پیشوند CIDR باید عددی بین 0 تا 32 باشد." };
  }

  const nums = octets.map(o => parseInt(o, 10));
  const ipInt = ((nums[0] << 24) >>> 0) + ((nums[1] << 16) >>> 0) + ((nums[2] << 8) >>> 0) + (nums[3] >>> 0);

  // Subnet mask
  const maskInt = prefix === 0 ? 0 : (((0xFFFFFFFF << (32 - prefix))) >>> 0);
  const maskOctets = [
    (maskInt >>> 24) & 255,
    (maskInt >>> 16) & 255,
    (maskInt >>> 8) & 255,
    maskInt & 255
  ];

  // Network & Broadcast
  const netInt = (ipInt & maskInt) >>> 0;
  const netOctets = [
    (netInt >>> 24) & 255,
    (netInt >>> 16) & 255,
    (netInt >>> 8) & 255,
    netInt & 255
  ];

  const wildcardInt = (~maskInt) >>> 0;
  const bcastInt = (netInt | wildcardInt) >>> 0;
  const bcastOctets = [
    (bcastInt >>> 24) & 255,
    (bcastInt >>> 16) & 255,
    (bcastInt >>> 8) & 255,
    bcastInt & 255
  ];

  // Total and usable hosts
  const totalHosts = Math.pow(2, 32 - prefix);
  const usableHosts = prefix >= 31 ? (prefix === 31 ? 2 : 1) : totalHosts - 2;

  // Determine Private / Public / Loopback
  let ipType = "عمومی (Public)";
  if (nums[0] === 10 || (nums[0] === 172 && nums[1] >= 16 && nums[1] <= 31) || (nums[0] === 192 && nums[1] === 168)) {
    ipType = "خصوصی (Private / LAN)";
  } else if (nums[0] === 127) {
    ipType = "لوپ‌بک محلی (Loopback)";
  } else if (nums[0] === 169 && nums[1] === 254) {
    ipType = "لینک محلی (Link-Local / APIPA)";
  } else if (nums[0] >= 224 && nums[0] <= 239) {
    ipType = "مالتی‌کست (Multicast)";
  }

  // Binary representation
  const binaryIp = nums.map(o => o.toString(2).padStart(8, "0")).join(".");

  return {
    success: true,
    ip,
    cidr: `/${prefix}`,
    subnetMask: maskOctets.join("."),
    networkAddress: netOctets.join("."),
    broadcastAddress: bcastOctets.join("."),
    totalHosts: totalHosts.toLocaleString(),
    usableHosts: usableHosts.toLocaleString(),
    ipType,
    binaryIp
  };
}

/**
 * QR Code Generator URL Builder
 */
export function generateQrCodeUrl(data, size = 300) {
  if (!data || typeof data !== "string") {
    return { success: false, error: "متن یا آدرس ورودی برای تولید بارکد QR معتبر نیست." };
  }
  const clean = data.replace(/^(\/qr|\/qrcode|تولید کیو آر|بارکد)\s*/i, "").trim();
  if (!clean) {
    return { success: false, error: "لطفاً متن یا لینکی که قصد دارید به QR تبدیل شود را مشخص کنید." };
  }
  const validSize = (typeof size === "number" && size >= 100 && size <= 1000) ? size : 300;
  const encoded = encodeURIComponent(clean);
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=${validSize}x${validSize}&data=${encoded}&margin=10`;

  return {
    success: true,
    data: clean,
    size: validSize,
    qrUrl
  };
}

/**
 * Color Code Converter & Palette Inspector (HEX, RGB, HSL)
 */
export function convertColorCode(input) {
  if (!input || typeof input !== "string") {
    return { success: false, error: "کد رنگ ورودی معتبر نیست." };
  }
  const clean = input.replace(/^(\/color|\/hex|\/rgb|تحلیل رنگ|کد رنگ)\s*/i, "").trim();

  let r = 0, g = 0, b = 0;

  // Check HEX format (#fff or #ffffff or fff or ffffff)
  const hexMatch = clean.match(/^#?([a-f\d]{3}|[a-f\d]{6})$/i);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex.split("").map(c => c + c).join("");
    }
    r = parseInt(hex.substring(0, 2), 16);
    g = parseInt(hex.substring(2, 4), 16);
    b = parseInt(hex.substring(4, 6), 16);
  } else {
    // Check RGB format rgb(r, g, b) or r, g, b
    const rgbMatch = clean.match(/^(?:rgb\s*\(\s*)?(\d{1,3})\s*[\s,]\s*(\d{1,3})\s*[\s,]\s*(\d{1,3})\s*\)?$/i);
    if (rgbMatch) {
      r = parseInt(rgbMatch[1], 10);
      g = parseInt(rgbMatch[2], 10);
      b = parseInt(rgbMatch[3], 10);
      if ([r, g, b].some(v => v < 0 || v > 255)) {
        return { success: false, error: "مقادیر کانال‌های RGB باید بین 0 تا 255 باشند." };
      }
    } else {
      return {
        success: false,
        error: "فرمت رنگ نامعتبر است. نمونه‌های معتبر: <code>#3498db</code>، <code>#ff5722</code> یا <code>rgb(52, 152, 219)</code>"
      };
    }
  }

  // Convert to HEX string
  const toHex = (n) => n.toString(16).padStart(2, "0");
  const hexStr = `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
  const rgbStr = `rgb(${r}, ${g}, ${b})`;

  // Convert to HSL
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  let h = 0, s = 0, l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rf: h = (gf - bf) / d + (gf < bf ? 6 : 0); break;
      case gf: h = (bf - rf) / d + 2; break;
      case bf: h = (rf - gf) / d + 4; break;
    }
    h /= 6;
  }

  const hDeg = Math.round(h * 360);
  const sPct = Math.round(s * 100);
  const lPct = Math.round(l * 100);
  const hslStr = `hsl(${hDeg}, ${sPct}%, ${lPct}%)`;

  // Calculate Relative Luminance & Contrast text color
  const luminance = 0.2126 * rf + 0.7152 * gf + 0.0722 * bf;
  const recommendedTextColor = luminance > 0.5 ? "مشکی (#000000)" : "سفید (#FFFFFF)";

  return {
    success: true,
    hex: hexStr,
    rgb: rgbStr,
    hsl: hslStr,
    luminance: Number(luminance.toFixed(3)),
    recommendedTextColor
  };
}

/**
 * JWT Token Decoder and Inspector
 * Safely decodes JWT header & payload without external dependencies
 */
export function decodeJwtToken(tokenStr) {
  if (!tokenStr || typeof tokenStr !== "string") {
    return { success: false, error: "توکن JWT معتبر ارائه نشده است." };
  }
  const cleanToken = tokenStr.trim().replace(/^Bearer\s+/i, "");
  const parts = cleanToken.split(".");
  if (parts.length !== 3) {
    return { success: false, error: "فرمت JWT نامعتبر است (باید دارای سه بخش Header.Payload.Signature باشد)." };
  }

  try {
    const base64UrlDecode = (str) => {
      let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
      while (base64.length % 4) {
        base64 += "=";
      }
      const binStr = atob(base64);
      const bytes = Uint8Array.from(binStr, c => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    };

    const header = JSON.parse(base64UrlDecode(parts[0]));
    const payload = JSON.parse(base64UrlDecode(parts[1]));

    let isExpired = false;
    let expDate = null;
    if (payload.exp && typeof payload.exp === "number") {
      expDate = new Date(payload.exp * 1000).toISOString();
      isExpired = Date.now() >= payload.exp * 1000;
    }

    return {
      success: true,
      header,
      payload,
      algorithm: header.alg || "نامشخص",
      type: header.typ || "JWT",
      isExpired,
      expDate,
      issuedAt: payload.iat ? new Date(payload.iat * 1000).toISOString() : null
    };
  } catch (err) {
    return { success: false, error: `خطا در بازگشایی توکن: ${err.message}` };
  }
}
