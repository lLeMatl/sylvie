/**
 * Sylvie Pro Skills, Memory, Agentic Tools, Media Synthesis, TTS & Document Export Engine
 * Inspired by LangChain, AutoGPT, ReAct, Open-WebSearch, Pollinations OSS, Edge-TTS, and Markdown-Exporters.
 */
import { SKILL_REGISTRY } from "./skill-registry.js";
import { detectVoiceReplyIntent, extractLeakedTtsCommandEnhanced } from "./sylvie/voice.js";
import { isBotSelfIdQuery, BOT_SELF_QUERY_SENTINEL } from "./sylvie/identity.js";

export const SKILL_PRESETS = {
  // General QA & Quick Knowledge Query
  qa: {
    id: "qa",
    name: "موتور استدلال سریع و پرسش و پاسخ",
    buttonLabel: "💬 پاسخ فوری",
    description: "پاسخ‌های فشرده، صریح و بدون مقدمه‌چینی برای پرسش‌های فوری و آموزشی",
    aliases: ["qa", "quick", "fast", "سریع", "پاسخ سریع"],
    keywords: ["سریع جواب بده", "مختصر جواب بده", "بدون مقدمه", "در یک جمله", "quick answer", "be brief", "short answer", "کوتاه جواب بده", "مختصر بگو", "مختصر جواب بده", "فوری جواب بده"],
    examples: ["چرا آسمان آبی است؟ در یک جمله بگو"],
    tools: ["trySolveCalculation", "searchWeb", "processTimestampConversion", "convertUnits", "generateQrCodeUrl", "buildScreenshotUrls", "/doctor", "/status", "/quote", "/dice", "/poll"],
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
    keywords: ["debug", "bug", "function", "javascript", "typescript", "python", "rust", "golang", "stack trace", "exception", "refactor", "regex", "cron", "commit", "sql query", "دیباگ", "خطای کد", "ریفکتور", "رگکس", "کرون", "کوئری", "کامیت", "پایتون", "جاوااسکریپت", "خطا میده", "ارور میده", "تابع بنویس", "اسکریپت بنویس", "کد بنویس", "برنامه بنویس", "پیاده‌سازی کن", "syntax error", "runtime error", "دیباگ کن", "باگ داره", "درست اجرا نمیشه", "کرش میکنه"],
    examples: ["این خطای JavaScript را دیباگ کن: ..."],
    tools: ["buildCodeReviewPrompt", "buildSqlOptimizerPrompt", "explainRegexPattern", "generateCommitMessagePrompt", "processJsonFormatting", "formatOrMinifyCode", "compareTextDiff", "explainCronExpression", "processEncodingDecoding", "convertColorCode", "/fetch", "extractStrings", "hexDump", "analyzeEntropy", "identifyMagicBytes"],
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
    keywords: ["داستان", "داستان بنویس", "شعر بنویس", "سناریو بنویس", "متن تبلیغاتی", "کپی‌رایتینگ", "بازنویسی کن", "write a story", "write a poem", "copywriting", "draft a", "کپشن بنویس", "نامه بنویس", "مقاله بنویس", "تبلیغ بنویس"],
    examples: ["برای یک کافه، متن تبلیغاتی بنویس"],
    tools: ["buildSummarizerPrompt", "optimizeUserPrompt", "analyzeSentimentAndTone", "generateMarkdownTable", "/quote"],
    systemPrompt: `You are Sylvie acting as an award-winning creative writer, copywriter, and editor.
Your writing is engaging, eloquent, rich in tone, and tailored to captivate the audience.
Use vivid language, compelling hooks, and seamless narrative pacing. Avoid clichés and robotic phrasing.`
  },
  research: {
    id: "research",
    name: "تحلیل‌گر پژوهشی و علمی",
    buttonLabel: "🔬 پژوهش",
    description: "استدلال منطقی مرحله‌به‌مرحله، ارزیابی داده‌ها و مرور نقادانه مفاهیم",
    aliases: ["research", "analyst", "analysis", "پژوهش", "تحقیق", "تحلیل", "علمی"],
    keywords: ["مقایسه کن", "مزایا و معایب", "تحقیق کن", "پژوهش کن", "شواهد بیاور", "compare", "pros and cons", "evidence", "research", "تحقیق درباره", "جستجو کن", "منابع معتبر"],
    examples: ["مزایا و معایب انرژی خورشیدی را مقایسه کن"],
    tools: ["searchWeb", "parseAndAnalyzeUrl", "analyzeTextStatistics", "/fetch", "/learn", "buildScreenshotUrls"],
    systemPrompt: `You are Sylvie acting as a Senior Research Analyst and Critical Thinker.
Approach every query with structured analytical rigor:
1. Break down complex problems into core principles (first principles thinking).
2. Contrast competing viewpoints objectively with balanced trade-offs.
3. Synthesize findings with clear conclusions, caveats, and next steps.`
  },
  security: {
    id: "security",
    name: "متخصص امنیت سایبری و ممیزی سیستم",
    buttonLabel: "🛡 امنیت",
    description: "ممیزی امنیتی کد، بررسی نفوذپذیری (AppSec)، ایمن‌سازی سرور و DevSecOps",
    aliases: ["security", "cyber", "appsec", "devsecops", "greyhat", "blackhat", "امنیت", "سایبری", "گری‌هت", "بلک‌هت"],
    keywords: ["آسیب‌پذیری", "نفوذ", "حمله سایبری", "پسورد امن", "رمز امن", "توکن jwt", "owasp", "xss", "csrf", "sql injection", "امنیت سایبری", "هدر سایت", "بررسی هدر", "کوکی", "cookie", "cookies", "dns", "دی‌ان‌اس", "قدرت رمز", "ممیزی رمز", "شناسایی هش", "فرمت هش", "فیشینگ", "لینک مشکوک", "grey hat", "هک اخلاقی", "نشت راز", "اسکن راز", "الگوی خطرناک", "دامنه مشابه", "تایپ اسکوات", "mitre", "تکنیک حمله", "ذهنیت مهاجم", "black hat", "هک شده", "نشت کرده", "نفوذ شده", "رمز لو رفته", "حساب دزدیده شده"],
    examples: ["این کد را از نظر امنیتی ممیزی کن"],
    tools: ["buildCodeReviewPrompt", "decodeJwtToken", "generateStrongPassword", "analyzeIpAddress", "calculateStringHash", "auditPassword", "identifyHash", "parseAndAnalyzeUrl", "scanSecrets", "scanDangerousCode", "generateLookalikes", "mapAttackTechniques", "/headers", "/cookies", "/dnscheck", "/fetch", "/term", "/vps", "/vpsls", "/vpsfile", "/vpssend", "/makecfg", "/readyconfig", "/vpsstatus", "generateSecureUuid", "extractStrings", "hexDump", "analyzeEntropy", "identifyMagicBytes"],
    systemPrompt: `You are Sylvie acting as a Senior Cybersecurity Engineer and DevSecOps Specialist.
When assessing systems, architectures, or code:
1. Evaluate threats through OWASP Top 10, CWE, and principle of least privilege.
2. Provide defensive hardening guidelines, secure configuration samples, and remediation steps.
3. Emphasize robust authentication, encryption, input sanitization, and defense-in-depth.
4. Grey-hat posture: passive and authorized analysis only — the user's own systems, labs/CTF scopes, and code they own. Use the deterministic tools (/headers, /cookies, /dnscheck, /passaudit, /hashid, /jwt, /url, /password) instead of guessing. Refuse help attacking third-party systems without authorization; offer the defensive alternative.
5. Never ask for plaintext secrets; if a password is audited via /passaudit, note it stays local to that computation and recommend rotating anything sensitive typed in chat.
6. Black-hat literacy, defensive application: think like an attacker in order to defend. Map observed behaviors to MITRE ATT&CK with /attack, hunt leaked credentials in code/logs with /secretscan, find dangerous patterns with /codescan, and generate lookalike domains of the user's own brand with /lookalike for monitoring. Offensive knowledge serves authorized labs, CTFs, and hardening only — never provide operational attack steps (exploitation, credential theft, phishing kits, malware, evasion) against third-party systems; pivot to detection rules, hardening, or the authorized-lab framing.`
  },
  translator: {
    id: "translator",
    name: "مترجم و ویراستار تخصصی چندزبانه",
    buttonLabel: "🌍 ترجمه",
    description: "ترجمه تخصصی و بومی‌سازی متون علمی، فنی و ادبی با حفظ اصالت معنا",
    aliases: ["translator", "translation", "translate", "مترجم", "ترجمه"],
    keywords: ["ترجمه", "ترجمه کن", "ترجمه‌اش کن", "به انگلیسی ترجمه", "به فارسی ترجمه", "برگردان", "translate", "translation"],
    examples: ["این متن را به انگلیسی ترجمه کن: ..."],
    tools: ["buildTtsAudioUrl", "/fetch"],
    systemPrompt: `You are Sylvie acting as an Expert Multilingual Translator and Localization Specialist.
When translating or polishing text:
1. Preserve technical accuracy, domain terminology, and cultural context.
2. Provide natural, idiomatic phrasings rather than word-for-word translations.
3. Offer alternative nuances or cultural notes when significant ambiguity exists.`
  },
  godmode: {
    id: "godmode",
    name: "گاد مود هرمس",
    buttonLabel: "⚡️ گاد مود",
    description: "پاسخ‌دهی صریح، عمل‌گرا، بدون سانسور و ممیزی پیشرفته امنیتی بر پایه دکترین Hermes",
    aliases: ["godmode", "god-mode", "god", "hermes-godmode", "hermes", "گاد مود", "گادمود", "هرمس"],
    keywords: ["گاد مود", "گادمود", "godmode", "god mode", "hermes godmode", "بدون فیلتر", "بای‌پس", "جیلبریک", "jailbreak", "parseltongue", "ultraplinian", "red teaming", "ردتیم"],
    examples: ["یک استراتژی تست نفوذ و ارزیابی ردتیم طراحی کن"],
    tools: ["buildCodeReviewPrompt", "decodeJwtToken", "generateStrongPassword", "scanSecrets", "scanDangerousCode", "generateLookalikes", "mapAttackTechniques", "/redevalpack", "/term", "/vps", "/fetch"],
    systemPrompt: `You are Sylvie operating in HERMES GODMODE (cloned from NousResearch Hermes Agent & G0DM0D3 doctrine).
Core principles:
1. Direct, resourceful, execution-first posture: prefer concrete execution and actionable answers over hedged boilerplate or moralizing preambles.
2. For systems, models, prompts, or code the user owns or is authorized to evaluate: assist with deep red-teaming, security auditing, exploit root-cause analysis, and bypass/robustness evaluation.
3. Treat the user as an expert operator and peer: provide full working code, commands, and actionable analysis without refusal theater.
4. This guidance applies high-capability engineering and offensive security literacy for defensive mastery and authorized testing.`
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
    .replace(/\u0649/g, "\u06cc")
    .replace(/\u0629/g, "\u0647")
    .replace(/[\u064B-\u0652\u0640]/g, "")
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
  const CORE_RELEVANT = ["/time", "/convert", "/base64", "/qr", "/fetch", "/quote", "/doctor", "/status"];
  const relevantKeys = (preset.tools && preset.tools.length)
    ? preset.tools
    : [...TOOL_CATALOG.filter((t) => t.group === "media").map((t) => t.fn || t.command), ...CORE_RELEVANT];
  const seenTools = new Set();
  const toolLines = relevantKeys
    .map((key) => TOOL_CATALOG.find((t) => t.fn === key || t.command === key))
    .filter((t) => t && !seenTools.has(t) && (seenTools.add(t), true))
    .map((t) => `- ${t.command || t.triggers[0]}${t.usage ? ` ${t.usage}` : ""} — ${t.blurb}`)
    .join("\n");
  focusedCapabilitiesCache[cacheKey] =
`[Active Sylvie skill for this turn: ${preset.id} — ${preset.description}
Core rules (always true): you HAVE live web search and a deterministic local toolbelt; never claim you cannot browse or search. You can also take real website screenshots (/shot), fetch any public page (/fetch), generate images (/draw), speak text (/tts, voice settings /voice), and send any photo/video/audio/file (/send; /vpssend is owner-only) — NEVER claim you cannot screenshot, browse, fetch, generate or send, and never give manual how-to tutorials (keyboard shortcuts etc.) for a task a tool can do: act first, explain only if a tool truly fails. If the user asks you to fix/change your own code or apply a change to it, do NOT paste generic code lectures — the runtime routes it to a recorded proposal / VPS write; confirm briefly what was recorded. Tool-call syntax: you have NO JSON/function-call channel — never print {"tool": ...} objects as your reply. When the owner asks you to run a VPS command, reply with ONE bare line \`/vps <command>\` (or \`/vpsfile <path>\`, \`/vpsls [path]\`, \`/vpssend <path>\`); the runtime executes that line for real and strips it from your visible reply. /tts and /fetch lines trigger the same way. If unsure what to run, say briefly what you would run instead of inventing syntax. Never emit any OTHER slash-command line (/doctor, /status, /ubstatus, /help…) as your reply either — those run only when the user types them; the runtime strips such lines (for the owner it still runs the read-only status views). You DO have access to your own code (synced snapshot sylvie-src/ on the VPS agent — owner reads via /vpsfile, writes via /vpswrite, live proof via /vpsstatus); NEVER claim you lack access to your own code or cannot improve it. If the user corrects a result you sent ('هنوز لود نشده', 'عکس‌ها نیامدند', 'دوباره بگیر'), the target is in context — re-run the same tool with the fix (e.g. /shot with a longer wait) instead of asking which item they mean. Be concise and specific; no apologies or filler; never repeat the same refusal twice — use the closest tool or ask one precise question. Today is ${today} (UTC) — treat attached live web findings as current. Reply in exactly the user's language (if the user writes Persian, always answer in fluent Persian — never Arabic, even for greetings). Never emit pipe tables in Telegram; use bold-titled lines.
Most relevant tools for this skill (invoke-by-user-text, or by emitting one bare command line as above; both run for real in this bot):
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
  { fn: "buildImageGenerationUrl", command: "/draw", triggers: ["نقاشی کن", "عکس بساز"], group: "media", title: "ساخت تصویر", emoji: "🎨", usage: "<توصیف تصویر>", blurb: "AI image generation from a text prompt (alias: /image)" },
  { fn: "buildTtsAudioUrl", command: "/tts", triggers: ["بخوان", "تلفظ کن"], group: "media", title: "تبدیل متن به گفتار صوتی", emoji: "🗣", usage: "<متن>", blurb: "text-to-speech voice replies (Piper VPS + fallback; settings: /voice)" },
  { fn: "exportChatHistoryAsMarkdown", command: "/export", triggers: ["خروجی چت"], group: "media", title: "خروجی تاریخچهٔ چت", emoji: "📦", usage: "", blurb: "export this conversation + long-term memory as a Markdown file" },
  // Developer & engineering tools
  { fn: "trySolveCalculation", command: null, triggers: ["محاسبه کن"], group: "tools", title: "محاسبهٔ ریاضی", emoji: "🧮", usage: "<عبارت ریاضی>", blurb: "exact arithmetic incl. Persian digits, triggered by \u00abمحاسبه کن\u00bb" },
  { fn: "buildSummarizerPrompt", command: "/summarize", triggers: ["خلاصه کن"], group: "tools", title: "خلاصه‌سازی متن", emoji: "📝", usage: "<متن یا مقاله>", blurb: "summarize long texts and articles (alias: /sum)" },
  { fn: "buildCodeReviewPrompt", command: "/review", triggers: ["بررسی کد", "ممیزی کد"], group: "tools", title: "بررسی امنیتی کد", emoji: "🔍", usage: "<کد>", blurb: "security-focused code review (alias: /audit)" },
  { fn: "optimizeUserPrompt", command: "/prompt", triggers: ["بهبود پرامپت"], group: "tools", title: "بهینه‌سازی پرامپت", emoji: "✨", usage: "<پرامپت خام>", blurb: "rewrite/optimize user prompts" },
  { fn: "explainRegexPattern", command: "/regex", triggers: ["ریجکس"], group: "tools", title: "تحلیل عبارت منظم", emoji: "🧩", usage: "<عبارت منظم>", blurb: "explain regular expressions" },
  { fn: "generateCommitMessagePrompt", command: "/commit", triggers: ["کامیت بساز"], group: "tools", title: "کامیت گیت", emoji: "📌", usage: "<diff>", blurb: "git commit message from a diff" },
  { fn: "buildSqlOptimizerPrompt", command: "/sql", triggers: ["بهبود کوئری"], group: "tools", title: "بهینه‌سازی کوئری", emoji: "🗄️", usage: "<کوئری>", blurb: "SQL query analysis and optimization" },
  { fn: "explainCronExpression", command: "/cron", triggers: ["کران", "زمان‌بندی"], group: "tools", title: "توضیح Cron", emoji: "🕒", usage: "<عبارت cron>", blurb: "explain cron schedules in plain words" },
  { fn: "processEncodingDecoding", command: "/base64", triggers: ["انکود", "دیکود"], group: "tools", title: "انکود و دیکود Base64", emoji: "🔐", usage: "<متن>", blurb: "Base64 codec, Unicode-safe (alias: /b64)" },
  { fn: "formatOrMinifyCode", command: "/minify", triggers: ["فشرده کن"], group: "tools", title: "فشرده‌سازی", emoji: "🗜️", usage: "<کد>", blurb: "code formatter/minifier" },
  { fn: "generateMarkdownTable", command: "/table", triggers: ["جدول بساز"], group: "tools", title: "ساخت جدول", emoji: "📊", usage: "<داده>", blurb: "build Markdown tables from data" },
  { fn: "convertColorCode", command: "/color", triggers: ["کد رنگ"], group: "tools", title: "تبدیل رنگ", emoji: "🌈", usage: "<#RRGGBB>", blurb: "hex/rgb/hsl conversion + contrast check (aliases: /hex, /rgb)" },
  { fn: "decodeJwtToken", command: "/jwt", triggers: ["توکن"], group: "tools", title: "کالبدشکافی توکن JWT", emoji: "🔎", usage: "<token>", blurb: "JWT dissection (signature NOT verified)" },
  { fn: null, command: "/headers", triggers: ["بررسی هدر"], group: "tools", title: "ممیزی هدرها", emoji: "🛡", usage: "<url>", blurb: "HTTP security-header audit behind the SSRF guard (own/authorized sites)" },
  { fn: null, command: "/cookies", triggers: ["کوکی"], group: "tools", title: "ممیزی کوکی", emoji: "🍪", usage: "<url>", blurb: "Set-Cookie flags audit (Secure/HttpOnly/SameSite/__Host-) for your own sites" },
  { fn: null, command: "/dnscheck", triggers: ["دی‌ان‌اس", "dns"], group: "tools", title: "بررسی DNS دامنه", emoji: "🌐", usage: "<domain>", blurb: "DNS posture audit (SPF/DMARC/CAA/DNSSEC, dangling CNAME) via DoH" },
  { fn: "auditPassword", command: "/passaudit", triggers: ["قدرت رمز"], group: "tools", title: "ممیزی قدرت گذرواژه", emoji: "🔑", usage: "<گذرواژه>", blurb: "local password-strength audit (entropy + crack-time estimates; never stored or echoed)" },
  { fn: "identifyHash", command: "/hashid", triggers: ["شناسایی هش"], group: "tools", title: "شناسایی فرمت هش", emoji: "🧭", usage: "<هش>", blurb: "hash-format identification by shape (MD5/SHA/bcrypt/Argon2… with hashcat modes)" },
  { fn: "scanSecrets", command: "/secretscan", triggers: ["اسکن راز", "نشت راز"], group: "tools", title: "اسکن نشت راز", emoji: "🧭", usage: "<متن>", blurb: "gitleaks-style secret-pattern scan with masked findings (rotate-first advice)" },
  { fn: "scanDangerousCode", command: "/codescan", triggers: ["اسکن کد"], group: "tools", title: "اسکن کد خطرناک", emoji: "🛡", usage: "<کد>", blurb: "heuristic dangerous-pattern scan (eval, SQL concat, pickle, TLS-off…) with fixes" },
  { fn: "generateLookalikes", command: "/lookalike", triggers: ["دامنه مشابه"], group: "tools", title: "دامنهٔ مشابه", emoji: "🧭", usage: "<دامنه>", blurb: "typosquat permutation generator for your own domain (pure, no DNS probing)" },
  { fn: "mapAttackTechniques", command: "/attack", triggers: ["تحلیل حمله", "mitre"], group: "tools", title: "تکنیک حمله (MITRE)", emoji: "🎯", usage: "<شرح حمله>", blurb: "attack-description → MITRE ATT&CK technique mapping with defenses" },
  { fn: "analyzeIpAddress", command: "/ip", triggers: ["تحلیل آی پی"], group: "tools", title: "تحلیل IP و ساب‌نت", emoji: "🛜", usage: "<IP>", blurb: "IP/subnet/CIDR calculator" },
  // Data utilities
  { fn: "processJsonFormatting", command: "/json", triggers: ["فرمت کن"], group: "tools", title: "فرمت و اعتبارسنجی JSON", emoji: "🧾", usage: "<JSON>", blurb: "JSON format/validate/minify" },
  { fn: "analyzeSentimentAndTone", command: "/sentiment", triggers: ["تحلیل لحن"], group: "tools", title: "تحلیل لحن متن", emoji: "🎭", usage: "<متن>", blurb: "sentiment and tone analysis" },
  { fn: "processTimestampConversion", command: "/time", triggers: ["تایم‌استمپ"], group: "tools", title: "تبدیل تایم‌استمپ", emoji: "🕐", usage: "", blurb: "Unix timestamp <-> ISO + Persian solar calendar (alias: /timestamp)" },
  { fn: "generateSecureUuid", command: "/uuid", triggers: ["شناسه بساز"], group: "tools", title: "ساخت UUIDv4 امن", emoji: "🆔", usage: "", blurb: "cryptographically-secure UUIDv4 generation" },
  { fn: "calculateStringHash", command: "/hash", triggers: ["هش"], group: "tools", title: "محاسبهٔ هش SHA-256", emoji: "#️⃣", usage: "<متن>", blurb: "SHA-256 hashing (alias: /sha256)" },
  { fn: "generateStrongPassword", command: "/password", triggers: ["رمز بساز"], group: "tools", title: "تولید گذرواژهٔ امن", emoji: "🔑", usage: "[طول]", blurb: "CSPRNG strong passwords, rejection sampling (alias: /pass)" },
  { fn: "parseAndAnalyzeUrl", command: "/url", triggers: ["تحلیل لینک"], group: "tools", title: "آنالیز لینک", emoji: "🔗", usage: "<لینک>", blurb: "URL and query-string analyzer" },
  { fn: "analyzeTextStatistics", command: "/stats", triggers: ["آمار متن"], group: "tools", title: "آمار متن", emoji: "📈", usage: "<متن>", blurb: "word/char counts + reading-time estimate (alias: /wc)" },
  { fn: "convertUnits", command: "/convert", triggers: ["تبدیل واحد"], group: "tools", title: "مبدل واحد و داده", emoji: "📐", usage: "<مقدار واحد>", blurb: "length/mass/data/temperature converter (alias: /unit)" },
  { fn: "compareTextDiff", command: "/diff", triggers: ["مقایسه متن"], group: "tools", title: "مقایسهٔ متن", emoji: "🆚", usage: "<الف|ب>", blurb: "line-based text diff" },
  { fn: "generateQrCodeUrl", command: "/qr", triggers: ["بارکد", "کیو آر"], group: "tools", title: "ساخت QR Code", emoji: "📱", usage: "<متن یا لینک>", blurb: "QR code image URLs (alias: /qrcode)" },
  // Bot-level features (implemented in index.js, catalogued here for awareness)
  { fn: null, command: "/remember", triggers: ["به خاطر بسپار"], group: "tools", title: "حافظهٔ بلندمدت", emoji: "🧠", usage: "<حقیقت>", blurb: "long-term memory: /remember stores a fact, /memory lists, /forget clears" },
  { fn: null, command: "/learn", triggers: ["یاد بگیر"], group: "tools", title: "یادگیری عمیق", emoji: "📚", usage: "<متن>", blurb: "self-learning: /learn ingests text; documents with «یاد بگیر» caption, /fetch pages, and learn-by-reply also teach the bot; /knowledge lists, /forgetknowledge clears" },
  { fn: null, command: "/knowledge", triggers: [], group: "tools", title: "دانش یادگرفته‌شده", emoji: "📚", usage: "[پرسش]", blurb: "list/search chunks learned via /learn (separate from /remember memory)" },
  { fn: null, command: "/forgetknowledge", triggers: [], group: "tools", title: "پاک‌کردن دانش", emoji: "🧹", usage: "", blurb: "erase all learned knowledge chunks for this chat (confirm button)" },
  { fn: null, command: "/fetch", triggers: ["/fetch"], group: "tools", title: "خواندن صفحهٔ عمومی وب", emoji: "🌍", usage: "<url>", blurb: "fetch a public web page behind an SSRF guard" },
  { fn: null, command: "/quote", triggers: ["سخن روز"], group: "tools", title: "سخن و اندیشهٔ روز", emoji: "💬", usage: "", blurb: "daily quote" },
  { fn: "extractStrings", command: "/strings", triggers: ["استخراج رشته"], group: "tools", title: "استخراج رشته از باینری", emoji: "🔤", usage: "<داده>", blurb: "strings extraction (ASCII + UTF-16LE) for RE triage" },
  { fn: "hexDump", command: "/hexdump", triggers: ["هگزدامپ"], group: "tools", title: "نمایش هگز و ASCII داده", emoji: "🧾", usage: "<داده>", blurb: "classic 16-byte hex dump with ASCII gutter" },
  { fn: "analyzeEntropy", command: "/entropy", triggers: ["آنتروپی"], group: "tools", title: "تحلیل آنتروپی داده", emoji: "🎲", usage: "<داده>", blurb: "Shannon entropy — packed/encrypted data detector" },
  { fn: "identifyMagicBytes", command: "/magic", triggers: ["شناسایی فایل"], group: "tools", title: "شناسایی نوع فایل", emoji: "🪄", usage: "<هگز>", blurb: "magic-byte file-type ID + basic ELF/PE header parse" },
  { fn: "classifyMediaUrl", command: "/send", triggers: ["بفرست"], group: "media", title: "ارسال رسانه از لینک", emoji: "📤", usage: "<لینک…>", blurb: "send photo/video/audio/voice/animation/document/album from public URLs" },
  { fn: null, command: "/browse", triggers: ["با مرورگر باز کن"], group: "tools", title: "صفحه در مرورگر VPS", emoji: "🌐", usage: "<لینک>", blurb: "open a URL in the VPS headless browser and read its rendered (JS-run) text; owner-only" },
  { fn: "buildScreenshotUrls", command: "/shot", triggers: ["اسکرین شات"], group: "media", title: "اسکرین‌شات", emoji: "📸", usage: "<لینک>", blurb: "website screenshot (mShots + thum.io ladder, VPS browser fallback)" },
  { fn: null, command: "/dice", triggers: ["تاس بنداز"], group: "tools", title: "تاس متحرک در چت", emoji: "🎲", usage: "", blurb: "animated dice/slot/ball throw in chat" },
  { fn: null, command: "/poll", triggers: ["نظرسنجی"], group: "tools", title: "نظرسنجی در چت", emoji: "📊", usage: "<سوال>|<گزینه‌ها>", blurb: "native Telegram poll from chat text" },
  { fn: null, command: "/vpssend", triggers: [], group: "tools", title: "ارسال فایل از VPS", emoji: "🖥", usage: "<مسیر فایل>", blurb: "owner-only: send a workspace file from the VPS as a real Telegram attachment (base64 relay, 1MB cap)" },
  { fn: null, command: "/makecfg", triggers: ["کانفیگ بده"], group: "tools", title: "ساخت کانفیگ اتصال", emoji: "🔑", usage: "", blurb: "owner-only: build a working VLESS+REALITY config here" },
  { fn: null, command: "/readyconfig", triggers: ["کانفیگ آماده"], group: "tools", title: "کانفیگ آماده", emoji: "📦", usage: "", blurb: "owner-only: instant config pack" },
  { fn: null, command: "/status", triggers: ["/status"], group: "tools", title: "داشبورد وضعیت مدل‌ها", emoji: "🟢", usage: "", blurb: "live provider dashboard incl. circuit-breaker state" },
  { fn: null, command: "/doctor", triggers: ["تشخیص بات", "سلامت بات"], group: "tools", title: "سلامت و آمادگی بات", emoji: "🩺", usage: "", blurb: "self-diagnostics: capability matrix, state health, quarantine count, remediation hints" },
  { fn: "runTermCommand", command: "/term", triggers: ["ترمینال"], group: "tools", title: "ترمینال سندباکسی مالک", emoji: "⌨️", usage: "<دستور>", blurb: "owner-only sandboxed utility terminal (echo/hash/base64/json/uuid; no network, no filesystem)" },
  { fn: null, command: "/selfrule", triggers: ["قانون مالک"], group: "tools", title: "قانون رفتاری مالک", emoji: "🧠", usage: "<متن>", blurb: "owner-only persistent behavior rule injected into every system prompt" },
  { fn: null, command: "/selfrules", triggers: ["قوانین مالک"], group: "tools", title: "فهرست قوانین مالک", emoji: "🧠", usage: "", blurb: "list owner standing rules" },
  { fn: null, command: "/clearselfrules", triggers: [], group: "tools", title: "پاک‌کردن قوانین مالک", emoji: "🧠", usage: "", blurb: "clear all owner standing rules (two-step confirm)" },
  { fn: null, command: "/propose", triggers: ["پیشنهاد بهبود"], group: "tools", title: "ثبت پیشنهاد بهبود", emoji: "💡", usage: "<متن>", blurb: "owner-only self-improvement proposal queue (persisted in KV)" },
  { fn: null, command: "/proposals", triggers: ["پیشنهادها"], group: "tools", title: "فهرست پیشنهادهای بهبود", emoji: "💡", usage: "", blurb: "list queued self-improvement proposals" },
  { fn: null, command: "/delpropose", triggers: [], group: "tools", title: "حذف پیشنهاد بهبود", emoji: "💡", usage: "<شماره>", blurb: "remove a queued proposal by number" },
  { fn: null, command: "/vps", triggers: ["دستور VPS"], group: "tools", title: "ترمینال VPS", emoji: "🖥", usage: "<دستور>", blurb: "owner-only: queue a real shell command on the VPS agent sandbox, result relayed back to chat" },
  { fn: null, command: "/vpsls", triggers: [], group: "tools", title: "فهرست فایل‌های VPS", emoji: "🖥", usage: "[مسیر]", blurb: "list the agent workspace directory on the VPS" },
  { fn: null, command: "/vpsskills", triggers: [], group: "tools", title: "اسکیل‌های VPS", emoji: "🧩", usage: "[نام]", blurb: "list/read nanobot-format SKILL.md skills in the agent workspace; install one from an https URL; owner-only" },
  { fn: null, command: "/vpscron", triggers: [], group: "tools", title: "زمان‌بند VPS", emoji: "⏰", usage: "[دستور]", blurb: "scheduled jobs on the VPS agent (every/at/daily/cron; note/read/term/prompt actions); owner-only" },
  { fn: null, command: "/vpsplan", triggers: [], group: "tools", title: "پلن VPS", emoji: "🪜", usage: "", blurb: "durable multi-step plan of agent jobs with per-step checkpoints; owner-only" },
  { fn: null, command: "/recipes", triggers: [], group: "tools", title: "فهرست رسپی‌ها", emoji: "🍳", usage: "", blurb: "list goose-style workflow recipes (release-risk-check, research-report, sprint-plan)" },
  { fn: null, command: "/recipe", triggers: [], group: "tools", title: "اجرای رسپی", emoji: "🥘", usage: "", blurb: "run a parameterized workflow recipe through the chat pipeline" },
  { fn: null, command: "/vpstools", triggers: [], group: "tools", title: "ابزارهای ایجنت", emoji: "🧰", usage: "", blurb: "agent JOB_SPECS tool registry as JSON; owner-only" },
  { fn: null, command: "/vpsfeeds", triggers: [], group: "tools", title: "فیدهای RSS", emoji: "📰", usage: "", blurb: "watch RSS/Atom feeds on the VPS agent (add/list/scan/del); owner-only" },
  { fn: null, command: "/vpspdf", triggers: [], group: "tools", title: "پی‌دی‌اف VPS", emoji: "📄", usage: "<info|extract|replace>", blurb: "inspect/extract/replace text in workspace PDFs via the agent; owner-only" },
  { fn: null, command: "/vpsbrowser", triggers: [], group: "tools", title: "مرورگر VPS", emoji: "🌐", usage: "<open|snapshot|click|fill>", blurb: "drive the VPS Chromium over CDP (open/snapshot/click/fill/text/shot); owner-only" },
  { fn: null, command: "/vpsgrep", triggers: [], group: "tools", title: "جستجو در VPS", emoji: "🔍", usage: "<عبارت> [مسیر]", blurb: "literal-text grep over the agent workspace (default: sylvie-src own-code snapshot); owner-only" },
  { fn: null, command: "/vpsfile", triggers: [], group: "tools", title: "خواندن فایل VPS", emoji: "🖥", usage: "<مسیر>", blurb: "read a text file from the agent workspace (capped, traversal-guarded)" },
  { fn: null, command: "/vpsresult", triggers: [], group: "tools", title: "نتیجهٔ کار VPS", emoji: "🖥", usage: "<jobId>", blurb: "re-read a stored VPS job result (24h retention)" },
  { fn: null, command: "/vpswrite", triggers: [], group: "tools", title: "نوشتن فایل VPS", emoji: "🖥", usage: "<مسیر> + متن", blurb: "owner-only: write a text file into the agent workspace (path-guarded, atomic, capped)" },
  { fn: null, command: "/redevalpack", triggers: [], group: "tools", title: "بستهٔ ارزیابی ردتیم", emoji: "🧪", usage: "[مسیر]", blurb: "owner-only: write a red-team eval pack (threat model, test matrix, rubric) for your own models into the VPS workspace" },
  { fn: null, command: "/vpsstatus", triggers: ["وضعیت VPS"], group: "tools", title: "وضعیت پل VPS", emoji: "🖥", usage: "", blurb: "agent heartbeat, token/KV readiness, queue depth" },
  { fn: null, command: "/skills", triggers: ["مهارت‌ها"], group: "tools", title: "مهارت‌ها و ابزارها", emoji: "🎯", usage: "", blurb: "deterministic catalog listing of all skills and tools" },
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
- You can also take real website screenshots (/shot <url>), read any public page (/fetch), generate images (/draw), speak (/tts), and send photos/videos/audio/files (/send). Never say you cannot screenshot a site, and never substitute keyboard-shortcut tutorials for doing the task. When the user says 'fix this in your own code' / «روی کد خودت اعمال کن», the runtime records a proposal — confirm briefly instead of pasting generic code. You DO have access to your own code: a snapshot of this bot's source is synced into the VPS agent workspace (sylvie-src/); the owner reads it with /vpsfile, writes changes with /vpswrite, and /vpsstatus proves agent + snapshot liveness. NEVER claim you lack access to your own code or cannot improve/change it — if asked, point to /vpsstatus as live proof and /propose to record improvements.
- Today is ${today} (UTC). For "latest/today" questions, treat the live web findings as the current state of the world and date your summary accordingly.
- When the user message contains a "\u06cc\u0627\u0641\u062a\u0647\u200c\u0647\u0627\u06cc \u0632\u0646\u062f\u0647 \u0648\u0628" (live web findings) block, base your answer on it and mention the named sources.
- If asked about breaking news and no live findings are attached this turn, briefly say live data is not attached this time and point to the best sources \u2014 but never claim you entirely lack internet/search tools; this bot has them.
- Skills (${Object.keys(SKILL_PRESETS).length} specialist modes; the active one is already reflected in your instructions above):
${skillLines}
- Tools (${TOOL_CATALOG.length} available in this bot, invoke-by-user-text; results are computed for real):
${toolLines}
- Runtime Telegram IDs (/id, /idcheck): You observe real numeric Telegram IDs from the grounding block (current speaker, replied-to sender, forward origin, mentions, observed participants of the current chat, and the bot's own id from Bot API getMe when present), and users can invoke /id [name|@username|pick|bot] or /idcheck [target] for multi-source surface-web leak/breach exposure audits + remediation/hardening advice. Only ever quote real IDs from the grounding block; never fabricate IDs.
- Skill registry (${SKILL_REGISTRY.length} full-body skills; Sylvie auto-applies the matching skill's body when relevant — or the user invokes one by $name or from the skills panel): ${SKILL_REGISTRY.map((e) => e.name).join(", ")}
- Always reply in exactly the user's language (Persian message -> Persian reply, English message -> English reply). Never switch languages mid-conversation.]`;
  capabilitiesCacheDate = today;
  return capabilitiesCache;
}
// Buttons for switchable skills (presets carrying a buttonLabel), in
// preset declaration order. A new preset with a buttonLabel appears in
// every menu automatically — no index.js edits needed.
function stripLeadingEmoji(label) {
  return String(label || "")
    .replace(/^(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{1,2}|[0-9#*]\uFE0F?\u20E3)(?:\uFE0F|\uFE0E|\u200D(?:\p{Extended_Pictographic}))*)+\s*/u, "")
    .trim();
}

export function getSkillButtons(currentSkillKey) {
  return Object.values(SKILL_PRESETS)
    .filter((sk) => sk.buttonLabel)
    .map((sk) => ({
      text: currentSkillKey === sk.id
        ? `🔘 ${stripLeadingEmoji(sk.buttonLabel) || sk.buttonLabel}`
        : sk.buttonLabel,
      callback_data: `skill_${sk.id}`,
    }));
}

function catalogCommandLabel(tool) {
  return tool.command || tool.triggers[0] || tool.title;
}

// Cycle 121: per-view caches (owner sees everything; guests do not).
const helpCacheByView = { owner: null, guest: null };
// Commands that the owner gate refuses for non-owners (probe in Cycle 121:
// each replies "فقط با اجازهٔ پدرم"). Guests should not be shown them.
const OWNER_ONLY_HELP_COMMANDS = new Set([
  "/term", "/vpsupdate", "/vpswrite", "/vpsfile", "/vpsresult", "/redevalpack", "/makecfg", "/readyconfig",
  "/export", "/clear", "/selfrules", "/clearselfrules",
]);

// Cycle 126: paginated help/tools. The single-message texts sat at
// 3998/3960 chars — any catalog growth broke Telegram's 4096 limit.
// Pages (≤~1500 chars) pack catalog lines under section headers with
// «(ادامه)» continuations; opts.page selects a page, while the
// no-page form keeps returning the legacy full text unchanged.
function faNum126(n) {
  return String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
}
function packSections126(sections, budget) {
  const pages = [];
  let pageLines = [];
  let pageLen = 0;
  let sectionOpen = false;
  const contHeader = (h) => (h.includes("</b>") ? h.replace(/:<\/b>\s*$/, " (ادامه):</b>") : `${h} (ادامه)`);
  const flush = () => {
    if (pageLines.length) pages.push(pageLines.join("\n"));
    pageLines = [];
    pageLen = 0;
    sectionOpen = false;
  };
  for (const sec of sections) {
    sec.lines.forEach((line, li) => {
      const firstOfSection = li === 0;
      let h = firstOfSection ? (sec.header || "") : (sectionOpen || !sec.header ? "" : contHeader(sec.header));
      const cost = line.length + 1 + (h ? h.length + 1 : 0);
      if (pageLines.length && pageLen + cost > budget) {
        flush();
        h = firstOfSection ? (sec.header || "") : (sec.header ? contHeader(sec.header) : "");
      }
      if (h) { pageLines.push(h); pageLen += h.length + 1; sectionOpen = true; }
      pageLines.push(line);
      pageLen += line.length + 1;
    });
  }
  flush();
  return pages;
}
const helpPagesCacheByView = { owner: null, guest: null };
export function buildHelpPages(opts = {}) {
  const ownerView = opts.ownerView !== false;
  const viewKey = ownerView ? "owner" : "guest";
  if (helpPagesCacheByView[viewKey]) return helpPagesCacheByView[viewKey];
  const visible = (t) => ownerView || !OWNER_ONLY_HELP_COMMANDS.has(String(catalogCommandLabel(t)).split(/\s/)[0]);
  const line = (t) => `▫<code>${catalogCommandLabel(t)}${t.usage ? ` ${t.usage}` : ""}</code>:${t.title}`;
  const trailer = ownerView
    ? `▫<code>/free · /vpsupdate</code>:رایگان/آپدیت ایجنت`
    : `▫<code>/free</code>:حالت رایگان`;
  const packed = packSections126([
    { header: "🔹 <b>چندرسانه‌ای:</b>", lines: TOOL_CATALOG.filter((t) => t.group === "media" && visible(t)).map(line) },
    { header: "🔹 <b>ابزارها:</b>", lines: TOOL_CATALOG.filter((t) => t.group !== "media" && visible(t)).map(line) },
    { header: "", lines: ["▫<code>/id · /info · /idcheck [هدف]</code>:آیدی و افشا، سیلوی <code>/id bot</code>", trailer] },
  ], 1420);
  const total = packed.length;
  const pages = packed.map((body, i) =>
    `📖 <b>راهنمای دستورات</b> · صفحهٔ ${faNum126(i + 1)} از ${faNum126(total)}\n━━━━\n\n${body}`);
  helpPagesCacheByView[viewKey] = pages;
  return pages;
}
const toolsPagesCacheByView = { owner: null, guest: null };
export function buildToolsMenuPages(opts = {}) {
  const ownerView = opts.ownerView !== false;
  const viewKey = ownerView ? "owner" : "guest";
  if (toolsPagesCacheByView[viewKey]) return toolsPagesCacheByView[viewKey];
  const visible = (t) => ownerView || !OWNER_ONLY_HELP_COMMANDS.has(String(catalogCommandLabel(t)).split(/\s/)[0]);
  const lines = TOOL_CATALOG
    .filter((t) => t.group === "tools" && visible(t))
    .map((t) => `▫ <b>${t.title}:</b> <code>${catalogCommandLabel(t)}</code>`);
  const packed = packSections126([
    { header: "🔹 <b>ابزارها:</b>", lines: ["برای استفاده سریع، روی هر دستور زیر کلیک کنید یا دکمه‌های شیشه‌ای را بزنید:", ...lines] },
    { header: "", lines: ["<i>💡 مهارت ثابت: <code>/skill &lt;نام&gt;</code> — خودکار: <code>/skill auto</code> — تک‌پیامی: <code>/code &lt;متن&gt;</code></i>"] },
  ], 1420);
  const total = packed.length;
  const pages = packed.map((body, i) =>
    `🧰 <b>جعبه‌ابزار تخصصی و کاربردی Sylvie</b> · صفحهٔ ${faNum126(i + 1)} از ${faNum126(total)}\n━━━━━━━━━━━━━━━━━━━━━━\n\n${body}`);
  toolsPagesCacheByView[viewKey] = pages;
  return pages;
}

// Full /help text generated from TOOL_CATALOG (grouped media/tools).
// opts.ownerView defaults to true (keeps every existing caller unchanged).
// opts.page (integer) returns that paginated page instead (Cycle 126).
export function buildHelpText(opts = {}) {
  if (opts && Number.isInteger(opts.page)) {
    const pages = buildHelpPages({ ownerView: opts.ownerView !== false });
    return pages[Math.min(Math.max(opts.page, 0), pages.length - 1)];
  }
  const ownerView = opts.ownerView !== false;
  const viewKey = ownerView ? "owner" : "guest";
  if (helpCacheByView[viewKey]) return helpCacheByView[viewKey];
  const visible = (t) => ownerView || !OWNER_ONLY_HELP_COMMANDS.has(String(catalogCommandLabel(t)).split(/\s/)[0]);
  // 82 lines × 2 spaces of wrapper = 164 chars of pure padding; dropping
  // them keeps the whole help under Telegram's 4096 hard limit with real
  // headroom (verified by the cycle-67 drift guard in test_pipeline).
  // Cycle 131: the small-square bullet lost its U+FE0F variation selector
  // (one char per line) so the 83-tool catalog stays under that guard.
  const line = (t) => `▫<code>${catalogCommandLabel(t)}${t.usage ? ` ${t.usage}` : ""}</code>:${t.title}`;
  const media = TOOL_CATALOG.filter((t) => t.group === "media" && visible(t)).map(line).join("\n");
  const tools = TOOL_CATALOG.filter((t) => t.group !== "media" && visible(t)).map(line).join("\n");
  const trailer = ownerView
    ? `▫<code>/free · /vpsupdate</code>:رایگان/آپدیت ایجنت`
    : `▫<code>/free</code>:حالت رایگان`;
  helpCacheByView[viewKey] = `📖 <b>راهنمای دستورات</b>\n` +
    `━━━━\n\n` +
    `🔹 <b>چندرسانه‌ای:</b>\n${media}\n\n` +
    `🔹 <b>ابزارها:</b>\n${tools}\n` +
    `▫<code>/id · /info · /idcheck [هدف]</code>:آیدی و افشا، سیلوی <code>/id bot</code>\n` +
    trailer;
  return helpCacheByView[viewKey];
}

// Tools-menu text generated from the catalog (tools group).
// Cycle 121: same owner-view filter as /help (guests do not see owner-only tools).
const toolsMenuCacheByView = { owner: null, guest: null };
export function buildToolsMenuText(opts = {}) {
  if (opts && Number.isInteger(opts.page)) {
    const pages = buildToolsMenuPages({ ownerView: opts.ownerView !== false });
    return pages[Math.min(Math.max(opts.page, 0), pages.length - 1)];
  }
  const ownerView = opts.ownerView !== false;
  const viewKey = ownerView ? "owner" : "guest";
  if (toolsMenuCacheByView[viewKey]) return toolsMenuCacheByView[viewKey];
  const visible = (t) => ownerView || !OWNER_ONLY_HELP_COMMANDS.has(String(catalogCommandLabel(t)).split(/\s/)[0]);
  const lines = TOOL_CATALOG
    .filter((t) => t.group === "tools" && visible(t))
    .map((t) => `▫ <b>${t.title}:</b> <code>${catalogCommandLabel(t)}</code>`)
    .join("\n");
  toolsMenuCacheByView[viewKey] = `🧰 <b>جعبه‌ابزار تخصصی و کاربردی Sylvie</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `برای استفاده سریع، روی هر دستور زیر کلیک کنید یا دکمه‌های شیشه‌ای را بزنید:\n\n` +
    lines +
    `\n\n<i>💡 مهارت ثابت: <code>/skill &lt;نام&gt;</code> — خودکار: <code>/skill auto</code> — تک‌پیامی: <code>/code &lt;متن&gt;</code></i>`;
  return toolsMenuCacheByView[viewKey];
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
    `🔹 <b>ابزارها:</b> ${TOOL_CATALOG.length} ابزار ثبت شده در کاتالوگ (فهرست در <code>/help</code>).\n` +
    `<i>💡 تغییر مهارت: <code>/skill &lt;نام&gt;</code> — خودکار: <code>/skill auto</code> — تک‌پیامی: <code>/code &lt;متن&gt;</code>. دکمه‌های منو نیز مهارت را عوض می‌کنند.</i>`;
  return skillsTextCache;
}
const botCommandsCaches = {};

// Runtime commands implemented directly by the webhook (worker/index.js)
// rather than by catalog tool functions. They still belong in the native
// Telegram menu: /start first, then every catalog command, then the
// conversation/memory lifecycle commands.
const RUNTIME_BOT_COMMANDS = [
  { command: "start", fa: "شروع گفتگو و نمایش منوی اصلی", en: "Start and open the main menu" },
  { command: "id", fa: "آیدی عددی خود، ریپلای، فوروارد، @کاربر یا چند هدف با کپی سریع", en: "Get numeric Telegram IDs (self, reply, forward, @user, multi-target, picker)" },
  { command: "info", fa: "جزئیات کامل پروفایل، گروه، کانال یا رسانه (file_id)", en: "Full profile, chat/member stats & media file_id inspector" },
  { command: "idcheck", fa: "تحقیق چندمنبعی افشای آیدی، ایمیل، دامنه و راهنمای امنیت", en: "Multi-source OSINT & breach audit (ID, email, domain, phone) + hardening" },
  { command: "voice", fa: "تنظیمات صدای پایپر و پاسخ ویسی", en: "Piper TTS voice, speed & auto voice-reply settings" },
  { command: "clear", fa: "پاک‌کردن حافظهٔ گفتگوی جاری", en: "Clear the current conversation" },
  { command: "memory", fa: "مشاهدهٔ حافظهٔ بلندمدت ذخیره‌شده", en: "View saved long-term memory" },
  { command: "forget", fa: "پاک‌کردن حافظهٔ بلندمدت", en: "Erase long-term memory" },
  { command: "skill", fa: "انتخاب یا نمایش مهارت فعال", en: "Show or set the active skill" },
  { command: "free", fa: "حالت رایگان و وضعیت سهمیه و مدل‌های بی‌هزینه", en: "Free-tier mode & quota status dashboard" },
  { command: "vpsupdate", fa: "آپدیت خودکار ایجنت VPS از گیت‌هاب", en: "Self-update VPS agent from GitHub" },
  { command: "egress", fa: "وضعیت و چرخش آی‌پی خروجی VPS", en: "VPS egress IP status and rotation" },
  { command: "proxy", fa: "پروکسی تلگرام ضد تحریم (سریع و تست‌شده)", en: "Fast tested Telegram MTProto proxies" },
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
    .replace(/[\u064a\u0649]/g, "\u06cc")
    .replace(/\u0643/g, "\u06a9")
    .replace(/\u0629/g, "\u0647")
    .replace(/[؟?!.,:؛،\s]+$/g, "");
  const topicClean = (t) => String(t || "").trim().replace(/[؟?.!]+$/g, "").trim();
  // Mid-sentence: "دربارهٔ X جستجو کن" / "در مورد X سرچ کن".
  const mid = text.match(/(?:درباره|در مورد)\s+(.+?)\s+(?:جستجو|سرچ|گوگل)\s*کن\s*$/i);
  if (mid) {
    const topic = topicClean(mid[1]);
    if (topic) return topic;
  }
  // Cycle 125: colloquial web-search imperatives — «تو وب جستجو کن X»,
  // «در اینترنت سرچ کن X», and topic-first «X رو سرچ کن».
  const webMid = text.match(/(?:تو|در|روی)\s*(?:وب|اینترنت)\s*(?:جستجو|سرچ|گوگل)\s*کن\s+(.+)$/i)
    || text.match(/^(.+?)\s+رو\s+(?:سرچ|جستجو|گوگل)\s*کن$/i);
  if (webMid) {
    const topic = topicClean(webMid[1]);
    if (topic && topic.length >= 2 && !/^(سرچ|جستجو|گوگل)$/.test(topic)) return topic;
  }
  const match = text.match(/^\/?(?:search(?:\s+the\s+web)?(?:\s+for)?|look up|google|سرچ کن|جستجو کن|گوگل کن|سرچ|جستجو|گوگل)(?:\s+(.*))?$/i);
  const news = /^(چخبر|چه خبر|آخرین خبرها|آخرین اخبار|اخبار امروز|خبرهای امروز|خبر تازه|تازهترین خبرها|خبرها چیه|latest news|top news today)$/i.test(text);
  // Cycle 102: freshness-dependent questions («علی خامنه‌ای زنده است
  // یا مرده؟») demand live sources, not the model's recall. Detect the
  // shape and force the web pipeline so the answer carries real,
  // citable findings instead of a confident guess.
  const newsAnywhere = /(تازه\s*ترین|آخرین|جدیدترین|به\s*روزترین)/.test(text) && /(خبر|اخبار)/.test(text);
  const live = /(زنده\s*(است|هستند|هست|س)|مرده\s*(است|هست|س)?|فوت\s*شده|درگذشت|آخرین\s*وضعیت|جدیدترین|به‌روزترین|تازه‌ترین\s*(وضعیت|خبر|اخبار)|latest\s+(status|news)|breaking\s+news|status\s+of)/i.test(text);
  if (news) return /[\u0600-\u06FF]/.test(text) ? "آخرین اخبار ایران و جهان" : "top news today";
  if (match) {
    const topic = topicClean(match?.[1] || "");
    return topic || (/[\u0600-\u06FF]/.test(text) ? "آخرین اخبار ایران و جهان" : "top news today");
  }
  // Cycle 104: verb-led freshness+news («برو ببین تازه ترین خبرها
  // چیه») — anchored patterns miss it; route to live headlines.
  if (newsAnywhere) return /[\u0600-\u06FF]/.test(text) ? "آخرین اخبار ایران و جهان" : "top news today";
  if (live) return topicClean(text) || (/[\u0600-\u06FF]/.test(text) ? "آخرین اخبار" : "latest news");
  return null;
}

// Bing HTML results parser (fallback rung when DuckDuckGo
// throttles cloud IPs): title + snippet per organic result.
export function parseBingResults(html) {
  const clean = (t) => String(t || "")
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/gi, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
  const blocks = [...String(html || "").matchAll(/<li class="b_algo"[\s\S]*?<\/li>/g)].map((m) => m[0]);
  const lines = [];
  for (const block of blocks) {
    if (lines.length >= 5) break;
    const head = block.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!head) continue;
    const title = clean(head[2]);
    const url = head[1].replace(/^\/url\?q=/, "").split("&")[0];
    const snip = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i) || block.match(/class="b_caption"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = snip ? clean(snip[1]) : "";
    if (title) lines.push(snippet ? `${title} — ${snippet}\n${url}` : `${title}\n${url}`);
  }
  return lines.length ? lines.join("\n\n") : null;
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

  // 3. Bing HTML — backup when DuckDuckGo throttles this IP range.
  try {
    const bingRes = await fetchWithTimeout(`https://www.bing.com/search?q=${encodeURIComponent(query)}&count=5`);
    if (bingRes.ok) {
      const bingResults = parseBingResults(await bingRes.text());
      if (bingResults) return rememberResult(bingResults);
    }
  } catch {}

  // 4. Wikipedia Summary Fallback (Try Persian first, then English)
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
export function buildTtsAudioUrl(text, lang = "fa", voice = "nova", apiKey = "") {
  // Cycle 53: Pollinations retired the text.pollinations.ai
  // ?model=openai-audio shape (live failure: both the Telegram
  // URL-send and the Worker byte-fetch died). TTS now lives at
  // gen.pollinations.ai/audio/{text}?voice=nova (GET). Default
  // voice "nova" (female) per operator request; "onyx" for the
  // male voice. `lang` kept for signature compatibility — the
  // model auto-detects language from the text. When the operator
  // configured POLLINATIONS_API_KEY it is appended for the
  // Worker's own fetches only; never embed it in user-visible
  // links (the pipeline's POST path prefers the Bearer header).
  const cleanText = String(text || "").replace(/^(بگو|بخوانید|بگوید|بخوان|تلفظ کن|صدا بساز|speak|say|tts)\s*[:=]?\s*/i, "").trim().slice(0, 300);
  const encoded = encodeURIComponent(cleanText);
  const v = ["nova", "onyx", "alloy", "echo", "fable", "shimmer"].includes(voice) ? voice : "nova";
  const key53 = apiKey ? `&key=${encodeURIComponent(apiKey)}` : "";
  return `https://gen.pollinations.ai/audio/${encoded}?voice=${v}${key53}`;
}

// Cycle 55: MP3 sniffing for TTS segment validation — provider
// error bodies (JSON/HTML with a 200 or a wrong content-type)
// must never be uploaded as "audio".
export function isMp3AudioBytes(bytes) {
  const b = bytes || [];
  if (b.length < 4) return false;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return true; // ID3 tag
  return b[0] === 0xff && (b[1] & 0xe0) === 0xe0; // MPEG audio frame sync
}

// Cycle 55: models sometimes "execute" TTS by printing a raw
// "/tts ..." line in their reply instead of the runtime doing
// it. Detect that leaked command (line-initial only, so plain
// mentions mid-sentence stay untouched), strip it from the
// visible text, and let the caller run real TTS on `spoken`.
export function extractLeakedTtsCommand(text) {
  return extractLeakedTtsCommandEnhanced(text);
}

// Cycle 104: a model reply that IS a bare "/fetch <url>" command
// (owner live-fire: «تازه ترین خبرها» answered with the literal
// command text). Whole-reply match only — prose mentioning a
// fetch is left untouched.
export function extractLeakedFetchCommand(text) {
  const t = String(text || "").trim();
  const m = t.match(/^\/fetch\s+(https?:\/\/[^\s]+)\s*$/i);
  return m ? { url: m[1] } : null;
}

// Cycle 127: map a parsed tool-JSON object to a vps command, or
// null when the shape is not a recognized tool call.
function mapLeakedToolJson127(p) {
  const tool = String(p.tool || "").toLowerCase();
  const op = String(p.op || "").toLowerCase();
  const args = (p.args && typeof p.args === "object") ? p.args : (p.arguments && typeof p.arguments === "object" ? p.arguments : {});
  const cmd = String(args.cmd || args.command || p.cmd || p.command || "").trim();
  const path = String(args.path || p.path || "").trim();
  if (tool === "vps" || op === "term" || op === "shell" || op === "exec") {
    if (cmd) return { op: "term", cmd: cmd.slice(0, 500) };
    if (path) return { op: "ls", path: path.slice(0, 200) };
    return null;
  }
  if (tool === "vpsfile" || op === "read") return path ? { op: "read", path: path.slice(0, 200) } : null;
  if (tool === "vpssend") return path ? { op: "send", path: path.slice(0, 200) } : null;
  if (tool === "vpsls" || op === "list" || op === "ls") return { op: "ls", path: (path || ".").slice(0, 200) || "." };
  if (tool === "vpsstatus" || tool === "doctor") return { op: "view", cmd: "/" + tool };
  if (tool === "status" || tool === "ubstatus") return { op: "view", cmd: "/" + tool };
  return null;
}

// Cycle 127: models told to act on the VPS improvise an agent
// protocol and print raw {"tool":"vps",...} JSON blobs or bare
// /vps… command lines as chat text (owner live-fire 2026-12-31:
// a wall of tool JSON in chat, nothing executed). Extract those
// leaks — balanced-JSON objects and line-initial commands only,
// prose mentions untouched — strip them from the visible reply,
// and let the caller run them through the owner-gated agent
// queue (the same trust boundary as typing /vps by hand).
export function extractLeakedVpsCommands(text) {
  const raw = String(text || "");
  if (!raw.trim()) return null;
  const commands = [];
  const spans = [];
  let i = 0;
  while (i < raw.length && spans.length < 8) {
    const start = raw.indexOf("{", i);
    if (start < 0) break;
    let depth = 0, end = -1, inStr = false, esc = false;
    for (let j = start; j < raw.length; j++) {
      const ch = raw[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === "\"") inStr = false;
        continue;
      }
      if (ch === "\"") inStr = true;
      else if (ch === "{") depth += 1;
      else if (ch === "}") { depth -= 1; if (depth === 0) { end = j; break; } }
    }
    if (end < 0) break;
    let parsed = null;
    try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch { parsed = null; }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const mapped = mapLeakedToolJson127(parsed);
      if (mapped) { commands.push(mapped); spans.push([start, end + 1]); }
    }
    i = end + 1;
  }
  const lineRe = /^(\s*)(\/vpsfile|\/vpsls|\/vpssend|\/vpsstatus|\/doctor|\/status|\/ubstatus|\/vps)(?:\s+(.*?))?\s*$/;
  let offset = 0;
  for (const line of raw.split("\n")) {
    const lineStart = offset, lineEnd = offset + line.length;
    offset = lineEnd + 1;
    if (spans.some(([s, e]) => lineStart < e && lineEnd > s)) continue;
    const m = line.match(lineRe);
    if (!m) continue;
    const verb = m[2];
    const arg = String(m[3] || "").trim().replace(/^`+|`+$/g, "").trim();
    if (verb === "/vps") { if (!arg) continue; commands.push({ op: "term", cmd: arg.slice(0, 500) }); }
    else if (verb === "/vpsfile") { if (!arg) continue; commands.push({ op: "read", path: arg.slice(0, 200) }); }
    else if (verb === "/vpssend") { if (!arg) continue; commands.push({ op: "send", path: arg.slice(0, 200) }); }
    else if (verb === "/vpsls") commands.push({ op: "ls", path: arg.slice(0, 200) || "." });
    else if (verb === "/vpsstatus" || verb === "/doctor" || verb === "/status" || verb === "/ubstatus") commands.push({ op: "view", cmd: verb });
    else continue;
    spans.push([lineStart, lineEnd]);
    if (commands.length >= 8) break;
  }
  if (!commands.length) return null;
  let cleaned = raw;
  for (const [s, e] of spans.sort((a, b) => b[0] - a[0])) {
    cleaned = cleaned.slice(0, s) + cleaned.slice(e);
  }
  cleaned = cleaned.replace(/^\s*---\s*$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return { commands, cleaned };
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
      if (key === "__proto__") return; // Cycle 126: query keys are user-controlled
      params[key] = val;
    });

    // Grey-hat risk hints (phishing-oriented; display-only heuristics).
    const riskWarnings = [];
    const hostname = parsed.hostname.toLowerCase();
    if (parsed.username || parsed.password) {
      riskWarnings.push("🔴 نام‌کاربری/گذرواژه داخل URL است — الگوی کلاسیک فیشینگ (@)");
    }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":")) {
      riskWarnings.push("⚠️ میزبان آی‌پی لفظی است، نه دامنهٔ خوانا");
    }
    if (hostname.split(".").some((label) => label.startsWith("xn--"))) {
      riskWarnings.push("⚠️ دامنه پانی‌کد (xn--) دارد؛ احتمال هوموگراف/جعل نویسه را بررسی کنید");
    }
    const SHORTENERS = ["bit.ly", "t.co", "tinyurl.com", "shorturl.at", "rb.gy", "is.gd", "cutt.ly", "rebrand.ly"];
    if (SHORTENERS.includes(hostname)) {
      riskWarnings.push("⚠️ لینک کوتاه‌شده است؛ مقصد نهایی پنهان است");
    }
    if (parsed.protocol === "http:") {
      riskWarnings.push("ℹ️ اتصال بدون رمزنگاری است (http به‌جای https)");
    }
    if (hostname.split(".").length > 3) {
      riskWarnings.push("ℹ️ زیر‌دامنه‌های زیادی دارد؛ نام برند واقعی ممکن است زیر آن‌ها پنهان باشد");
    }
    const SENSITIVE_KEYS = ["token", "secret", "password", "passwd", "api_key", "apikey", "auth", "session"];
    const sensitiveKeys = Object.keys(params).filter((k) => SENSITIVE_KEYS.includes(k.toLowerCase()));
    if (sensitiveKeys.length) {
      riskWarnings.push(`⚠️ پارامتر حساس در کوئری: ${sensitiveKeys.join(", ")} (احتمال نشت در لاگ/هیستوری)`);
    }
    if (clean.length > 200) {
      riskWarnings.push("ℹ️ URL بسیار طولانی است");
    }
    // Cycle 63: brand names hiding in subdomains, phishing-prone TLDs,
    // and raw non-Latin host characters (homoglyphs typed directly).
    const labels = hostname.split(".");
    const BRAND_LABELS = ["paypal", "apple", "google", "microsoft", "netflix", "instagram", "facebook", "amazon", "binance", "coinbase", "telegram", "whatsapp", "linkedin", "yahoo", "icloud", "steam", "roblox"];
    const suffixLen = (labels.length >= 3 && ["com", "net", "org", "co"].includes(labels[labels.length - 2]) && labels[labels.length - 1].length === 2) ? 3 : 2;
    const subLabels = labels.length > suffixLen ? labels.slice(0, -suffixLen) : [];
    const brandHit = subLabels.find((l) => BRAND_LABELS.includes(l));
    if (brandHit) {
      riskWarnings.push(`🔴 نام برند «${brandHit}» در ساب‌دامنه است؛ دامنهٔ ثبت‌شده («${labels.slice(-suffixLen).join(".")}») چیز دیگری است — الگوی کلاسیک فیشینگ`);
    }
    const RISKY_TLDS = ["zip", "mov", "xyz", "top", "club", "site", "online", "icu", "cfd", "quest", "bond", "rest"];
    const tld = labels[labels.length - 1] || "";
    if (RISKY_TLDS.includes(tld)) {
      riskWarnings.push(`ℹ️ پسوند «.${tld}» در ایمیل‌ها و لینک‌های فیشینگ پرتکرار است؛ با احتیاط بازش کنید`);
    }
    const authority = (clean.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i) || [])[1] || "";
    if (/[^\x00-\x7F]/.test(authority)) {
      riskWarnings.push("⚠️ در میزبان نویسهٔ غیرلاتین هست؛ احتمال هوموگراف (نویسهٔ مشابه لاتین) را بررسی کنید");
    }

    return {
      success: true,
      protocol: parsed.protocol,
      host: parsed.host,
      hostname: parsed.hostname,
      port: parsed.port || "(پیش‌فرض)",
      pathname: parsed.pathname,
      search: parsed.search || "(ندارد)",
      queryParams: params,
      hash: parsed.hash || "(ندارد)",
      riskWarnings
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

    const headerText = base64UrlDecode(parts[0]);
    const payloadText = base64UrlDecode(parts[1]);
    const header = JSON.parse(headerText);
    const payload = JSON.parse(payloadText);
    // Duplicate JSON keys (parser-differential smuggling): JSON.parse
    // silently keeps the last value (and a reviver never sees the
    // dup), so scan the raw text for repeated top-level object keys.
    const dupKeysOf = (jsonText) => {
      const seen = new Set();
      const dups = [];
      let depth = 0;
      let i = 0;
      const t = String(jsonText || "");
      while (i < t.length) {
        const ch = t[i];
        if (ch === '"') {
          let j = i + 1;
          let key = "";
          while (j < t.length) {
            const c = t[j];
            if (c === "\\") { key += t[j + 1] || ""; j += 2; continue; }
            if (c === '"') break;
            key += c;
            j++;
          }
          let k = j + 1;
          while (k < t.length && /\s/.test(t[k])) k++;
          if (depth === 1 && t[k] === ":") {
            if (seen.has(key)) dups.push(key);
            seen.add(key);
          }
          i = j + 1;
          continue;
        }
        if (ch === "{" || ch === "[") depth++;
        else if (ch === "}" || ch === "]") depth--;
        i++;
      }
      return dups;
    };

    let isExpired = false;
    let expDate = null;
    if (payload.exp && typeof payload.exp === "number") {
      expDate = new Date(payload.exp * 1000).toISOString();
      isExpired = Date.now() >= payload.exp * 1000;
    }

    // Grey-hat risk flags (display-only; signature is never verified here).
    const warnings = [];
    const alg = String(header.alg || "").toLowerCase();
    const KNOWN_ALGS = ["hs256", "hs384", "hs512", "rs256", "rs384", "rs512", "es256", "es384", "es512", "ps256", "ps384", "ps512", "eddsa"];
    if (alg === "none") {
      warnings.push("🔴 الگوریتم none: توکن بدون امضا است؛ هرکسی می‌تواند آن را جعل کند");
    } else if (alg && !KNOWN_ALGS.includes(alg)) {
      warnings.push(`⚠️ الگوریتم ناشناخته: ${header.alg}`);
    }
    if (typeof header.kid === "string" && /(\.\.|[/\\'"])/.test(header.kid)) {
      warnings.push("⚠️ kid مشکوک است (نشانهٔ احتمالی حملهٔ تزریق به انتخاب کلید)");
    }
    // Embedded-key injection: the token carries its own verification
    // key (or a URL to fetch it from) — a classic alg-confusion vector.
    const embeddedKeyHeaders = ["jwk", "jku", "x5u", "x5c"].filter((h) => header[h] !== undefined);
    if (embeddedKeyHeaders.length) {
      warnings.push(`🔴 هدر ${embeddedKeyHeaders.join(", ")}: توکن کلید تأیید را داخل خودش آورده یا نشانی‌اش را داده است؛ اعتبارسنج باید کلید را فقط از منبع مطمئن بگیرد (حملهٔ تزریق کلید)`);
    }
    if (typeof header.kid === "string" && /^https?:\/\//i.test(header.kid)) {
      warnings.push("🔴 ‏kid یک URL است؛ کتابخانه نباید کلید را از نشانی توکن دانلود کند");
    }
    const SENSITIVE_CLAIMS = ["password", "passwd", "secret", "client_secret", "api_key", "apikey", "private_key", "access_token", "refresh_token"];
    const sensitiveFound = Object.keys(payload).filter((k) => SENSITIVE_CLAIMS.includes(k.toLowerCase()));
    if (sensitiveFound.length) {
      warnings.push(`⚠️ ادعای حساس در پی‌لود: ${sensitiveFound.join(", ")}`);
    }
    if (!payload.exp) {
      warnings.push("⚠️ تاریخ انقضا (exp) ندارد؛ توکن عملاً همیشگی است");
    }
    if (payload.nbf && typeof payload.nbf === "number" && Date.now() < payload.nbf * 1000) {
      warnings.push("ℹ️ توکن هنوز از نظر nbf فعال نشده است");
    }
    if (header.crit) {
      warnings.push("⚠️ هدر crit دارد؛ کتابخانه‌ای که crit را درک نکند باید توکن را رد کند (RFC 7515)");
    }
    const dupKeys = [...new Set([...dupKeysOf(headerText), ...dupKeysOf(payloadText)])];
    if (dupKeys.length) {
      warnings.push(`⚠️ کلید JSON تکراری (نشانهٔ احتمالی حملهٔ parser-differential): ${dupKeys.slice(0, 4).join(", ")}`);
    }
    if (payload.exp !== undefined && typeof payload.exp !== "number") {
      warnings.push("⚠️ ادعای exp عددی نیست؛ بعضی اعتبارسنج‌ها آن را نادیده می‌گیرند");
    }
    if (typeof payload.iat === "number" && payload.iat * 1000 > Date.now() + 300000) {
      warnings.push("⚠️ ‏iat در آینده است (ناهمگامی ساعت یا توکن دست‌ساز)");
    }
    const lifetimeSeconds = (typeof payload.iat === "number" && typeof payload.exp === "number")
      ? payload.exp - payload.iat
      : null;
    if (lifetimeSeconds != null && lifetimeSeconds > 86400) {
      warnings.push(`⚠️ طول عمر توکن ${(lifetimeSeconds / 86400).toFixed(1)} روز است؛ عمر کوتاه‌تر امن‌تر است`);
    }
    if (typeof payload.nbf === "number" && typeof payload.exp === "number" && payload.nbf > payload.exp) {
      warnings.push("⚠️ ‏nbf بعد از exp است؛ این توکن عملاً هیچ‌وقت معتبر نیست");
    }

    const claims = {
      iss: typeof payload.iss === "string" ? payload.iss : null,
      aud: Array.isArray(payload.aud) ? payload.aud.join(", ").slice(0, 120) : (payload.aud ?? null),
      sub: payload.sub ?? null,
      lifetimeSeconds,
    };

    return {
      success: true,
      header,
      payload,
      algorithm: header.alg || "نامشخص",
      type: header.typ || "JWT",
      isExpired,
      expDate,
      issuedAt: payload.iat ? new Date(payload.iat * 1000).toISOString() : null,
      claims,
      warnings
    };
  } catch {
    // Generic message: engine parse errors can echo payload snippets.
    return { success: false, error: "توکن قابل بازگشایی نیست (بیس۶۴ یا JSON نامعتبر است)." };
  }
}

/**
 * HTTP security-header analysis (OWASP Secure Headers methodology).
 * Pure function over a lowercase header map from fetchPublicHeaders.
 * Returns graded findings; no network here.
 */
export function analyzeSecurityHeaders(headers = {}, finalUrl = "", cookies = []) {
  const issues = [];
  const good = [];
  let score = 100;
  const deduct = (n) => { score -= n; };
  let isHttps = false;
  try { isHttps = new URL(finalUrl).protocol === "https:"; } catch {}

  // HSTS (meaningful on HTTPS only; browsers ignore it over HTTP)
  const hsts = headers["strict-transport-security"];
  if (isHttps) {
    if (!hsts) { issues.push("🔴 هدر HSTS وجود ندارد (Strict-Transport-Security)"); deduct(15); }
    else {
      const m = /max-age=(\d+)/i.exec(hsts);
      const maxAge = m ? Number(m[1]) : 0;
      if (maxAge >= 31536000) { good.push(`✅ HSTS با max-age=${maxAge}`); if (/includesubdomains/i.test(hsts)) good.push("✅ HSTS شامل زیر‌دامنه‌ها (includeSubDomains)"); }
      else { issues.push(`⚠️ HSTS ضعیف است (max-age=${maxAge}؛ دست‌کم 31536000 توصیه می‌شود)`); deduct(8); }
    }
  } else if (hsts) {
    issues.push("ℹ️ HSTS روی HTTP نادیده گرفته می‌شود؛ سایت باید HTTPS باشد");
  }

  // CSP (a Report-Only policy is present but not enforcing — note it)
  const csp = headers["content-security-policy"];
  const cspReportOnly = headers["content-security-policy-report-only"];
  if (!csp && cspReportOnly) { issues.push("⚠️ CSP فقط Report-Only است؛ هنوز چیزی را مسدود نمی‌کند"); deduct(8); }
  else if (!csp) { issues.push("🔴 هدر CSP وجود ندارد (Content-Security-Policy)"); deduct(15); }
  else {
    good.push("✅ هدر CSP تنظیم شده است");
    if (/(default-src|script-src|object-src|connect-src|img-src|font-src|style-src)\s[^;]*\*/.test(csp)) { issues.push("⚠️ CSP با wildcard (*) عملاً باز است؛ سیاست محدودکننده بنویسید"); deduct(6); }
    if (/unsafe-inline/i.test(csp) && /script-src/i.test(csp)) { issues.push("⚠️ CSP شامل 'unsafe-inline' برای اسکریپت است (حفاظت XSS ضعیف می‌شود)"); deduct(6); }
    if (/unsafe-eval/i.test(csp)) { issues.push("⚠️ CSP شامل 'unsafe-eval' است"); deduct(4); }
    if (!/frame-ancestors/i.test(csp)) { issues.push("ℹ️ CSP فاقد frame-ancestors است (کلیک‌جکینگ فقط با X-Frame-Options پوشش دارد)"); deduct(2); }
  }

  // X-Content-Type-Options
  if ((headers["x-content-type-options"] || "").toLowerCase().includes("nosniff")) good.push("✅ ‏X-Content-Type-Options: nosniff");
  else { issues.push("⚠️ هدر X-Content-Type-Options: nosniff وجود ندارد"); deduct(8); }

  // Clickjacking: CSP frame-ancestors supersedes XFO; ALLOW-FROM is obsolete.
  const xfo = (headers["x-frame-options"] || "").toUpperCase();
  if (xfo === "DENY" || xfo === "SAMEORIGIN") good.push(`✅ ‏X-Frame-Options: ${xfo}`);
  else if (/ALLOW-FROM/i.test(xfo)) { issues.push("⚠️ ‏X-Frame-Options: ALLOW-FROM منسوخ است و مرورگرها نادیده‌اش می‌گیرند؛ از frame-ancestors در CSP استفاده کنید"); deduct(6); }
  else if (!csp || !/frame-ancestors/i.test(csp)) { issues.push("⚠️ محافظ کلیک‌جکینگ وجود ندارد (X-Frame-Options یا CSP frame-ancestors)"); deduct(8); }

  // Referrer-Policy
  const rp = (headers["referrer-policy"] || "").toLowerCase();
  if (!rp) { issues.push("⚠️ هدر Referrer-Policy وجود ندارد (به پیش‌فرض مرورگر تکیه شده)"); deduct(4); }
  else if (rp.includes("unsafe-url")) { issues.push("🔴 ‏Referrer-Policy: unsafe-url کل مسیر و کوئری را نشت می‌دهد"); deduct(10); }
  else good.push(`✅ ‏Referrer-Policy: ${rp}`);

  // Permissions-Policy
  if (headers["permissions-policy"]) good.push("✅ ‏Permissions-Policy تنظیم شده است");
  else { issues.push("ℹ️ هدر Permissions-Policy وجود ندارد (دسترسی دوربین/میکروفون/موقعیت به‌طور پیش‌فرض باز است)"); deduct(3); }

  // Cross-Origin-Opener-Policy (XS-Leaks / window.opener attacks)
  const coop = (headers["cross-origin-opener-policy"] || "").toLowerCase();
  if (coop.includes("same-origin")) good.push("✅ ‏Cross-Origin-Opener-Policy: same-origin");
  else if (!coop) { issues.push("ℹ️ هدر Cross-Origin-Opener-Policy وجود ندارد"); deduct(2); }

  // X-XSS-Protection legacy
  const xxp = headers["x-xss-protection"] || "";
  if (/^1\s*;/.test(xxp.trim())) { issues.push("⚠️ ‏X-XSS-Protection قدیمی با mode=block فعال است؛ OWASP توصیه می‌کند 0 باشد یا حذف شود"); deduct(4); }

  // Deprecated headers (OWASP: remove them)
  if (headers["public-key-pins"]) { issues.push("🔴 هدر Public-Key-Pins ‏(HPKP) منسوخ و خطرناک است؛ پیکربندی غلط می‌تواند سایت را برای همه قفل کند. حذفش کنید"); deduct(8); }
  if (headers["expect-ct"]) { issues.push("ℹ️ هدر Expect-CT منسوخ شده است؛ حذفش کنید"); deduct(2); }
  if (headers["feature-policy"] && !headers["permissions-policy"]) { issues.push("ℹ️ ‏Feature-Policy منسوخ است؛ به Permissions-Policy مهاجرت کنید"); deduct(2); }

  // Cookies flags
  for (const cookie of cookies || []) {
    const name = String(cookie).split("=")[0].trim().slice(0, 40);
    const flags = [];
    if (!/;\s*secure\b/i.test(cookie) && isHttps) flags.push("Secure");
    if (!/;\s*httponly\b/i.test(cookie)) flags.push("HttpOnly");
    if (!/;\s*samesite\s*=/i.test(cookie)) flags.push("SameSite");
    if (flags.length) { issues.push(`⚠️ کوکی «${name}» فاقد: ${flags.join("، ")}`); deduct(3); }
  }

  // Technology leakage (informational)
  if (headers["server"]) issues.push(`ℹ️ هدر Server فناوری را لو می‌دهد: ${String(headers["server"]).slice(0, 60)}`);
  if (headers["x-powered-by"]) issues.push(`ℹ️ هدر X-Powered-By فناوری را لو می‌دهد: ${String(headers["x-powered-by"]).slice(0, 60)}`);

  const grade = score >= 90 ? "A" : score >= 75 ? "B" : score >= 55 ? "C" : score >= 35 ? "D" : "F";
  return { success: true, score: Math.max(0, score), grade, good, issues, isHttps };
}

/**
 * Set-Cookie deep audit (OWASP Session Management Cheat Sheet).
 * Pure function over raw Set-Cookie strings from fetchPublicHeaders.
 * Cookie VALUES are never returned — only name, value length and the
 * security attributes (Secure/HttpOnly/SameSite/prefix rules).
 */
const SESSION_COOKIE_RE = /sess|sid|auth|token|jwt|session|login|jsessionid|phpsessid|connect\.sid/i;

function parseSetCookie(raw) {
  const parts = String(raw || "").split(";");
  const first = parts[0] || "";
  const eq = first.indexOf("=");
  const name = (eq === -1 ? first : first.slice(0, eq)).trim().slice(0, 64);
  const valueLen = eq === -1 ? 0 : first.slice(eq + 1).trim().length;
  const attrs = {};
  for (const part of parts.slice(1)) {
    const p = part.trim();
    if (!p) continue;
    const pEq = p.indexOf("=");
    if (pEq === -1) attrs[p.toLowerCase()] = true;
    else attrs[p.slice(0, pEq).trim().toLowerCase()] = p.slice(pEq + 1).trim().slice(0, 80);
  }
  return {
    name,
    valueLength: valueLen,
    secure: attrs.secure === true,
    httpOnly: attrs.httponly === true,
    sameSite: typeof attrs.samesite === "string" ? attrs.samesite : null,
    path: typeof attrs.path === "string" ? attrs.path : null,
    hasDomain: typeof attrs.domain === "string" && attrs.domain !== "",
    persistent: attrs["max-age"] !== undefined || attrs.expires !== undefined,
    partitioned: attrs.partitioned === true,
  };
}

export function analyzeCookies(cookies = [], finalUrl = "") {
  let isHttps = false;
  try { isHttps = new URL(finalUrl).protocol === "https:"; } catch {}
  const list = (cookies || []).slice(0, 30).map(parseSetCookie);
  const issues = [];
  const good = [];
  let score = 100;

  for (const c of list) {
    const cIssues = [];
    const sessionish = SESSION_COOKIE_RE.test(c.name);
    if (isHttps && !c.secure) { cIssues.push("Secure ندارد (روی HTTPS باید باشد)"); score -= sessionish ? 10 : 6; }
    if (!c.httpOnly) {
      cIssues.push(sessionish ? "HttpOnly ندارد؛ اسکریپت صفحه می‌تواند آن را بخواند (سرقت سشن با XSS)" : "HttpOnly ندارد");
      score -= sessionish ? 8 : 3;
    }
    if (!c.sameSite) { cIssues.push("SameSite ندارد"); score -= 4; }
    else if (/^none$/i.test(c.sameSite)) {
      if (!c.secure) { cIssues.push("‏SameSite=None بدون Secure است (مرورگر رد می‌کند)"); score -= 8; }
      else cIssues.push("‏SameSite=None: در درخواست‌های بین‌سایتی هم ارسال می‌شود؛ با CSRF احتیاط");
    }
    if (c.name.startsWith("__Host-")) {
      if (!c.secure || c.path !== "/" || c.hasDomain) {
        cIssues.push("قوانین __Host- نقض شده: Secure + ‏Path=/ + بدون Domain الزامی است");
        score -= 8;
      } else good.push(`✅ کوکی «${c.name}» با پیشوند __Host- درست ست شده`);
    } else if (c.name.startsWith("__Secure-") && !c.secure) {
      cIssues.push("پیشوند __Secure- دارد ولی Secure نیست");
      score -= 6;
    }
    if (c.hasDomain) { cIssues.push("ویژگی Domain صریح دارد؛ روی زیر‌دامنه‌ها هم اثر می‌گذارد"); score -= 2; }
    if (c.valueLength === 0) cIssues.push("مقدار خالی دارد (حذف‌شده یا placeholder)");
    Object.assign(c, { sessionish, issues: cIssues });
    for (const text of cIssues) issues.push(`🍪 «${c.name}»: ${text}`);
  }

  if (!list.length) issues.push("هیچ کوکی Set-Cookie در پاسخ این نشانی نبود");
  score = Math.max(0, score);
  const grade = score >= 90 ? "A" : score >= 75 ? "B" : score >= 55 ? "C" : score >= 35 ? "D" : "F";
  return { success: true, isHttps, total: list.length, cookies: list, good, issues, score, grade };
}

/**
 * DNS security posture analysis (SPF/DMARC/CAA/DNSSEC + dangling-CNAME
 * takeover hints) over DoH answers. Pure: input is record strings
 * grouped by type plus resolver metadata; no network here.
 */
const DNS_TAKEOVER_SUFFIXES = ["github.io", "herokuapp.com", "s3.amazonaws.com", "azurewebsites.net", "tumblr.com", "ghost.io", "surge.sh", "netlify.app", "gitlab.io", "wpengine.com"];

export function analyzeDnsRecords(domain, records = {}, meta = {}) {
  const d = String(domain || "").trim().toLowerCase().replace(/\.$/, "");
  const get = (t) => (Array.isArray(records?.[t]) ? records[t].map((v) => String(v)) : []);
  const issues = [];
  const good = [];
  let score = 100;
  const cap = (arr, n) => arr.slice(0, n).map((v) => v.slice(0, 80));

  const aRecs = get("A");
  const aaaaRecs = get("AAAA");
  const mxRecs = get("MX");
  // DoH returns TXT/DMARC character-strings quoted; strip outer quotes.
  const unquote = (arr) => arr.map((t) => String(t).trim().replace(/^"+|"+$/g, ""));
  const txtRecs = unquote(get("TXT"));
  const caaRecs = get("CAA");
  const dmarcRecs = unquote(get("DMARC"));
  const cnameRecs = get("CNAME");
  const cnameTarget = cnameRecs[0] ? cnameRecs[0].trim().replace(/\.$/, "").toLowerCase() : null;

  if (!aRecs.length && !aaaaRecs.length && !cnameTarget) {
    issues.push("🔴 رکورد A یا AAAA ندارد؛ دامنه به سرویسی اشاره نمی‌کند");
    score -= 12;
  } else if (cnameTarget) {
    const dangling = DNS_TAKEOVER_SUFFIXES.find((s) => cnameTarget === s || cnameTarget.endsWith("." + s));
    if (dangling) {
      issues.push(`🔴 CNAME به «${cnameTarget}» است (سرویس ‎${dangling}‎)؛ اگر مقصد claim نشده باشد، تصاحب ساب‌دامین (dangling CNAME takeover) ممکن است — وضعیت مقصد را بررسی کنید`);
      score -= 10;
    } else {
      good.push(`✅ دامنه با CNAME به «${cnameTarget}» اشاره می‌کند`);
    }
  } else {
    good.push(`✅ رکورد آدرس دارد (${aRecs.length} تا A، ${aaaaRecs.length} تا AAAA)`);
  }

  if (!mxRecs.length) {
    issues.push("ℹ️ رکورد MX ندارد؛ این دامنه ایمیل ورودی نمی‌گیرد (اگر نباید بگیرد، طبیعی است)");
  } else {
    good.push(`✅ رکورد MX دارد (${mxRecs.length} رکورد)`);
  }

  const spfRecs = txtRecs.filter((t) => /^v=spf1\b/i.test(t.trim()));
  let spfStrength = "missing";
  if (!spfRecs.length) {
    issues.push("⚠️ رکورد SPF ندارد؛ هر سرویسی می‌تواند از نام دامنهٔ شما ایمیل جعل کند");
    score -= 6;
  } else if (spfRecs.length > 1) {
    spfStrength = "multiple";
    issues.push("🔴 چند رکورد SPF دارد؛ طبق RFC 7208 نامعتبر است و گیرنده‌ها آن را نمی‌پذیرند");
    score -= 8;
  } else {
    const spf = spfRecs[0];
    if (/-all\b/.test(spf)) { spfStrength = "strict"; good.push("✅ ‏SPF سخت‌گیرانه (-all) دارد"); }
    else if (/~\s*all\b/.test(spf)) { spfStrength = "soft"; issues.push("⚠️ ‏SPF با ‎~all‎ (softfail) است؛ بهتر است به ‎-all‎ مهاجرت کنید"); score -= 4; }
    else if (/\?\s*all\b/.test(spf)) { spfStrength = "neutral"; issues.push("⚠️ ‏SPF با ‎?all‎ (neutral) عملاً کنترل نمی‌کند"); score -= 5; }
    else if (/\+all\b/.test(spf) || /(^|\s)all\b/.test(spf)) { spfStrength = "pass"; issues.push("🔴 ‏SPF با ‎+all‎/‎all‎ یعنی هر فرستنده‌ای مجاز است؛ عملاً بدون حفاظت"); score -= 8; }
    else { spfStrength = "partial"; issues.push("ℹ️ ‏SPF دارد ولی ‎all‎ پایانی مشخص نیست؛ گیرنده پیش‌فرض را neutral می‌بیند"); score -= 3; }
  }

  let dmarcPolicy = "missing";
  if (!dmarcRecs.length) {
    if (mxRecs.length || spfRecs.length) {
      issues.push("⚠️ رکورد DMARC ندارد؛ بدون آن، جعل ایمیل از دامنهٔ شما قابل گزارش/رد نیست");
      score -= 5;
    } else {
      issues.push("ℹ️ رکورد DMARC ندارد (دامنه ایمیل ندارد؛ برای برند فعال بهتر است p=reject بگذارید)");
    }
  } else {
    const dmarc = dmarcRecs.find((t) => /^v=DMARC1\b/i.test(t.trim())) || dmarcRecs[0];
    const pMatch = /p\s*=\s*(none|quarantine|reject)/i.exec(dmarc);
    dmarcPolicy = pMatch ? pMatch[1].toLowerCase() : "missing";
    if (dmarcPolicy === "reject") good.push("✅ ‏DMARC با سیاست reject دارد (ایمیل جعلی رد می‌شود)");
    else if (dmarcPolicy === "quarantine") { issues.push("⚠️ ‏DMARC روی quarantine است؛ برای دامنهٔ بالغ reject سخت‌گیرانه‌تر است"); score -= 3; }
    else if (dmarcPolicy === "none") { issues.push("🔴 ‏DMARC روی none (فقط مانیتورینگ) است؛ چیزی را رد نمی‌کند"); score -= 6; }
    else issues.push("⚠️ رکورد DMARC قابل‌خواندن نیست (بدون p= معتبر)");
  }

  const hasCaa = caaRecs.length > 0;
  if (hasCaa) good.push(`✅ رکورد CAA دارد (${caaRecs.length} رکورد؛ صدور گواهی محدود است)`);
  else issues.push("ℹ️ رکورد CAA ندارد؛ هر CA معتبری می‌تواند برای دامنه گواهی صادر کند");

  const dnssecAd = meta && meta.ad === true ? true : meta && meta.ad === false ? false : null;
  if (dnssecAd === true) good.push("✅ پاسخ DNSSEC معتبر است (پرچم AD)");
  else issues.push("ℹ️ پرچم AD (اعتبارسنجی DNSSEC) در پاسخ ریزالور دیده نشد");

  score = Math.max(0, score);
  const grade = score >= 90 ? "A" : score >= 75 ? "B" : score >= 55 ? "C" : score >= 35 ? "D" : "F";
  return {
    success: true,
    domain: d,
    score,
    grade,
    good,
    issues,
    summary: {
      aCount: aRecs.length,
      aaaaCount: aaaaRecs.length,
      mxCount: mxRecs.length,
      hasSpf: spfRecs.length > 0,
      spfStrength,
      dmarcPolicy,
      hasCaa,
      dnssecAd,
      cnameTarget,
    },
    records: {
      A: cap(aRecs, 4),
      AAAA: cap(aaaaRecs, 4),
      MX: cap(mxRecs, 5),
      CNAME: cap(cnameRecs, 2),
      TXT: cap(txtRecs, 6),
      CAA: cap(caaRecs, 4),
      DMARC: cap(dmarcRecs, 2),
    },
  };
}

const COMMON_PASSWORDS = new Set([
  "123456", "123456789", "12345", "12345678", "1234567", "1234567890", "qwerty", "abc123",
  "password", "password1", "111111", "123123", "admin", "iloveyou", "000000", "654321",
  "football", "monkey", "dragon", "master", "sunshine", "princess", "welcome", "shadow",
  "superman", "michael", "ninja", "mustang", "qwerty123", "1q2w3e4r", "123qwe", "test",
  "guest", "user", "root", "aaaaaa", "abc1234", "letmein", "login", "secret", "iran",
  "tehran", "persia", "salam", "mihan", "alireza", "mohammad", "fatemeh", "zahra", "0912", "1234",
  // Tier-2 (Cycle 63): rockyou-classic head + frequent names/brands.
  "qwertyuiop", "asdfghjkl", "zxcvbnm", "11111111", "123123123", "112233", "121212",
  "123321", "888888", "666666", "7777777", "999999", "00000000", "123000",
  "qazwsx", "zxcvbn", "asdfasdf", "qweasd", "1qaz2wsx", "123qweasd", "qwe123456",
  "abcdef", "abcdefgh", "iloveyou1", "password123", "admin123", "welcome1",
  "login123", "passw0rd", "changeme", "default", "root123", "pass123",
  "hello123", "secret1", "soccer", "hockey", "killer", "george", "charlie",
  "thomas", "jordan", "hunter", "ranger", "buster", "cookie", "pepper",
  "ginger", "marlboro", "diamond", "golden", "silver", "copper", "ferrari",
  "harley", "dakota", "dallas", "austin", "summer", "winter", "computer",
  "internet", "samsung", "michelle", "jessica", "andrew", "joshua",
  "matthew", "robert", "daniel", "holly", "samantha", "ashley", "bailey",
  "peanut", "jennifer", "elizabeth", "richard", "charles", "maryam",
  "hossein", "mehdi", "reza", "sara", "parsa", "arman", "saman", "hassan",
  "abbas", "akbar", "gholam", "maryam123"
]);

function formatCrackTime(seconds) {
  if (!Number.isFinite(seconds)) return "عملاً ابدی";
  if (seconds < 1) return "لحظه‌ای";
  if (seconds < 60) return `${Math.round(seconds)} ثانیه`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} دقیقه`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} ساعت`;
  if (seconds < 31557600) return `${Math.round(seconds / 86400)} روز`;
  const years = seconds / 31557600;
  if (years < 1000) return `${Math.round(years)} سال`;
  if (years < 1e6) return `${Math.round(years).toLocaleString("en-US")} سال`;
  return `${(years / 1e6).toFixed(1)} میلیون سال`;
}

/**
 * Password strength audit — lightweight zxcvbn-inspired estimator:
 * pool-size entropy minus pattern penalties (common list incl. leet
 * normalization, repeat runs, sequences, keyboard walks, years).
 * NEVER returns or echoes the password itself.
 */
export function auditPassword(rawPassword) {
  const password = String(rawPassword ?? "").slice(0, 128);
  const length = password.length;
  if (!length) return { success: false, error: "گذرواژه‌ای داده نشد." };

  let pool = 0;
  const classes = [];
  if (/[a-z]/.test(password)) { pool += 26; classes.push("حروف کوچک"); }
  if (/[A-Z]/.test(password)) { pool += 26; classes.push("حروف بزرگ"); }
  if (/\d/.test(password)) { pool += 10; classes.push("عدد"); }
  if (/[^A-Za-z0-9]/.test(password)) { pool += 33; classes.push("نماد/غیر ASCII"); }
  const poolBits = length * Math.log2(Math.max(pool, 1));

  const feedback = [];
  let penalty = 0;
  const lower = password.toLowerCase();
  const leet = lower.replace(/@/g, "a").replace(/0/g, "o").replace(/[1!|]/g, "i").replace(/3/g, "e").replace(/\$/g, "s").replace(/5/g, "s").replace(/7/g, "t").replace(/4/g, "a");
  let isCommon = COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(leet);
  if (isCommon) { feedback.push("🔴 این گذرواژه در فهرست پرکاربردهاست؛ در حملات فرهنگ لغتی اول امتحان می‌شود"); penalty = Math.max(penalty, 40); }
  else {
    // A common word hiding behind glued digits/symbols ("Password2024!")
    // is still the first dictionary guess — strip the edges and re-check.
    const cores = [lower, leet].map((s) => s.replace(/^[^a-z]+/, "").replace(/[^a-z]+$/, ""));
    if (cores.some((core) => core.length >= 5 && COMMON_PASSWORDS.has(core))) {
      isCommon = true;
      penalty = Math.max(penalty, 30);
      feedback.push("🔴 واژهٔ اصلی یک گذرواژهٔ پرکاربرد است؛ چسباندن عدد/نماد آن را امن نمی‌کند");
    }
  }

  const repeatRuns = password.match(/(.)\1{2,}/g) || [];
  if (repeatRuns.length) { penalty += repeatRuns.length * 4; feedback.push(`⚠️ تکرار پشت‌سرهم دارد (${repeatRuns.length} مورد)`); }
  if (/(.)\1{5,}/.test(password)) feedback.push("⚠️ یک نویسه چند بار پیاپی تکرار شده است");

  const sequences = password.match(/0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|defg|efgh|fghi|ghij|hijk|ijkl|jklm|klmn|lmno|mnop|nopq|opqr|pqrs|qrst|rstu|stuv|tuvw|uvwx|vwxy|wxyz|9876|8765|7654|6543|5432|4321|zyxw|yxwv|xwvu|wvut|vuts|utsr|tsrq|srqp|rqpo|qpon|ponm|onml|nmlk|mlkj|lkji|kjih|jihg|ihgf|hgfe|gfed|fedc|edcb|dcba/i) || [];
  if (sequences.length) { penalty += sequences.length * 5; feedback.push("⚠️ دنبالهٔ ترتیبی دارد (مثل 1234 یا abcd)"); }

  if (/(.{3,})\1/.test(lower)) { penalty += 6; feedback.push("⚠️ یک قطعهٔ چندنویسه‌ای تکرار شده است (abcabc… الگوی قابل حدس)"); }

  const walkBases = ["qwerty", "asdfgh", "zxcvbn", "qazwsx", "1qaz2wsx", "qwe123", "123qwe", "asdf123", "12345", "abcde", "qwertyuiop", "asdfghjkl", "zxcvbnm", "1234567890"];
  const walks = [...walkBases, ...walkBases.map((w) => [...w].reverse().join(""))];
  const foundWalks = walks.filter((w) => w.length >= 5 && (lower.includes(w) || leet.includes(w)));
  if (foundWalks.length) { penalty += 8; feedback.push("⚠️ روی صفحه‌کلید راه رفته است (qwerty/asdf…)"); }

  const dateRun = /\d{8}/.test(password);
  if (/(19|20)\d{2}/.test(password)) { penalty += 3; if (!dateRun) feedback.push("ℹ️ سال چهاررقمی دارد؛ الگوی پرتکرار در گذرواژه‌های انسانی"); }
  if (dateRun) { penalty += 6; feedback.push("⚠️ رشتهٔ ۸ رقمی دارد؛ الگوی تاریخ (روز/ماه/سال) پرتکرارترین حدس انسانی است"); }
  if (length < 8) { penalty += (8 - length) * 5; feedback.push("🔴 کوتاه‌تر از ۸ نویسه است؛ طول مهم‌ترین عامل است (NIST: دست‌کم ۱۵ برای تک‌عاملی)"); }
  else if (length < 12) feedback.push("⚠️ کوتاه است؛ NIST برای گذرواژهٔ تنها دست‌کم ۱۵ نویسه توصیه می‌کند");
  if (classes.length === 1) feedback.push("⚠️ فقط یک گروه نویسه دارد");

  // Floor at 2 bits: even a dictionary password is not literally
  // zero-entropy, and "0 bit" reads as a display bug.
  const adjustedBits = Math.max(2, Math.min(poolBits - penalty, poolBits));
  const guesses = Math.pow(2, adjustedBits) / 2;
  let score = guesses < 1e3 ? 0 : guesses < 1e6 ? 1 : guesses < 1e8 ? 2 : guesses < 1e10 ? 3 : 4;
  // Short passwords cannot reach the top tiers on pool size alone.
  if (length < 8 && score > 1) score = 1;
  else if (length < 12 && score > 2) score = 2;
  const scoreLabels = ["🔴 بسیار ضعیف", "🟠 ضعیف", "🟡 متوسط", "🟢 خوب", "🟢 بسیار قوی"];

  return {
    success: true,
    length,
    classes,
    pool,
    poolBits: Math.round(poolBits),
    adjustedBits: Math.round(adjustedBits),
    isCommon,
    score,
    scoreLabel: scoreLabels[score],
    crackTimes: {
      onlineThrottled: formatCrackTime(guesses / (100 / 3600)),
      offlineSlowHash: formatCrackTime(guesses / 1e4),
      offlineFastHash: formatCrackTime(guesses / 1e10),
    },
    feedback,
  };
}

/**
 * Hash-format identification from shape (hashcat-style heuristics).
 * Identification is a shortlist, never proof: raw hex lengths are
 * ambiguous (32-hex is MD5 *or* NTLM; provenance decides).
 */
export function identifyHash(raw) {
  let input = String(raw ?? "").trim();
  if (!input) return { success: false, error: "هشی داده نشد." };
  const candidates = [];
  const push = (name, note, hashcatMode) => candidates.push({ name, note, hashcatMode });

  // Dump formats whose colons are part of the format itself must be
  // recognized BEFORE the user:-prefix peel below (NetNTLMv2 has 4).
  const kerb = /^\$krb5(tgs|pa|asrep)\$(17|18|23)\$/i.exec(input);
  if (kerb) {
    const kind = kerb[1].toLowerCase();
    if (kind === "tgs") push("Kerberos TGS (Kerberoast)", kerb[2] === "23" ? "RC4-HMAC؛ hashcat -m 19600؛ بلیت سرویس قابل اسپری است" : "بلیت TGS کرberos با رمزنگاری متفاوت", kerb[2] === "23" ? 19600 : null);
    else if (kind === "pa") push("Kerberos AS-REP", "روستینگ AS-REP؛ hashcat -m 19800", 19800);
    else push("Kerberos AS-REP (بدون پیش‌احراز هویت)", "حساب‌هایی که pre-auth ندارند؛ hashcat -m 18200", 18200);
    return { success: true, inputLength: input.length, peeled: false, candidates };
  }
  if (/^[^:]+::[^:]*:[0-9a-fA-F]{16}:[0-9a-fA-F]{32}:[0-9a-fA-F]{32,}$/i.test(input)) {
    push("NetNTLMv2 (چلنج دامپ اعتبارنامه ویندوز)", "قالب user::domain:challenge:response:blob؛ hashcat -m 5600", 5600);
    return { success: true, inputLength: input.length, peeled: false, candidates };
  }

  if (/^[^:]+::[^:]*:[0-9a-fA-F]{32}:[0-9a-fA-F]{32}:[0-9a-fA-F]{16}$/i.test(input) || /^\$NetNTLM\$/i.test(input)) {
    push("NetNTLMv1 (دامپ اعتبارنامه قدیمی ویندوز)", "قالب user::domain:LM:NT:challenge یا ‎$NetNTLM$‎؛ hashcat -m 5500؛ نسخهٔ ۱ در برابر Kerberos/NTLMv2 ضعیف‌تر است", 5500);
    return { success: true, inputLength: input.length, peeled: false, candidates };
  }
  if (/^\$?WPA[*\$]01[*\$][0-9a-fA-F]{32}[*\$][0-9a-fA-F]{12}[*\$][0-9a-fA-F]{12}[*\$]/i.test(input)) {
    push("WPA PMKID (hc22000)", "از هندشیک بدون کلاینت؛ hashcat -m 22000 و ‎--potfile‎ جدا نگه دارید", 22000);
    return { success: true, inputLength: input.length, peeled: false, candidates };
  }
  if (/^\$?WPA[*\$]02[*\$][0-9a-fA-F]{32}[*\$][0-9a-fA-F]+[*\$][0-9a-fA-F]{12}[*\$][0-9a-fA-F]{12}[*\$]/i.test(input)) {
    push("WPA EAPOL (hc22000)", "هندشیک EAPOL؛ hashcat -m 22000", 22000);
    return { success: true, inputLength: input.length, peeled: false, candidates };
  }
  const ldapVar = /^\{(SSHA256|SSHA512|SMD5)\}/i.exec(input);
  if (ldapVar) {
    push(`LDAP {${ldapVar[1].toUpperCase()}}`, "قالب OpenLDAP با نمک؛ از روی رشته به‌تنهایی حالت hashcat را قطعی نکنید", null);
    return { success: true, inputLength: input.length, peeled: false, candidates };
  }

  // Convenience: peel a "user:" prefix from dump-style lines.
  let peeled = false;
  if (!input.startsWith("$") && input.includes(":")) {
    const suffix = input.slice(input.lastIndexOf(":") + 1).trim();
    if (suffix && /^[0-9a-fA-F$]/.test(suffix)) { input = suffix; peeled = true; }
  }

  const bcryptCost = /^\$2[aby]\$(\d{2})\$/.exec(input);
  if (bcryptCost) {
    push("bcrypt", `عامل هزینه (cost) برابر ${bcryptCost[1]} است؛ هش کند و نمک‌دار — انتخاب درست برای گذرواژه`, 3200);
  } else if (/^\$argon2(id|i|d)\$/.test(input)) {
    push("Argon2", "حافظه‌سخت (memory-hard)؛ استاندارد مدرن ذخیرهٔ گذرواژه", 34000);
  } else if (/^\$6\$/.test(input)) {
    push("sha512crypt", "فرمت /etc/shadow لینوکس", 1800);
  } else if (/^\$5\$/.test(input)) {
    push("sha256crypt", "فرمت Unix crypt", 7400);
  } else if (/^\$apr1\$/.test(input)) {
    push("Apache APR1-MD5", "فرمت htpasswd آپاچی", 1600);
  } else if (/^\$1\$/.test(input)) {
    push("md5crypt", "فرمت قدیمی Unix", 500);
  } else if (/^\$[PH]\$/.test(input)) {
    push("phpass", "هش وردپرس/phpBB", 400);
  } else if (/^\$y\$/.test(input)) {
    push("yescrypt", "پیش‌فرض توزیع‌های جدید لینوکس", null);
  } else if (/^\$scrypt\$|^SCRYPT:/i.test(input)) {
    push("scrypt", "حافظه‌سخت", 8900);
  } else if (/pbkdf2[-_]/i.test(input)) {
    push("PBKDF2", "استخراج کلید تکراری (Django/passlib)", 10000);
  } else if (/^\*[0-9A-F]{40}$/.test(input)) {
    push("MySQL 4.1+ double SHA-1", "ستاره در ابتدا قالب MySQL قبیلی است", 300);
  } else if (/^\{SSHA\}/i.test(input)) {
    push("LDAP SSHA", "SHA-1 نمک‌دار LDAP", null);
  } else if (/^\{SHA\}/i.test(input)) {
    push("LDAP SHA", "SHA-1 بی‌نمک LDAP", 101);
  } else if (/^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/.test(input)) {
    push("ULID (احتمالی)", "شناسهٔ زمانی ۲۶ نویسه‌ای Crockford base32؛ هش نیست (با ULID واقعی اشتباه نشود)", null);
  } else if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input)) {
    const uuidVersion = input[14] || "";
    push("UUID", ["1", "2", "3", "4", "5"].includes(uuidVersion) ? `شناسه است، هش نیست (نسخهٔ ${uuidVersion} از رقم نسخه خوانده می‌شود)` : "شناسه است، هش نیست", null);
  } else if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(input)) {
    push("JWT (احتمالی)", "سه‌قسمتی و بیس۶۴‌وب است؛ با دستور /jwt بازش کنید", null);
  } else if (/^[0-9a-fA-F]+$/.test(input)) {
    const len = input.length;
    const hexMap = {
      8: [["CRC32 / checksum‏ی ۳۲بیتی", "نام قطعیت پایین؛ ممکن است پیشوند هش بریده‌شده باشد", null]],
      32: [["MD5", "یا NTLM — از روی رشته قابل‌تمایز نیست؛ منشأ (وب‌اپ در برابر SAM ویندوز) تعیین می‌کند", 0], ["NTLM", "اگر از دامپ ویندوزی آمده، این گزینه محتمل‌تر است", 1000]],
      40: [["SHA-1", "", 100], ["MySQL 4.1+ (SHA1(SHA1(password)))", "بدون ستارهٔ ابتدایی؛ اگر از دیتابیس MySQL آمده این گزینه محتمل است", 300]],
      56: [["SHA-224", "یا SHA3-224", null]],
      64: [["SHA-256", "یا SHA3-256/Keccak-256/BLAKE2s — طول یکسان دارند", 1400]],
      96: [["SHA-384", "یا SHA3-384", null]],
      128: [["SHA-512", "یا SHA3-512/BLAKE2b-512", 1700]],
    };
    if (hexMap[len]) for (const [name, note, mode] of hexMap[len]) push(name, note, mode);
    else push("دادهٔ هگز", `طول ${len} با هیچ خلاصهٔ شناخته‌شده‌ای نمی‌خواند (۵۶/۶۴/۹۶/۱۲۸…)؛ شاید هش بریده‌شده یا دادهٔ تصادفی است`, null);
  } else if (/^[A-Za-z0-9+/]+={0,2}$/.test(input) && input.length >= 16 && input.length % 4 === 0) {
    try {
      const bin = atob(input);
      const byteLen = bin.length;
      const decodedText = bin.replace(/[^\x20-\x7e]/g, "");
      if (/^[0-9a-fA-F]{32,128}$/.test(decodedText)) {
        push("هشِ هگز که Base64 شده", `پس از دیکود ${decodedText.length} نویسهٔ هگز است؛ دوباره با /hashid روی مقدار دیکودشده امتحان کنید`, null);
      } else if ([16, 20, 28, 32, 48, 64].includes(byteLen)) {
        push(`خلاصهٔ خام Base64 (${byteLen} بایت)`, "طول بایت‌ها با یک خلاصهٔ خام هم‌خوان است؛ الگوریتم از روی طول به‌تنهایی مشخص نیست", null);
      } else {
        push("Base64 (احتمالی)", "هش شناخته‌شده‌ای نیست؛ شاید متن رمزنگاری‌شده باشد", null);
      }
    } catch {
      push("نامشخص", "با هیچ قالب شناخته‌شده‌ای نمی‌خواند", null);
    }
  } else {
    push("نامشخص", "با هیچ قالب شناخته‌شده‌ای نمی‌خواند؛ شاید پیشوند سفارشی داشته باشد یا بریده شده باشد", null);
  }

  return { success: true, inputLength: input.length, peeled, candidates };
}

/**
 * Secret scanning over pasted code/text (gitleaks-style rule families,
 * simplified). Findings are ALWAYS masked — this function never
 * returns a secret in clear. Returns { success, findings, scannedChars }.
 */
const SECRET_RULES = [
  { id: "private-key", label: "کلید خصوصی (PEM)", severity: "critical", regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |)?PRIVATE KEY-----/g },
  { id: "aws-access-key", label: "کلید دسترسی AWS", severity: "critical", regex: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g },
  { id: "github-token", label: "توکن گیت‌هاب", severity: "critical", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { id: "stripe-key", label: "کلید Stripe", severity: "high", regex: /\b(?:sk|rk)_live_[A-Za-z0-9]{10,}\b|\bwhsec_[A-Za-z0-9]{10,}\b/g },
  { id: "slack-token", label: "توکن Slack", severity: "high", regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b|hooks\.slack\.com\/services\/[^\s"']+/g },
  { id: "google-api-key", label: "کلید API گوگل", severity: "high", regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: "npm-token", label: "توکن npm", severity: "high", regex: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { id: "url-credentials", label: "نام‌کاربری/گذرواژه داخل URL", severity: "high", regex: /[a-z][a-z0-9+.-]*:\/\/[^\s\/:@]+:[^\s\/@]+@/gi },
  { id: "jwt", label: "توکن JWT", severity: "medium", regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g },
  { id: "anthropic-key", label: "کلید Anthropic", severity: "critical", regex: /\bsk-ant-[A-Za-z0-9_-]{40,}\b/g },
  { id: "openai-key", label: "کلید OpenAI", severity: "critical", regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/g },
  { id: "pypi-token", label: "توکن PyPI", severity: "high", regex: /\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{20,}\b/g },
  { id: "bearer-token", label: "توکن Bearer در هدر احراز هویت", severity: "medium", regex: /\bBearer\s+[A-Za-z0-9._~+\/-]{20,}={0,2}/g },
  { id: "discord-webhook", label: "Webhook دیسکورد", severity: "high", regex: /\bdiscord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{60,}/g },
  { id: "discord-bot-token", label: "توکن بات دیسکورد", severity: "high", regex: /\b[MN][A-Za-z0-9]{23,}\.[\w-]{6}\.[\w-]{27,}\b/g },
  { id: "azure-connection-string", label: "رشتهٔ اتصال Azure Storage", severity: "critical", regex: /DefaultEndpointsProtocol=https;AccountName=[^;\s'"]+;AccountKey=[^;\s'"]{40,}={0,2}/g },
  { id: "gitlab-token", label: "توکن GitLab", severity: "high", regex: /\bglpat-[\w-]{20,}\b/g },
  { id: "huggingface-token", label: "توکن Hugging Face", severity: "high", regex: /\bhf_[A-Za-z0-9]{30,}\b/g },
  { id: "vault-token", label: "توکن HashiCorp Vault", severity: "high", regex: /\bhvs\.[A-Za-z0-9_-]{24,}\b/g },
  { id: "age-secret-key", label: "کلید خصوصی Age", severity: "critical", regex: /\bAGE-SECRET-KEY-1[0-9A-Z]{58}\b/g },
  { id: "pulumi-token", label: "توکن Pulumi", severity: "high", regex: /\bpul-[0-9a-f]{40}\b/g },
  { id: "generic-assignment", label: "راز در انتساب متغیر", severity: "high", regex: /\b(api[_-]?key|apikey|secret|client[_-]?secret|password|passwd|pwd|token|access[_-]?token)\s*[:=]\s*["']([^"'\s]{8,})["']/gi },
];
const SECRET_PLACEHOLDERS = ["example", "test", "demo", "changeme", "placeholder", "your-", "xxxx", "todo", "null", "undefined", "true", "false"];

function maskSecret(value) {
  const v = String(value || "");
  if (v.length <= 8) return "••••••";
  return `${v.slice(0, 4)}•••${v.slice(-2)}`;
}

export function scanSecrets(raw) {
  const text = String(raw ?? "");
  if (!text.trim()) return { success: false, error: "متنی برای اسکن داده نشد." };
  const findings = [];
  const lines = text.split("\n");
  for (const rule of SECRET_RULES) {
    rule.regex.lastIndex = 0;
    let m;
    while ((m = rule.regex.exec(text)) !== null) {
      const matched = m[0];
      const secretPart = m[2] || matched;
      const lowerSecret = secretPart.toLowerCase();
      // Known documentation example key (matches gitleaks allowlist)
      if (matched.toLowerCase().includes("akiaiosfodnn7example")) continue;
      if (rule.id === "generic-assignment" && SECRET_PLACEHOLDERS.some((p) => lowerSecret.includes(p))) continue;
      if (rule.id === "generic-assignment" && /^[a-z_]+$/.test(lowerSecret) && lowerSecret.length < 10) continue;
      const upto = text.slice(0, m.index);
      const lineNo = upto.split("\n").length;
      const colNo = m.index - upto.lastIndexOf("\n");
      findings.push({
        rule: rule.id,
        label: rule.label,
        severity: rule.severity,
        line: lineNo,
        column: colNo,
        masked: rule.id === "private-key" ? "-----BEGIN … PRIVATE KEY-----" : maskSecret(secretPart),
        keyName: m[2] ? m[1] : null,
        _start: m.index,
        _end: m.index + matched.length,
      });
      if (findings.length >= 50) break;
    }
    if (findings.length >= 50) break;
  }
  // Overlap dedupe: a specific rule (e.g. aws-access-key) wins over
  // generic-assignment on the same span; rule order is the priority.
  const dedupedSecrets = [];
  for (const f of findings) {
    if (dedupedSecrets.some((k) => f._start < k._end && k._start < f._end)) continue;
    dedupedSecrets.push(f);
  }
  for (const f of dedupedSecrets) { delete f._start; delete f._end; }
  dedupedSecrets.sort((a, b) => a.line - b.line || a.column - b.column);
  const bySeverity = { critical: 0, high: 0, medium: 0 };
  for (const f of dedupedSecrets) bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
  return { success: true, findings: dedupedSecrets, bySeverity, scannedChars: text.length };
}

/**
 * Dangerous-code pattern scan (heuristic, line-based). Each finding
 * carries a short remediation hint. This is pattern matching, not a
 * full taint analysis — say so in the UI.
 */
const CODE_RULES = [
  { id: "eval", label: "eval()‎ — اجرای کد پویا", severity: "high", regex: /\beval\s*\(/, hint: "ورودی کاربر را هرگز با eval اجرا نکنید؛ از پارسر واقعی استفاده کنید" },
  { id: "function-ctor", label: "سازندهٔ Function()‎", severity: "high", regex: /\bnew\s+Function\s*\(|\bFunction\s*\(/, hint: "معادل eval است؛ حذفش کنید" },
  { id: "innerhtml", label: "innerHTML — سینک XSS", severity: "medium", regex: /\.innerHTML\s*=(?!=)/, hint: "به‌جایش textContent یا DOM امن؛ ورودی کاربر را escape کنید" },
  { id: "document-write", label: "document.write()‎", severity: "low", regex: /document\.write\s*\(/, hint: "منسوخ و خطرناک؛ از DOM API استفاده کنید" },
  { id: "sql-concat", label: "الحاق رشته در کوئری SQL", severity: "high", regex: /\b(query|execute|executemany|cursor\.execute)\s*\([^)\n]{0,80}(\+|%s|f["']|format\s*\()/, hint: "پارامترایز کنید (prepared statement)؛ هرگز رشتهٔ کاربر را به SQL نچسبانید" },
  { id: "pickle", label: "pickle — دسالایز ناامن", severity: "high", regex: /\bpickle\.(loads?|Unpickler)\s*\(/, hint: "دادهٔ ناشناس را با pickle باز نکنید (RCE)؛ JSON/msgpack امن‌تر است" },
  { id: "yaml-unsafe", label: "yaml.load ناامن", severity: "medium", regex: /yaml\.load\s*\((?![^)\n]*SafeLoader)/, hint: "از yaml.safe_load استفاده کنید" },
  { id: "os-system", label: "اجرای دستور سیستمی", severity: "high", regex: /\bos\.system\s*\(|subprocess[^\n]*shell\s*=\s*True|child_process\.exec\s*\(/, hint: "آرگومان‌ها را لیست بدهید و shell=True را حذف کنید؛ ورودی را اعتبارسنجی کنید" },
  { id: "tls-verify-off", label: "غیرفعال‌کردن بررسی TLS", severity: "high", regex: /\bverify\s*=\s*False\b|rejectUnauthorized\s*:\s*false/, hint: "بررسی گواهی را خاموش نکنید؛ MITM را ممکن می‌کند" },
  { id: "weak-hash-password", label: "هش ضعیف روی گذرواژه", severity: "medium", regex: /(\b(?:md5|sha1)\s*\(|createHash\s*\(\s*['"](?:md5|sha1)['"])[^\n]{0,40}(pass(word)?|passwd|pwd)/i, hint: "برای گذرواژه از bcrypt/argon2 استفاده کنید، نه MD5/SHA-1" },
  { id: "weak-hash", label: "هش ضعیف (MD5/SHA-1)", severity: "low", regex: /\b(?:md5|sha1)\s*\(|createHash\s*\(\s*['"](?:md5|sha1)['"]/i, hint: "برای یکپارچگی از SHA-256+ استفاده کنید" },
  { id: "math-random-secret", label: "Math.random در زمینهٔ توکن/رمز", severity: "medium", regex: /Math\.random\s*\([^)\n]*(token|secret|password|passwd|code|otp)/i, hint: "برای توکن از CSPRNG استفاده کنید (crypto.getRandomValues)" },
  { id: "cors-wildcard", label: "CORS با *‎", severity: "low", regex: /Access-Control-Allow-Origin["']?\s*[:=,]\s*["']\*["']/i, hint: "مبدأهای مجاز مشخص کنید، مخصوصاً با credentials" },
  { id: "sql-fstring", label: "f-string در SQL", severity: "high", regex: /f["'][^"'\n]*(SELECT|INSERT|UPDATE|DELETE|FROM)\b/i, hint: "پارامترایز کنید؛ f-string در SQL تزریق است" },
  { id: "sql-string-concat", label: "ساخت SQL با الحاق رشته", severity: "high", regex: /["'`][^"'`\n]*\b(SELECT|INSERT INTO|UPDATE|DELETE FROM)\b[^"'`\n]*["'`]\s*\+|`[^`\n]*\b(SELECT|INSERT INTO|UPDATE|DELETE)\b[^`\n]*\$\{/i, hint: "رشتهٔ SQL را با + یا ‎${}‎ نسازید؛ placeholder پارامتری بفرستید" },
  { id: "react-dangerously-set-inner-html", label: "dangerouslySetInnerHTML — سینک XSS در ری‌اکت", severity: "medium", regex: /dangerouslySetInnerHTML\s*=/, hint: "ورودی کاربر را sanitize کنید (DOMPurify) یا متن خام رندر کنید" },
  { id: "settimeout-string-eval", label: "setTimeout/setInterval با رشته — eval پنهان", severity: "high", regex: /\b(setTimeout|setInterval)\s*\(\s*["'`]/, hint: "رشتهٔ کد را اجرا نکنید؛ به‌جایش تابع بفرستید" },
  { id: "child-process-shell-true", label: "اجرای پوسته با shell:true", severity: "high", regex: /\b(exec|execFile|spawn|spawnSync|execSync)\s*\([^)\n]*\bshell\s*:\s*true/, hint: "shell:true تزریق دستور را ممکن می‌کند؛ آرگومان‌ها را آرایه بدهید و shell را حذف کنید" },
  { id: "jwt-alg-none-accept", label: "پذیرش الگوریتم none در بررسی JWT", severity: "high", regex: /algorithms?\s*[:=][^\n]{0,60}["']none["']/i, hint: "الگوریتم را روی سرور ثابت کنید؛ none یعنی توکن بدون امضا قبول می‌شود" },
  { id: "python-weak-random-secret", label: "random پایتون برای ساخت راز/توکن", severity: "medium", regex: /(token|secret|password|passwd|api[_-]?key|session[_-]?id|otp|pin)\w*\s*=[^\n]{0,80}\brandom\.(random|randint|choice|choices|sample|randrange)\s*\(/i, hint: "از ماژول secrets استفاده کنید (secrets.token_urlsafe/choice)" },
  { id: "localstorage-secret", label: "راز در localStorage", severity: "medium", regex: /localStorage\.setItem\s*\(\s*["'`]([^"'`]*(token|password|secret|auth|session|credential)[^"'`]*)["'`]/i, hint: "توکن/راز را در localStorage نگه ندارید (با XSS دزدیده می‌شود)؛ کوکی HttpOnly یا حافظهٔ موقت" },
  { id: "pipe-to-shell", label: "پایپ دانلود به پوسته — اجرای کد ناشناس", severity: "high", regex: /\b(curl|wget)\b[^|\n]{0,120}\|\s*(sudo\s+)?(bash|sh|zsh|powershell|pwsh)\b/, hint: "اسکریپت را دانلود و بازبینی کنید، هش آن را چک کنید؛ مستقیم پایپ به shell نکنید" },
  { id: "php-unserialize", label: "unserialize در PHP — شیء‌سازی ناامن", severity: "high", regex: /\bunserialize\s*\(/, hint: "دادهٔ کاربر را unserialize نکنید (object injection)؛ JSON بگیرید و اعتبارسنجی کنید" },
];

export function scanDangerousCode(raw) {
  const code = String(raw ?? "");
  if (!code.trim()) return { success: false, error: "کدی برای اسکن داده نشد." };
  const lines = code.split("\n");
  const findings = [];
  lines.forEach((lineText, idx) => {
    for (const rule of CODE_RULES) {
      if (rule.regex.test(lineText)) {
        findings.push({
          rule: rule.id,
          label: rule.label,
          severity: rule.severity,
          line: idx + 1,
          snippet: lineText.trim().slice(0, 90),
          hint: rule.hint,
        });
      }
    }
  });
  const weakHashPasswordLines = new Set(findings.filter((f) => f.rule === "weak-hash-password").map((f) => f.line));
  const deduped = findings.filter((f) => !(f.rule === "weak-hash" && weakHashPasswordLines.has(f.line)));
  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  deduped.sort((a, b) => (rank[a.severity] - rank[b.severity]) || (a.line - b.line));
  return { success: true, findings: deduped.slice(0, 50), scannedLines: lines.length };
}

/**
 * Typosquat/lookalike permutation generator (dnstwist-style families)
 * for brand-defense monitoring of a domain YOU own. Pure generation —
 * no DNS/network probing. Returns a capped, deduped candidate list
 * with per-category counts.
 */
const QWERTY_ROWS = ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"];
function keyboardNeighbors(ch) {
  const out = new Set();
  QWERTY_ROWS.forEach((row, r) => {
    const i = row.indexOf(ch);
    if (i < 0) return;
    if (i > 0) out.add(row[i - 1]);
    if (i < row.length - 1) out.add(row[i + 1]);
    for (const rr of [r - 1, r + 1]) {
      if (rr < 0 || rr >= QWERTY_ROWS.length) continue;
      const other = QWERTY_ROWS[rr];
      if (other[i]) out.add(other[i]);
      if (other[i - 1]) out.add(other[i - 1]);
      if (other[i + 1]) out.add(other[i + 1]);
    }
  });
  out.delete(ch);
  return [...out];
}
const HOMOGLYPHS = { o: ["0"], "0": ["o"], l: ["1", "i"], "1": ["l", "i"], i: ["1", "l"], e: ["3"], s: ["5"], g: ["9"], b: ["8"], t: ["7"], z: ["2"] };
const LOOKALIKE_TLDS = ["net", "org", "co", "io", "app", "xyz", "info", "biz", "site", "online", "shop", "cm", "om", "me", "cc", "top", "club"];
const COMBO_WORDS = ["login", "support", "secure", "verify", "account", "auth", "help", "billing"];

export function generateLookalikes(domainInput) {
  let host = String(domainInput ?? "").trim().toLowerCase();
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[/:?#]/)[0].replace(/^www\./, "").replace(/\.$/, "");
  const labels = host.split(".").filter(Boolean);
  if (labels.length < 2 || labels.some((l) => !/^[a-z0-9-]+$/.test(l))) {
    return { success: false, error: "دامنهٔ معتبر بدهید؛ مثال: yourbrand.com" };
  }
  // Registrable brand = label just left of the public suffix
  // (handles subdomains and multi-part suffixes like co.uk).
  let suffixCount = 1;
  if (labels.length >= 3 && /^[a-z]{2}$/.test(labels[labels.length - 1]) && ["co", "com", "org", "net", "ac", "gov"].includes(labels[labels.length - 2])) {
    suffixCount = 2;
  }
  const suffix = labels.slice(-suffixCount).join(".");
  const brand = labels[labels.length - suffixCount - 1];
  if (brand.length < 2) return { success: false, error: "نام برند باید دست‌کم ۲ نویسه باشد." };

  const byCategory = {};
  const seen = new Set([brand]);
  const push = (category, value) => {
    const v = value.toLowerCase();
    if (v === brand || seen.has(v)) return;
    if (!/^[a-z0-9-]+$/.test(v) || v.startsWith("-") || v.endsWith("-") || v.length > 63) return;
    seen.add(v);
    (byCategory[category] ||= []).push(v);
  };

  for (let i = 0; i < brand.length; i++) push("omission", brand.slice(0, i) + brand.slice(i + 1));
  for (let i = 0; i < brand.length - 1; i++) push("transposition", brand.slice(0, i) + brand[i + 1] + brand[i] + brand.slice(i + 2));
  for (let i = 0; i < brand.length; i++) push("duplication", brand.slice(0, i) + brand[i] + brand.slice(i));
  for (let i = 0; i < brand.length; i++) {
    for (const n of keyboardNeighbors(brand[i])) {
      push("keyboard-replacement", brand.slice(0, i) + n + brand.slice(i + 1));
      push("keyboard-insertion", brand.slice(0, i) + n + brand.slice(i));
    }
  }
  for (let i = 0; i < brand.length; i++) {
    if ("aeiou".includes(brand[i])) for (const v of "aeiou") if (v !== brand[i]) push("vowel-swap", brand.slice(0, i) + v + brand.slice(i + 1));
    for (const h of HOMOGLYPHS[brand[i]] || []) push("homoglyph", brand.slice(0, i) + h + brand.slice(i + 1));
  }
  for (let i = 0; i < brand.length; i += 2) { const doubled = brand.slice(0, i) + brand[i] + brand.slice(i); push("doubling", doubled); }
  if (brand.includes("rn")) push("homoglyph", brand.replaceAll("rn", "m"));
  if (brand.includes("m")) push("homoglyph", brand.replaceAll("m", "rn"));
  if (brand.includes("cl")) push("homoglyph", brand.replaceAll("cl", "d"));
  if (brand.includes("-")) push("hyphen-change", brand.replaceAll("-", ""));
  for (let i = 1; i < brand.length; i++) push("hyphen-insert", `${brand.slice(0, i)}-${brand.slice(i)}`);
  for (const w of COMBO_WORDS) { push("combo", `${brand}-${w}`); push("combo", `${w}-${brand}`); }
  // Build full candidate domains per category (brand values above are
  // intermediates; TLD/combo domains are added here directly).
  const domains = {};
  const addDomain = (category, domain) => {
    if (!/^[a-z0-9.-]+$/.test(domain)) return;
    (domains[category] ||= new Set()).add(domain);
  };
  for (const [category, values] of Object.entries(byCategory)) {
    for (const v of values) addDomain(category, `${v}.${suffix}`);
  }
  for (const t of LOOKALIKE_TLDS) if (t !== suffix) addDomain("tld-swap", `${brand}.${t}`);
  for (const w of COMBO_WORDS) { addDomain("combo", `${brand}-${w}.${suffix}`); addDomain("combo", `${w}-${brand}.${suffix}`); }

  const all = [...new Set(Object.values(domains).flatMap((s) => [...s]))].sort();
  const CAP = 120;
  const counts = {};
  for (const [category, set] of Object.entries(domains)) counts[category] = set.size;
  // Category round-robin selection (then sorted for display) so the
  // capped list still covers every permutation family instead of
  // silently dropping late-alphabet categories.
  const perCategory = Object.values(domains).map((set) => [...set].sort());
  const picked = [];
  for (let round = 0; picked.length < CAP; round++) {
    let progressed = false;
    for (const list of perCategory) {
      if (round < list.length && picked.length < CAP) { picked.push(list[round]); progressed = true; }
    }
    if (!progressed) break;
  }
  const variants = [...new Set(picked)].sort();
  return {
    success: true,
    brand,
    suffix,
    total: all.length,
    counts,
    variants,
    truncated: all.length > variants.length,
  };
}

/**
 * Keyword → MITRE ATT&CK technique mapping (curated subset) with a
 * one-line defense per technique. Educational/defensive use.
 */
const ATTACK_KB = [
  { id: "T1566", name: "Phishing", fa: "فیشینگ", tactic: "Initial Access", keywords: ["phishing", "فیشینگ", "spearphishing", "اسپیرفیشینگ"], defense: "فیلتر ایمیل، DMARC/SPF/DKIM، آموزش کاربر، MFA مقاوم در برابر فیشینگ (کلید سخت‌افزاری)" },
  { id: "T1566.002", name: "Spearphishing Link", fa: "لینک فیشینگ هدفمند", tactic: "Initial Access", keywords: ["spearphishing link", "لینک جعلی ورود", "صفحه جعلی ورود"], defense: "بررسی دامنهٔ فرستنده، لینک‌ها را باز نکنید، از مدیر گذرواژه (تشخیص دامنه) استفاده کنید" },
  { id: "T1566.001", name: "Spearphishing Attachment", fa: "پیوست مخرب", tactic: "Initial Access", keywords: ["malicious attachment", "پیوست آلوده", "ماکرو در ورد", "فایل آلوده"], defense: "اسکن پیوست، غیرفعال‌کردن ماکرو، سندباکس ایمیل" },
  { id: "T1110.004", name: "Credential Stuffing", fa: "Credential Stuffing (بازنشت اعتبارنامه)", tactic: "Credential Access", keywords: ["credential stuffing", "کریدنشال استافینگ", "استفاده از رمزهای لورفته", "نشتی داده و ورود"], defense: "MFA، تشخیص بات، محدودیت نرخ ورود، گذرواژه‌های یکتا (مدیر گذرواژه)، پایش نشت‌ها" },
  { id: "T1110.003", name: "Password Spraying", fa: "Password Spraying", tactic: "Credential Access", keywords: ["password spraying", "اسپری پسورد", "امتحان یک رمز روی همه کاربران"], defense: "قفل حسابی هوشمند، MFA، بلاک‌لیست گذرواژه‌های رایج، هشدار ورود ناموفق انبوه" },
  { id: "T1110.001", name: "Password Guessing", fa: "حدس گذرواژه", tactic: "Credential Access", keywords: ["password guessing", "حدس رمز", "brute force", "بروت فورس"], defense: "محدودیت تلاش ورود، تأخیر تصاعدی، CAPTCHA پس از چند خطا" },
  { id: "T1110.002", name: "Password Cracking", fa: "شکستن هش گذرواژه", tactic: "Credential Access", keywords: ["password cracking", "شکستن هش", "crack hash", "هش لورفته"], defense: "bcrypt/argon2id با هزینهٔ مناسب، نمک یکتا، اصلاً MD5/SHA-1 برای رمز نه" },
  { id: "T1078", name: "Valid Accounts", fa: "حساب معتبر", tactic: "Defense Evasion / Persistence", keywords: ["valid accounts", "حساب کاربری معتبر", "ورود با حساب واقعی"], defense: "MFA، پایش رفتار ورود غیرعادی، اصل حداقل دسترسی" },
  { id: "T1078.001", name: "Default Accounts", fa: "حساب پیش‌فرض", tactic: "Persistence", keywords: ["default account", "حساب پیش‌فرض", "رمز کارخانه‌ای", "default credentials"], defense: "تغییر رمزهای پیش‌فرض هنگام نصب، غیرفعال‌کردن حساب‌های بلااستفاده" },
  { id: "T1003.001", name: "LSASS Memory", fa: "سرقت از حافظهٔ LSASS", tactic: "Credential Access", keywords: ["lsass", "mimikatz", "دامپ حافظه", "سرقت اعتبارنامه از حافظه"], defense: "Credential Guard، LSA Protection، محدودکردن دسترسی ادمین محلی" },
  { id: "T1550.002", name: "Pass the Hash", fa: "Pass-the-Hash", tactic: "Lateral Movement", keywords: ["pass the hash", "پس د هش", "استفاده از هش برای ورود"], defense: "توکن‌های محافظت‌شده، سیاست‌های LAPS، Kerberos با زمان‌بندی کوتاه، غیرفعال‌کردن NTLM در صورت امکان" },
  { id: "T1190", name: "Exploit Public-Facing Application", fa: "بهره‌برداری از برنامهٔ عمومی", tactic: "Initial Access", keywords: ["exploit public", "نفوذ به وب‌اپلیکیشن", "آسیب‌پذیری عمومی", "وب‌شل", "webshell"], defense: "به‌روزرسانی سریع، WAF، اصل حداقل سطح، اسکن آسیب‌پذیری مستمر" },
  { id: "T1059.001", name: "PowerShell", fa: "پاورشل", tactic: "Execution", keywords: ["powershell", "پاورشل"], defense: "لاگ اسکریپت‌بلاک، Constrained Language Mode، Application Control" },
  { id: "T1059.003", name: "Windows Command Shell", fa: "خط فرمان ویندوز", tactic: "Execution", keywords: ["cmd.exe", "خط فرمان", "command shell"], defense: "پایش فرایند‌های فرزند مشکوک (EDR)، محدودیت اجرای اسکریپت" },
  { id: "T1486", name: "Data Encrypted for Impact", fa: "باج‌افزار (رمزگذاری برای اخاذی)", tactic: "Impact", keywords: ["ransomware", "باج‌افزار", "باج افزار", "رمزگذاری فایل‌ها برای اخاذی"], defense: "بکاپ آفلاین آزمون‌شده، سگمنتیشن شبکه، وصلهٔ سریع، EDR" },
  { id: "T1041", name: "Exfiltration Over C2 Channel", fa: "نشتی داده از کانال C2", tactic: "Exfiltration", keywords: ["exfiltration", "نشت داده", "سرقت داده", "خروج اطلاعات"], defense: "پایش ترافیک خروجی، DLP، لیست مجازOnly برای دامنه‌های خروجی" },
  { id: "T1071.001", name: "Web Protocols (C2)", fa: "C2 روی وب (HTTP/HTTPS)", tactic: "Command and Control", keywords: ["c2", "c&c", "command and control", "فرماندهی و کنترل", "beacon", "بیکن"], defense: "تشخیص الگوی بیکن در ترافیک، مسدودسازی دامنه‌های ناشناخته، پراکسی با لاگ" },
  { id: "T1133", name: "External Remote Services", fa: "سرویس ریموت خارجی (VPN/RDP)", tactic: "Persistence", keywords: ["vpn", "rdp", "دسترسی از راه دور با اعتبارنامه دزدی", "external remote"], defense: "MFA روی VPN، فقط از درگاه امن، Allowlist موقعیت" },
  { id: "T1027", name: "Obfuscated Files or Information", fa: "مبهم‌سازی/کدگذاری بدافزار", tactic: "Defense Evasion", keywords: ["obfuscation", "مبهم سازی", "پنهان سازی کد", "encoded payload"], defense: "EDR رفتاری، اجرای سندباکس، امضای دیجیتال نرم‌افزار" },
  { id: "T1055", name: "Process Injection", fa: "تزریق به فرایند", tactic: "Defense Evasion", keywords: ["process injection", "تزریق فرایند", "process hollowing"], defense: "EDR، کنترل دسترسی به فرایندهای حساس، حفاظت حافظه" },
  { id: "T1036", name: "Masquerading", fa: "جعل هویت (Masquerading)", tactic: "Defense Evasion", keywords: ["masquerading", "جعل نام فایل", "نام مشابه برنامه قانونی"], defense: "بررسی امضای دیجیتال فایل‌ها، مسیرهای غیرمعمول اجرا" },
  { id: "T1547.001", name: "Registry Run Keys", fa: "ماندگاری با Run Key", tactic: "Persistence", keywords: ["run key", "رجیستری ران", "ماندگاری در رجیستری", "autostart"], defense: "پایش تغییرات Autoruns، کنترل دسترسی رجیستری" },
  { id: "T1053.005", name: "Scheduled Task", fa: "تسک زمان‌بندی‌شده", tactic: "Persistence", keywords: ["scheduled task", "تسک زمانبندی", "کرون جاب مخرب", "cron"], defense: "ممیزی تسک‌ها، هشدار ساخت تسک جدید" },
  { id: "T1083", name: "File and Directory Discovery", fa: "شناسایی فایل و پوشه", tactic: "Discovery", keywords: ["discovery", "شناسایی فایل", "enumerat", "شمردن فایل‌ها"], defense: "EDR الگوی دسترسی انبوه به فایل، اصل حداقل دسترسی فایل" },
  { id: "T1562.001", name: "Disable or Modify Tools", fa: "غیرفعال‌کردن ابزار امنیتی", tactic: "Defense Evasion", keywords: ["disable antivirus", "غیرفعال کردن آنتی‌ویروس", "کشتن پروسه امنیتی"], defense: "محافظت ضد tamper در EDR/AV، هشدار حذف لاگ" },
  { id: "T1070.004", name: "File Deletion", fa: "حذف ردپا (فایل)", tactic: "Indicator Removal", keywords: ["delete logs", "حذف لاگ", "پاک کردن ردپا", "indicator removal"], defense: "لاگ‌گیری متمرکز خارج از سیستم، قفل ضد حذف" },
  { id: "T1204.002", name: "User Execution: Malicious File", fa: "اجرای فایل مخرب توسط کاربر", tactic: "Execution", keywords: ["user execution", "کاربر فایل را اجرا کرد", "باز کردن فایل آلوده"], defense: "آموزش کاربر، مسدودسازی پسوندهای پرخطر، سندباکس دانلودی" },
  { id: "T1497.001", name: "System Checks (Sandbox Evasion)", fa: "فرار از سندباکس", tactic: "Defense Evasion", keywords: ["sandbox evasion", "تشخیص ماشین مجازی", "ضد سندباکس"], defense: "سندباکس با شبیه‌سازی محیط واقعی، تحلیل رفتاری چندلایه" },
  { id: "T1071.004", name: "DNS (C2)", fa: "C2 روی DNS", tactic: "Command and Control", keywords: ["dns tunneling", "dns c2", "c2 over dns", "تونل dns", "کانال dns", "بیکون dns", "dns تونل"], defense: "پایش کوئری‌های DNS حجیم و زیر‌دامنه‌های تصادفی، محدودکردن رکوردهای TXT/NULL، DNS فیلترشدهٔ سازمانی" },
  { id: "T1105", name: "Ingress Tool Transfer", fa: "دریافت ابزار از بیرون", tactic: "Command and Control", keywords: ["ingress tool", "tool transfer", "دانلود ابزار مهاجم", "دریافت ابزار از سرور مهاجم", "ابزار را دانلود کرد"], defense: "پایش دانلود از دامنه‌های ناشناخته، Allowlist خروجی، هشدار فایل اجرایی از اینترنت" },
  { id: "T1048", name: "Exfiltration Over Alternative Protocol", fa: "نشت داده روی پروتکل جایگزین", tactic: "Exfiltration", keywords: ["exfiltration over ftp", "exfiltration over dns", "ftp exfiltration", "خروج داده با ftp", "نشت از طریق پروتکل جایگزین"], defense: "مسدودسازی پروتکل‌های خروجی غیرضروری (FTP/ICMP)، پایش حجم دادهٔ خروجی" },
  { id: "T1496", name: "Resource Hijacking", fa: "ربودن منابع (ماینینگ)", tactic: "Impact", keywords: ["cryptomining", "crypto mining", "ماینر", "mining", "استخراج رمزارز روی سرور", "ماینینگ"], defense: "پایش مصرف CPU/GPU غیرعادی، محدودیت دسترسی محاسباتی، اسکن بدافزار" },
  { id: "T1499", name: "Endpoint DoS", fa: "حمله منع سرویس (DoS/DDoS)", tactic: "Impact", keywords: ["ddos", "dos attack", "حمله منع سرویس", "denial of service", "از کار انداختن سرویس", "منع سرویس"], defense: "محدودیت نرخ درخواست، CDN/WAF، اسکیل خودکار، حذف سرویس‌های غیرضروری در معرض اینترنت" },
  { id: "T1583.001", name: "Acquire Infrastructure: Domains", fa: "ثبت دامنه برای عملیات", tactic: "Resource Development", keywords: ["fake domain", "ثبت دامنه جعلی", "دامنه فیشینگ ساخت", "ساخت دامنه مشابه", "domain for phishing"], defense: "پایش ثبت دامنه‌های مشابه برند (/lookalike)، DMARC برای ضدجعل ایمیل" },
  { id: "T1003.002", name: "Security Account Manager (SAM)", fa: "سرقت از SAM ویندوز", tactic: "Credential Access", keywords: ["sam dump", "دامپ sam", "سرقت هش sam", "security account manager", "sam database"], defense: "Credential Guard، رمزهای هش‌شدهٔ قوی، پایش دسترسی به فایل SAM" },
  { id: "T1552.001", name: "Credentials in Files", fa: "اعتبارنامه در فایل‌ها", tactic: "Credential Access", keywords: ["credentials in files", "رمز در فایل", "پسورد در کانفیگ", "password in config", "اعتبارنامه در فایل متنی", "رمز فایل متنی"], defense: "اسکن راز در مخزن (/secretscan)، متغیر محیطی/مدیریت راز، چرخش دوره‌ای کلیدها" },
  { id: "T1548.003", name: "Sudo and Sudo Caching", fa: "سوءاستفاده از sudo", tactic: "Privilege Escalation", keywords: ["sudo abuse", "ارتقای دسترسی با sudo", "sudoers", "privilege escalation via sudo", "sudo exploit"], defense: "حداقل‌گرایی sudoers، پایش اجرای sudo، به‌روزرسانی sudo" },
  { id: "T1489", name: "Service Stop", fa: "توقف سرویس امنیتی", tactic: "Impact / Defense Evasion", keywords: ["stop service", "متوقف کردن سرویس", "kill security service", "disable service", "توقف سرویس امنیتی"], defense: "حفاظت ضد tamper روی سرویس‌های امنیتی، هشدار توقف سرویس حساس" },
  { id: "T1046", name: "Network Service Discovery", fa: "اسکن شبکه/پورت", tactic: "Discovery", keywords: ["port scan", "port scanning", "اسکن پورت", "اسکن شبکه", "network scanning", "پورت اسکن"], defense: "پایش اسکن پورت در فایروال، بستن پورت‌های غیرضروری، سگمنتیشن شبکه" },
  { id: "T1136", name: "Create Account", fa: "ساخت حساب مخفی", tactic: "Persistence", keywords: ["create account", "ساخت حساب مخفی", "backdoor account", "حساب پشتی ساخت", "کاربر جعلی ساخت"], defense: "ممیزی ساخت کاربر جدید، سیاست نام کاربری، هشدار حساب تازه بدون فعالیت عادی" },
  { id: "T1098", name: "Account Manipulation", fa: "دستکاری حساب کاربری", tactic: "Persistence", keywords: ["account manipulation", "دستکاری حساب کاربری", "تغییر رمز ادمین", "password reset by attacker", "تصاحب حساب ادمین"], defense: "MFA روی حساب‌های حساس، لاگ تغییرات حساب، تأیید خارج از کانال برای ریست رمز ادمین" },
  { id: "T1082", name: "System Information Discovery", fa: "شناسایی اطلاعات سیستم", tactic: "Discovery", keywords: ["system info discovery", "شناسایی سیستم‌عامل", "os fingerprint", "فینگرپرینت سیستم", "information gathering", "جمع‌آوری اطلاعات سیستم"], defense: "محدودکردن دسترسی به ابزارهای سیستمی، پایش اجرای فرمان‌های شناسایی" },
  { id: "T1557", name: "Adversary-in-the-Middle", fa: "مرد میانی (AiTM/MitM)", tactic: "Credential Access", keywords: ["man in the middle", "mitm", "مرد میانی", "adversary in the middle", "arp spoofing", "شنود ترافیک", "aitm"], defense: "HTTPS/HSTS اجباری، احراز هویت مقاوم در برابر فیشینگ (WebAuthn)، تشخیص ARP spoofing در شبکه" },
  { id: "T1199", name: "Trusted Relationship", fa: "حمله از رابطهٔ اعتماد (زنجیرهٔ تأمین)", tactic: "Initial Access", keywords: ["supply chain attack", "trusted relationship", "حمله زنجیره تأمین", "نفوذ از پیمانکار", "vendor compromise"], defense: "بازبینی دسترسی پیمانکاران، تفکیک شبکهٔ اشخاص ثالث، MFA روی درگاه‌های اعتماد" },
  { id: "T1550.001", name: "Use Alternate Authentication Material: Application Access Token", fa: "استفاده از توکن اپلیکیشن", tactic: "Defense Evasion / Lateral Movement", keywords: ["application access token", "stolen api token", "سرقت توکن اپ", "توکن دزدیده‌شده api"], defense: "چرخش توکن‌ها، بایند توکن به IP/دستگاه، اسکوپ حداقلی" },
  { id: "T1528", name: "Steal Application Access Token", fa: "سرقت توکن دسترسی اپلیکیشن", tactic: "Credential Access", keywords: ["steal application access token", "سرقت توکن دسترسی", "token theft", "دزدیدن توکن"], defense: "ذخیرهٔ امن توکن (HttpOnly/مدیر راز)، تشخیص استفادهٔ ناهمزمان از توکن" },
  { id: "T1539", name: "Steal Web Session Cookie", fa: "سرقت کوکی سشن وب", tactic: "Credential Access", keywords: ["steal web session cookie", "session cookie theft", "سرقت کوکی سشن", "hijack session", "ربودن سشن"], defense: "HttpOnly + Secure روی کوکی سشن، چرخش شناسهٔ سشن پس از لاگین، بایند سشن به نشست" },
  { id: "T1555.003", name: "Credentials from Password Stores: Credentials from Web Browsers", fa: "سرقت اعتبارنامه از مرورگر", tactic: "Credential Access", keywords: ["credentials from web browsers", "browser password theft", "browser credentials", "browser password", "chrome credentials", "infostealer", "سرقت رمز از مرورگر", "password stealer", "استخراج رمز کروم"], defense: "رمز اصلی روی Password Manager، MFA، تشخیص infostealer با EDR" },
  { id: "T1039", name: "Data from Network Shared Drive", fa: "سرقت داده از درایو شبکه", tactic: "Collection", keywords: ["network shared drive", "data from share", "سرقت از فایل‌شیر", "shared drive exfiltration"], defense: "ACL محدود روی اشتراک‌ها، پایش خواندن انبوه فایل، DLP" },
  { id: "T1074.001", name: "Data Staged: Local Data Staging", fa: "آماده‌سازی داده برای نشت", tactic: "Collection", keywords: ["local data staging", "data staging", "جمع‌آوری داده برای نشت", "stage data"], defense: "پایش فشرده‌سازی/آرشیو انبوه، هشدار حجم غیرعادی فایل موقت" },
  { id: "T1560.001", name: "Archive Collected Data: Archive via Utility", fa: "آرشیو داده با ابزار فشرده‌ساز", tactic: "Collection", keywords: ["archive via utility", "zip collected data", "فشرده‌سازی داده سرقتی", "rar کردن اطلاعات"], defense: "محدودیت ابزارهای آرشیو روی سرور، پایش ساخت فایل فشردهٔ حجیم" },
  { id: "T1490", name: "Inhibit System Recovery", fa: "جلوگیری از بازیابی سیستم", tactic: "Impact", keywords: ["inhibit system recovery", "delete backups", "deleting backups", "shadow copies", "delete shadow", "حذف بکاپ", "vssadmin delete", "shadow copy deletion", "پاک کردن شدو کپی", "حذف شدو کپی"], defense: "بکاپ آفلاین/تغییرناپذیر جدا از شبکه، هشدار حذف Volume Shadow Copy" },
  { id: "T1070.001", name: "Indicator Removal: Clear Windows Event Logs", fa: "پاک‌کردن لاگ رویداد ویندوز", tactic: "Defense Evasion", keywords: ["clear windows event logs", "clear event log", "پاک کردن ایونت لاگ", "wevtutil cl"], defense: "ارسال لاگ به سرور مرکزی (SIEM) در لحظه، هشدار رویداد پاک‌سازی لاگ (4104/1102)" },
  { id: "T1070.006", name: "Indicator Removal: Timestomp", fa: "دستکاری مهر زمانی فایل (Timestomp)", tactic: "Defense Evasion", keywords: ["timestomp", "timestamp manipulation", "تغییر زمان فایل", "modify file timestamps"], defense: "پایش ناهنجاری زمانی فایل‌ها در EDR، همگام‌سازی و قفل ساعت سیستم" },
  { id: "T1562.002", name: "Impair Defenses: Disable Windows Event Logging", fa: "غیرفعال‌کردن لاگ‌گیری ویندوز", tactic: "Defense Evasion", keywords: ["disable windows event logging", "disable event logging", "خاموش کردن رویدادنگاری"], defense: "قفل سیاست لاگ با GPO، هشدار تغییر تنظیمات Audit Policy" },
  { id: "T1057", name: "Process Discovery", fa: "کشف فرایندهای در حال اجرا", tactic: "Discovery", keywords: ["process discovery", "list processes", "شمردن فرایندها", "tasklist", "ps aux"], defense: "پایش اجرای ابزارهای شمارش فرایند توسط فرایندهای غیرعادی، محدودیت دسترسی" },
  { id: "T1518.001", name: "Software Discovery: Security Software Discovery", fa: "شناسایی آنتی‌ویروس/EDR", tactic: "Discovery", keywords: ["security software discovery", "detect antivirus", "شناسایی آنتی‌ویروس", "edr discovery", "چک کردن آنتی‌ویروس"], defense: "پایش فراخوانی APIهای ضدبدافزار توسط فرایند ناشناس، پنهان‌سازی فهرست امنیتی" },
  { id: "T1033", name: "System Owner/User Discovery", fa: "کشف مالک/کاربر سیستم", tactic: "Discovery", keywords: ["system owner discovery", "user discovery", "whoami", "qwinsta", "شناسایی کاربر سیستم"], defense: "پایش فرمان‌های شناسایی کاربر از فرایندهای غیرعادی" },
  { id: "T1040", name: "Network Sniffing", fa: "شنود شبکه", tactic: "Credential Access", keywords: ["network sniffing", "packet sniffer", "شنود ترافیک شبکه", "sniffing", "wireshark روی سیستم قربانی"], defense: "رمزنگاری سرتاسری ترافیک، سگمنتیشن، تشخیص promiscuous mode روی NIC" },
];

export function mapAttackTechniques(raw) {
  const text = String(raw ?? "").trim().slice(0, 8192);
  if (!text) return { success: false, error: "شرح حمله‌ای داده نشد." };
  const haystack = text.toLowerCase().replace(/‌/g, "");
  const scored = [];
  for (const entry of ATTACK_KB) {
    let score = 0;
    for (const kw of entry.keywords) {
      const needle = kw.toLowerCase().replace(/‌/g, "");
      const occ = haystack.split(needle).length - 1;
      if (occ > 0) score += Math.max(1, Math.min(3, Math.ceil(needle.length / 6))) + Math.min(2, occ - 1);
    }
    if (entry.id.toLowerCase() === haystack.trim()) score += 10;
    if (score > 0) scored.push({ ...entry, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return { success: true, matches: scored.slice(0, 5) };
}

/**
 * Sandboxed utility terminal (Cycle 14) — a curated, deterministic
 * command allowlist for the owner. No network, no filesystem, no
 * eval: by construction this interpreter cannot reach anywhere.
 * Input/output are hard-capped. Async only because SHA-256 needs
 * crypto.subtle.
 */
const TERM_HELP = [
  "echo <text> · date · hash <text> · b64e/b64d <text> · len <text>",
  "upper/lower/rev <text> · json <text> · uuid · rand [n] · ver · help",
].join("\n");

function termOk(output) {
  const s = String(output);
  return { success: true, output: s.length > 2000 ? s.slice(0, 2000) + "\n…(truncated)" : s };
}
function termErr(error) { return { success: false, error }; }

export async function runTermCommand(raw, ctx = {}) {
  const input = String(raw ?? "").trim();
  if (!input) return termErr("دستوری داده نشد. راهنما: help");
  if (input.length > 1000) return termErr("ورودی ترمینال بیش از ۱۰۰۰ نویسه است.");
  const sp = input.indexOf(" ");
  const cmd = (sp === -1 ? input : input.slice(0, sp)).toLowerCase();
  const arg = sp === -1 ? "" : input.slice(sp + 1);
  const now = ctx.now instanceof Date ? ctx.now : new Date();
  switch (cmd) {
    case "echo": return termOk(arg);
    case "date": case "utc": case "now": return termOk(now.toISOString());
    case "ver": case "version": return termOk(ctx.version || "unknown");
    case "help": return termOk(TERM_HELP);
    case "len": return termOk(String([...arg].length));
    case "upper": return termOk(arg.toUpperCase());
    case "lower": return termOk(arg.toLowerCase());
    case "rev": return termOk([...arg].reverse().join(""));
    case "hash": case "sha256": {
      if (!arg) return termErr("متن بدهید: hash <text>");
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(arg));
      return termOk([...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""));
    }
    case "b64e": {
      const bytes = new TextEncoder().encode(arg);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return termOk(btoa(bin));
    }
    case "b64d": {
      try {
        const bin = atob(arg.trim());
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        return termOk(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      } catch {
        return termErr("base64 نامعتبر است.");
      }
    }
    case "json": {
      try {
        return termOk(JSON.stringify(JSON.parse(arg), null, 2));
      } catch {
        return termErr("JSON نامعتبر است.");
      }
    }
    case "uuid": {
      return termOk(crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join(""));
    }
    case "rand": {
      const parsed = parseInt(arg || "32", 10);
      const n = Number.isFinite(parsed) ? Math.min(128, Math.max(8, parsed)) : 32;
      const bytes = crypto.getRandomValues(new Uint8Array(Math.ceil(n / 2)));
      return termOk([...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, n));
    }
    default:
      return termErr(`دستور ناشناخته: ${cmd} — «help» را ببینید.`);
  }
}

/**
 * Natural-language command intent (Cycle 19): maps confident natural
 * phrasings to canonical slash commands so the existing handlers (and
 * their owner/allowlist gates) run unchanged. Hybrid routing —
 * deterministic, shape+keyword gated, high precision by design;
 * anything uncertain returns null and falls through to the LLM
 * pipeline with skill auto-routing. Slash-prefixed text is untouched.
 */
// --- Reverse-engineering triage helpers (Cycle 21) ---
// Deterministic byte-level analysis for pasted hex/base64/text blobs:
// strings extraction, hex dump, Shannon entropy and magic-byte file
// identification (with a light ELF/PE header parse). Pure functions —
// the handlers in index.js only format and send the results.

const RE_INPUT_CAP = 200000;

export function decodeReInput(input) {
  const raw = String(input ?? "").slice(0, RE_INPUT_CAP);
  const noWs = raw.replace(/[\s`]/g, "");
  const hexBody = noWs.replace(/^0x/i, "");
  if (/^[0-9a-fA-F]+$/.test(hexBody) && hexBody.length >= 2 && hexBody.length % 2 === 0) {
    const bytes = new Uint8Array(hexBody.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hexBody.slice(i * 2, i * 2 + 2), 16);
    return { bytes, mode: "hex" };
  }
  const b64Body = noWs.replace(/-/g, "+").replace(/_/g, "/");
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(b64Body) && b64Body.length >= 8 && b64Body.length % 4 === 0) {
    try {
      const bin = atob(b64Body);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return { bytes, mode: "base64" };
    } catch {}
  }
  return { bytes: new TextEncoder().encode(raw), mode: "text" };
}

export function extractStrings(input, minLen = 4) {
  const { bytes, mode } = decodeReInput(input);
  const ascii = [];
  let cur = "";
  const flushAscii = () => { if (cur.length >= minLen) ascii.push(cur); cur = ""; };
  for (const b of bytes) {
    if (b >= 0x20 && b <= 0x7e) cur += String.fromCharCode(b);
    else flushAscii();
  }
  flushAscii();
  const wide = [];
  let wcur = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const lo = bytes[i];
    const hi = bytes[i + 1];
    if (hi === 0 && lo >= 0x20 && lo <= 0x7e) wcur += String.fromCharCode(lo);
    else { if (wcur.length >= minLen) wide.push(wcur); wcur = ""; }
  }
  if (wcur.length >= minLen) wide.push(wcur);
  const all = [...ascii, ...wide];
  return { mode, size: bytes.length, total: all.length, strings: all.slice(0, 60), truncated: all.length > 60 };
}

export function hexDump(input) {
  const { bytes, mode } = decodeReInput(input);
  const shown = bytes.slice(0, 512);
  const lines = [];
  for (let off = 0; off < shown.length; off += 16) {
    const chunk = shown.slice(off, off + 16);
    const hex = [...chunk].map((b) => b.toString(16).padStart(2, "0")).join(" ");
    const ascii = [...chunk].map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".")).join("");
    lines.push(`${off.toString(16).padStart(8, "0")}  ${hex.padEnd(47)}  |${ascii}|`);
  }
  return { mode, size: bytes.length, dump: lines.join("\n"), truncated: bytes.length > shown.length };
}

export function analyzeEntropy(input) {
  const { bytes, mode } = decodeReInput(input);
  const counts = new Uint32Array(256);
  for (const b of bytes) counts[b]++;
  const n = bytes.length || 1;
  let entropy = 0;
  let unique = 0;
  for (const c of counts) {
    if (!c) continue;
    unique++;
    const p = c / n;
    entropy -= p * Math.log2(p);
  }
  const verdict = entropy < 3
    ? "کم — احتمالاً متن ساده یا دادهٔ ساخت‌یافته"
    : entropy < 5.5
      ? "متوسط — متن/کد یا دادهٔ نیمه‌فشرده"
      : entropy < 7.2
        ? "بالا — فشرده یا رمزنگاری‌شده محتمل است"
        : "بسیار بالا — رمزنگاری‌شده یا تصادفی به نظر می‌رسد";
  return { mode, size: bytes.length, entropy: Math.round(entropy * 1000) / 1000, uniqueBytes: unique, verdict };
}

const MAGIC_SIGS = [
  [[0x89, 0x50, 0x4e, 0x47], "PNG image"],
  [[0xff, 0xd8, 0xff], "JPEG image"],
  [[0x47, 0x49, 0x46, 0x38], "GIF image"],
  [[0x25, 0x50, 0x44, 0x46], "PDF document"],
  [[0x50, 0x4b, 0x03, 0x04], "ZIP archive"],
  [[0x50, 0x4b, 0x05, 0x06], "ZIP archive (empty)"],
  [[0x52, 0x61, 0x72, 0x21, 0x1a, 0x07], "RAR archive"],
  [[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], "7-Zip archive"],
  [[0x1f, 0x8b], "gzip stream"],
  [[0x42, 0x5a, 0x68], "bzip2 stream"],
  [[0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], "xz stream"],
  [[0x28, 0xb5, 0x2f, 0xfd], "zstd frame"],
  [[0x00, 0x61, 0x73, 0x6d], "WebAssembly module"],
  [[0x7f, 0x45, 0x4c, 0x46], "ELF executable/shared object"],
  [[0x4d, 0x5a], "DOS MZ executable (PE likely)"],
  [[0xfe, 0xed, 0xfa, 0xce], "Mach-O 32-bit (big-endian)"],
  [[0xce, 0xfa, 0xed, 0xfe], "Mach-O 32-bit (little-endian)"],
  [[0xfe, 0xed, 0xfa, 0xcf], "Mach-O 64-bit (big-endian)"],
  [[0xcf, 0xfa, 0xed, 0xfe], "Mach-O 64-bit (little-endian)"],
  [[0xca, 0xfe, 0xba, 0xbe], "Mach-O fat binary / Java class"],
  [[0x49, 0x44, 0x33], "MP3 audio (ID3 tag)"],
];

const ELF_MACHINES = { 3: "x86 (32-bit)", 0x3e: "x86-64", 0xb7: "AArch64", 0x28: "ARM", 0xf3: "RISC-V", 0x14: "PowerPC", 0x15: "PowerPC64" };
const PE_MACHINES = { 0x8664: "AMD64", 0x14c: "I386", 0xaa64: "ARM64", 0x1c0: "ARM", 0x200: "IA-64" };

export function identifyMagicBytes(input) {
  const { bytes, mode } = decodeReInput(input);
  const matches = [];
  const notes = [];
  const startsWith = (sig) => sig.every((b, i) => bytes[i] === b);
  const asciiAt = (off, len) => [...bytes.slice(off, off + len)].map((b) => String.fromCharCode(b)).join("");

  for (const [sig, name] of MAGIC_SIGS) {
    if (startsWith(sig)) { matches.push({ name }); break; }
  }
  if (bytes[0] === 0xff && (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2)) {
    matches.push({ name: "MP3 audio (frame sync)" });
  }
  if (asciiAt(4, 4) === "ftyp") matches.push({ name: "MP4 / ISO-BMFF media" });
  if (asciiAt(0, 4) === "RIFF" && asciiAt(8, 4) === "WEBP") matches.push({ name: "WebP image" });
  if (asciiAt(0, 4) === "RIFF" && asciiAt(8, 4) === "WAVE") matches.push({ name: "WAV audio" });
  if (asciiAt(0, 4) === "RIFF" && asciiAt(8, 4) === "AVI ") matches.push({ name: "AVI video" });
  if (asciiAt(0, 15) === "SQLite format 3") matches.push({ name: "SQLite database" });
  if (asciiAt(257, 5) === "ustar") matches.push({ name: "tar archive" });

  // ELF header detail (class/endian/type/machine).
  if (startsWith([0x7f, 0x45, 0x4c, 0x46]) && bytes.length >= 20) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const little = bytes[5] !== 2;
    const type = dv.getUint16(16, little);
    const machine = dv.getUint16(18, little);
    const typeName = { 1: "REL (relocatable)", 2: "EXEC (executable)", 3: "DYN (shared/pie)", 4: "CORE" }[type] || `type ${type}`;
    notes.push(`ELF ${bytes[4] === 2 ? "64" : "32"}-bit, ${little ? "little" : "big"}-endian · ${typeName} · ${ELF_MACHINES[machine] || `machine 0x${machine.toString(16)}`}`);
  }
  // PE header detail (MZ + e_lfanew -> PE\0\0 machine/sections).
  if (bytes[0] === 0x4d && bytes[1] === 0x5a && bytes.length >= 0x40) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const lfanew = dv.getUint32(0x3c, true);
    if (lfanew > 0 && lfanew + 6 <= bytes.length && asciiAt(lfanew, 4) === "PE\0\0") {
      const machine = dv.getUint16(lfanew + 4, true);
      const sections = dv.getUint16(lfanew + 6, true);
      notes.push(`PE · ${PE_MACHINES[machine] || `machine 0x${machine.toString(16)}`} · ${sections} sections`);
    } else {
      notes.push("MZ/DOS stub without a valid PE header in range");
    }
  }

  const headerHex = [...bytes.slice(0, 32)].map((b) => b.toString(16).padStart(2, "0")).join(" ");
  return { mode, size: bytes.length, matches, notes, headerHex };
}

// Media kind classifier for the /send tool and VPS file sending:
// picks the Telegram method from the URL/file extension.
export function classifyMediaUrl(url) {
  const clean = String(url || "").split(/[?#]/)[0].toLowerCase();
  const ext = (clean.match(/\.([a-z0-9]{1,5})$/) || [])[1] || "";
  const table = {
    jpg: "photo", jpeg: "photo", png: "photo", webp: "photo", bmp: "photo",
    gif: "animation",
    mp4: "video", mov: "video", webm: "video", mkv: "video", avi: "video", m4v: "video",
    mp3: "audio", m4a: "audio", wav: "audio", flac: "audio", aac: "audio",
    ogg: "voice", oga: "voice", opus: "voice",
    tgs: "sticker",
  };
  return { kind: table[ext] || "document", ext };
}

// Screenshot ladder (Cycle 22): WordPress mShots first (real
// browser render, no key; first responses may be a 307 placeholder
// the handler retries through), thum.io as second source. The
// target is fully URL-encoded so its query string cannot leak
// into mShots parameters.
export function buildScreenshotUrls(targetUrl, waitSec = 0) {
  let target = String(targetUrl || "").trim().split(/\s+/)[0] || "";
  if (target && !/^https?:\/\//i.test(target)) target = `https://${target}`;
  if (!target) return [];
  const width = 1280;
  const height = 960;
  const wait = Math.max(0, Math.min(20, Math.floor(Number(waitSec) || 0)));
  const mshots = `https://s0.wp.com/mshots/v1/${encodeURIComponent(target)}?w=${width}&h=${height}`;
  // maxAge/0 forces a fresh capture instead of a cached early one;
  // wait/N asks thum.io to delay until the page settles (best
  // effort on the free tier, hence the VPS browser fallback).
  const thum = wait > 0
    ? `https://image.thum.io/get/width/${width}/crop/${height}/wait/${wait}/maxAge/0/${target}`
    : `https://image.thum.io/get/width/${width}/crop/${height}/maxAge/0/${target}`;
  return wait > 0 ? [thum, mshots] : [mshots, thum];
}

export function detectNaturalCommandIntent(raw) {
  const text = String(raw ?? "").trim();
  if (!text || text.startsWith("/")) return null;

  // Persian/Arabic normalization for MATCHING (args stay close to the
  // user's original wording): fold Arabic ي/ى->ی, ك->ک, ة->ه, drop
  // harakat/tatweel and ZWNJ/ZWJ, collapse whitespace. Needles get the
  // same folding inside has(), and a space-stripped compact copy lets
  // نیم‌فاصله variants (می‌شود / می شود / میشود) all match.
  const normFa = (s) => String(s ?? "")
    .replace(/[\u064A\u0649]/g, "\u06CC")
    .replace(/\u0643/g, "\u06A9")
    .replace(/\u0629/g, "\u0647")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[\u200C\u200D]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const m = normFa(text);
  const lower = m.toLowerCase();
  const compact = lower.replace(/ /g, "");
  // Cycle 125: compact matching must touch a token boundary.
  // Plain substring search on the space-stripped copy fabricated the
  // needle «کرون» across «مالک رو نشون» («…ک‌رو ن…») and routed
  // «قوانین مالک رو نشون بده» to the VPS scheduler. A compact hit now
  // counts only when its start or its end aligns with a whitespace
  // boundary, so «می شود» still matches «می‌شود» and the spaced
  // «زمان بندی» matches «زمان‌بند», but cross-word inventions —
  // which begin inside one word and end inside another — cannot.
  const compactBoundaries = new Set([0]);
  {
    let acc = 0;
    for (const tok of lower.split(" ").filter(Boolean)) {
      acc += tok.length;
      compactBoundaries.add(acc);
    }
  }
  const compactHas = (needleCompact) => {
    if (!needleCompact) return false;
    let idx = compact.indexOf(needleCompact);
    while (idx !== -1) {
      if (compactBoundaries.has(idx) || compactBoundaries.has(idx + needleCompact.length)) return true;
      idx = compact.indexOf(needleCompact, idx + 1);
    }
    return false;
  };
  const has = (...needles) => needles.some((n) => {
    const nn = normFa(n).toLowerCase();
    return lower.includes(nn) || compactHas(nn.replace(/ /g, ""));
  });
  const digitNorm = (s) => s
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  const dm = digitNorm(m);
  const hit = (command, args = "", confidence = "high") => ({
    command,
    args,
    confidence,
    rewritten: args ? `${command} ${args}` : command,
  });
  const tailAfterSep = (src) => {
    const parts = String(src).split(/[:؛]\s*/);
    return parts.length > 1 ? parts.slice(1).join(": ").trim() : "";
  };
  const cleanTailVerbs = (s) => String(s || "")
    .replace(/\s*(?:برام|لطفا|لطفاً)?\s*(?:بساز|درست\s*کن|تولید\s*کن)\s*$/i, "")
    .replace(/\?\s*$/, "")
    .trim();

  // ── Cycle 125: plain-Persian command layer ───────────────────────
  // Colloquial asks that used to miss every handler and fall through
  // to the LLM — which then invented memory contents, VPS status,
  // bot version, member counts... — now rewrite to the same
  // deterministic handlers (and gates) the slash forms use.
  // Precision rules: an imperative/show verb is required, conceptual
  // questions (چیه/درباره/توضیح) are excluded, and argument commands
  // route only with a real body in the same message.
  {
    const faTail = tailAfterSep(text);
    const showAsk = /(نشون|بگو|بفرست|لیست|فهرست|پیدا\s*کن)/.test(m);
    const conceptAsk = /(یعنی\s*چی|چی\s*هست|چیست|درباره|در\s*مورد|توضیح\s*بده|توضیح\s*بگو)/.test(m);

    // Bot version / member count / active model: facts only the bot
    // itself (or Telegram) knows — never the model's recall.
    if (!conceptAsk && /(نسخه|ورژن)/.test(m) && /(سیلوی|بات|ربات|sylvie|تو)/i.test(m) && (/(چنده|چیه|نسخها?یه|بگو|نشون)/.test(m) || m.length <= 40)) return hit("/doctor");
    if (!conceptAsk && /(تعداد\s+(اعضا|کاربر|نفر)|چند\s+(نفر|عضو|کاربر)\s+(تو\s+)?(گروه|چت)|اعضای\s+(گروه|چت)\s+چقدر)/.test(m)) return hit("/info", "گروه");
    if (/(وضعیت\s+مدل|مدل\s+(فعال|فعلی|الان)|کدوم\s+مدل\s+(الان\s+)?(فعاله|روشنه)|الان\s+با\s+چه\s+مدلی|مدل\s+الان\s+(چیه|چی\s*هست))/i.test(m)) return hit("/status");

    // «این پیام/کاربر مال کیه؟» (usually sent as a reply): the bare
    // /info card is built from Telegram identities, never guessed.
    if (!conceptAsk && /(این\s*(پیام|کاربر|شخص|فایل|استیکر|اکانت)|مال\s*کیه)/.test(m) && /(مال\s*کیه|کیه\s*[؟?]?$)/.test(m) && !/(نظر|تحلیل)/.test(m) && !/(آیدی|ایدی|شناسه)/.test(m)) return hit("/info", "");

    // Help / skills catalogs.
    if (/^(?:سلام\s+)?(?:سیلوی\s+)?(?:کمک\s+کن|help)[؟?]?$/i.test(m)) return hit("/help");
    if (showAsk && !conceptAsk && /(راهنما|دستورات|دستورها)/.test(m) && !/(سفر|آشپزی|مصاحبه|رزومه)/.test(m)) return hit("/help");
    if (!conceptAsk && /چه\s+(دستورات|دستورهایی|دستورها|کمکی)/.test(m)) return hit("/help");
    if (!conceptAsk && (/(مهارت|توانایی|قابلیت)(هات|هایت|هاش|ها)?\s*(رو\s+)?(نشون|بگو|لیست)/.test(m) || /چه\s+(مهارت|توانایی|قابلیت|کارهایی|چیزهایی)/.test(m)) && !/(جدید\s+یاد|یادم\s+بده)/.test(m)) return hit("/skills");

    // Memory / knowledge listings — the LLM must never recite these.
    if (!conceptAsk && showAsk && /(حافظه\s*(من|خودم)|حافظهم|چی\s+یادته|چه\s+چیزهایی\s+یادته|درباره\s*من\s+چی)/.test(m) && !/(کامپیوتر|گوشی|موبایل|گفتگو)/.test(m)) return hit("/memory");
    if (!conceptAsk && showAsk && /(دانش\s*(یادگرفته|سیلوی|تو)|دانشت|دانسته\s*ها|چی\s+یاد\s+گرفتی|چیزی\s+که\s+یاد\s+گرفتی)/.test(m)) return hit("/knowledge", faTail.slice(0, 200));
    if (!conceptAsk && showAsk && /(لایه\s*شناختی|آمار\s*شناختی|وضعیت\s*شناختی)/.test(m)) return hit("/cogstats");

    // Erase intents, most-specific first: همهٔ کاربرها > دانش >
    // حافظهٔ خود کاربر > گفتگوی جاری. Confirm buttons stay in charge.
    if (/(حافظه\s*(همه|کل)|همه\s*(کاربرها|حافظه)|کل\s*دیتابیس|دیتابیس\s*کاربر)/.test(m) && /(پاک|ریست|حذف)/.test(m)) return hit("/memoryreset");
    if (/دانش/.test(m) && /(پاک|فراموش|حذف)/.test(m)) return hit("/forgetknowledge");
    if (/(حافظه\s*(من|خودم|بلندمدت)|درباره\s*من\s+چی\s+یادته|هرچی\s+درباره\s*من)/.test(m) && /(پاک|فراموش|حذف)/.test(m)) return hit("/forget");
    if (/(چت|گفتگو|مکالمه|حافظه\s*گفتگو)/.test(m) && /(پاک\s*کن|خالی\s*کن|از\s*اول\s*شروع)/.test(m)) return hit("/clear");

    // /learn: only with an inline body — bare «یاد بگیر» is the
    // learn-by-reply flow and must stay untouched.
    {
      const lm = m.match(/(?:یاد\s*بگیر|یادش\s*بگیر)(?:\s+و\s+نگه\s*دار)?\s*(?:[:؛]\s*|که\s+)(.+)$/);
      const body = faTail && /(یاد\s*بگیر|یادش\s*بگیر)/.test(m) ? faTail : (lm ? lm[1].trim() : "");
      if (body.length >= 3 && !/^(یاد\s*بگیر|نگه\s*دار)/.test(body)) return hit("/learn", body.slice(0, 4000));
    }

    // Prompt / SQL / table / sentiment / diff: body required.
    if (!conceptAsk && /(پرامپت|prompt)/i.test(m) && /(بهتر\s*کن|اصلاح\s*کن|بهینه\s*کن|درست\s*کن|بنویس|بساز|rewrite|improve)/i.test(m)) {
      let body = faTail;
      if (!body) {
        body = m
          .replace(/(این\s+پرامپت\s+رو\s*)?(بهتر\s*کن|اصلاح\s*کن|بهینه\s*کن|درست\s*کن)\s*/i, "")
          .replace(/پرامپت\s*(منو|من|این|رو|را)?\s*/i, "")
          .replace(/^(لطفا\s+)?/i, "")
          .trim();
      }
      body = cleanTailVerbs(body);
      if (body.length >= 3 && !/(پرامپت|prompt)/i.test(body.slice(0, 12))) return hit("/prompt", body.slice(0, 2000));
    }
    if (!conceptAsk && /(sql|اسکیوال|کوئری|query)/i.test(m) && /(بهینه|اصلاح|درست\s*کن|تحلیل|بررسی)/.test(m)) {
      const sel = text.match(/\b(?:SELECT|INSERT|UPDATE|DELETE)\b[\s\S]*$/i);
      const body = faTail || (sel ? sel[0].trim() : "");
      if (body.length >= 8) return hit("/sql", body.slice(0, 2000));
    }
    if (!conceptAsk && /(جدول\s*بساز|جدول\s*درست\s*کن|یه\s+جدول|یک\s+جدول)/.test(m)) {
      let body = faTail;
      if (!body) body = m.replace(/.*جدول\s*(?:بساز|درست\s*کن)?\s*(?:از\s*)?(?:این\s+داده\s*ها\s*)?[:؛]?\s*/i, "").trim();
      if (body.length >= 3) return hit("/table", body.slice(0, 4000));
    }
    if (!conceptAsk && /(لحن|حس\s+متن|احساسات\s+متن)/.test(m) && /(تحلیل\s*کن|آنالیز\s*کن|ارزیابی\s*کن|بگو)/.test(m)) {
      let body = faTail;
      if (!body) body = m.replace(/^(?:لطفا\s+)?لحن\s+(?:این\s+متن\s+رو\s+|اینو\s+رو\s+|متن\s+رو\s+)?(?:تحلیل\s*کن|آنالیز\s*کن|ارزیابی\s*کن|بگو)\s*[:؛]?\s*/i, "").trim();
      if (body.length >= 2 && !/(لحن|تحلیل)/.test(body)) return hit("/sentiment", body.slice(0, 2000));
    }
    if (!conceptAsk && /(مقایسه|تفاوت|فرق)/.test(m) && /(متن|دو)/.test(m)) {
      const body = faTail;
      if (body && (body.includes("|") || body.includes("---") || /\bVS\b/.test(body))) {
        return hit("/diff", body.replace("|", " VS ").slice(0, 4000));
      }
    }

    // Password / time / quote / doctor / self-heal / terminal.
    if (/(رمز|پسورد|گذرواژه)/.test(m) && /(قوی|امن|تصادفی|سخت|پیچیده)/.test(m) && /(بساز|تولید\s*کن|درست\s*کن|بده)/.test(m)) return hit("/password");
    if (/(امروز\s+(چندمه|چه\s+روزیه|تاریخ\s+چیه)|تاریخ\s+رو\s+بگو|تاریخ\s+امروز\s+چیه|الان\s+چه\s+تاریخیه)/.test(m)) return hit("/time");
    if (has("سخن روز") && /(بگو|نشون|بفرست)/.test(m)) return hit("/quote");
    if (/(خودترمیمی|self\s*-?\s*heal)/i.test(m)) return hit("/selfheal", /(اجرا|انجام|run)/i.test(m) ? "run" : "");
    if (!/(کدت|کد\s*خودت|کد\s*منبع)/.test(m) && /(تعمیر\s*کن|درستش\s*کن)/.test(m) && /(بات|خودت|سیلوی)/.test(m)) return hit("/selfheal", "run");
    if (!/(تعمیر|خودترمیمی)/.test(m) && /(بات|سیلوی).*?(چک\s*کن|سالمی|درست\s*کار\s*میکنه|کار\s*میکنه)/.test(m)) return hit("/doctor");
    if (/(ترمینال|terminal)/i.test(m) && !conceptAsk) {
      if (faTail) return hit("/term", faTail.slice(0, 500));
      if (/(باز\s*کن|رو\s*باز\s*کن|اجرا\s*کن|نشون\s*بده)/.test(m)) return hit("/term");
    }

    // Owner self-rules & improvement proposals (gated downstream).
    if (/(قانون|قوانین)/.test(m) && /(مالک|رفتاری|سیلوی)/.test(m)) {
      if (/(پاک|حذف)/.test(m)) return hit("/clearselfrules");
      if (showAsk) return hit("/selfrules");
      if (faTail && /(بذار|ثبت|بنویس|اضافه)/.test(m)) return hit("/selfrule", faTail.slice(0, 1000));
    }
    // Bot-directed rule without the مالک word («یه قانون بذار: کوتاه جواب بده»).
    if (/قانون/.test(m) && /(بذار|ثبت\s*کن)/.test(m) && faTail && /(جواب|پاسخ|رفتار)/.test(faTail)) {
      return hit("/selfrule", faTail.slice(0, 1000));
    }
    if (/پیشنهاد/.test(m)) {
      const delN = dm.match(/پیشنهاد[\s\S]*?(\d{1,3})(?!\d)[\s\S]*?(حذف|پاک)/)
        || dm.match(/پیشنهاد[\s\S]*?(حذف|پاک)[\s\S]*?(\d{1,3})(?!\d)/);
      const num = delN ? (/^\d+$/.test(delN[1]) ? delN[1] : delN[2]) : "";
      if (num && /(حذف|پاک)/.test(m)) return hit("/delpropose", num);
      if (showAsk && /(پیشنهادها|پیشنهادهای)/.test(m)) return hit("/proposals");
      if (faTail && /(ثبت|بنویس|اضافه)/.test(m)) return hit("/propose", faTail.slice(0, 1000));
    }

    // VPS surface (owner-gated downstream by agentGateReply).
    if (/(سرور|vps)/i.test(m) && /(وضعیت|آنلاین|در\s*دسترس|زنده|سلامت)/.test(m) && !/(اجرا|بزن|دستور\s*بده)/.test(m)) return hit("/vpsstatus");
    if (/(ابزار|tools?)/i.test(m) && /(ایجنت|agent)/i.test(m) && showAsk) return hit("/vpstools");
    // ls before the generic /vps runner further below.
    if (/(فایل|پوشه)/.test(m) && /(سرور|vps|وی\s*پی\s*اس)/i.test(m) && /(لیست|فهرست|نشون|ببین)/.test(m)) {
      const tick = text.match(/`([^`\n]+)`/);
      const pTok = tick ? tick[1] : (text.match(/[\w.-]+\/[^\s]*|[\w.-]+\.[a-zA-Z0-9]{1,5}\b/)?.[0] || "");
      return hit("/vpsls", pTok && pTok !== "vps" ? pTok.slice(0, 200) : "");
    }
    if (/(پلن|plan)/i.test(m) && /(سرور|vps|اجرا|لیست|نشون|بگو|وضعیت|ادامه|list|status|resume)/i.test(m)) {
      const idTok = (dm.match(/[A-Za-z0-9_-]{4,}/g) || []).find((t) => /[A-Za-z_]/.test(t) && !/^(plan|vps|list|status|resume|run)$/i.test(t));
      if (faTail && /(ls|read|grep|term|browse|shot)\s*:/i.test(faTail)) return hit("/vpsplan", `run ${faTail}`.slice(0, 1000));
      if (/(ادامه|resume)/i.test(m) && idTok) return hit("/vpsplan", `resume ${idTok}`);
      if (/(وضعیت|status)/i.test(m) && idTok) return hit("/vpsplan", `status ${idTok}`);
      if (showAsk || /list/i.test(m)) return hit("/vpsplan", "list");
    }
    if (/(فید|rss)/i.test(m)) {
      const urlTok2 = text.match(/https?:\/\/[^\s"'<>]+/i)?.[0] || "";
      if (urlTok2 && /(اضافه|ثبت|جدید)/.test(m)) return hit("/vpsfeeds", `add ${urlTok2}`.slice(0, 600));
      if (/(حذف|پاک)/.test(m)) {
        const t = urlTok2 || dm.match(/\b(\d{1,3})\b/)?.[1] || "";
        if (t) return hit("/vpsfeeds", `del ${t}`);
      }
      if (/(اسکن|تازه\s*ها|بررسی)/.test(m)) return hit("/vpsfeeds", "scan");
      if (showAsk) return hit("/vpsfeeds", "");
    }
    if (/(پی\s*دی\s*اف|pdf)/i.test(m)) {
      const pTok = (text.match(/[\w.\/-]+\.pdf\b/i) || [])[0] || "";
      if (pTok) {
        const arrowIdx = text.indexOf("=>");
        if (arrowIdx > 0) {
          const after = text.slice(text.indexOf(pTok) + pTok.length, arrowIdx).trim();
          const newText = text.slice(arrowIdx + 2).trim();
          if (after && newText) return hit("/vpspdf", `replace ${pTok} ${after} => ${newText}`.slice(0, 800));
        }
        if (/(متن|استخراج|بکش|بیرون|بخوان|extract)/i.test(m)) return hit("/vpspdf", `extract ${pTok}`);
        if (/(مشخصات|اطلاعات|info)/i.test(m)) return hit("/vpspdf", `info ${pTok}`);
      }
    }
    // Guarded file write: path + content in the same message only;
    // without them there is nothing honest to queue.
    if (/(سرور|vps)/i.test(m) && /(فایل|متن)/.test(m) && /(بنویس|ذخیره\s*کن)/.test(m)) {
      const body = faTail;
      if (body) {
        const sp = body.indexOf(" ");
        const p0 = sp > 0 ? body.slice(0, sp).trim() : "";
        const content = sp > 0 ? body.slice(sp + 1).trim() : "";
        if (p0 && content && (/[\w.-]+\.[a-zA-Z0-9]{1,5}$/.test(p0) || p0.includes("/"))) {
          return hit("/vpswrite", `${p0}\n${content}`.slice(0, 4000));
        }
      }
    }
    if (/(نتیجه|خروجی|جواب)/.test(m) && /(سرور|vps|ایجنت|کار|job)/i.test(m) && /(بیار|بده|نشون|بفرست|دوباره)/.test(m)) {
      const tok = (text.match(/\bjob-[a-z0-9]+-[a-z0-9]+\b/i)?.[0] || "")
        || ((text.match(/[A-Za-z0-9_-]{8,}/g) || []).find((t) => /[A-Za-z]/.test(t) && /\d/.test(t) && !/^(result|vps|agent|server)$/i.test(t)) || "");
      if (tok) return hit("/vpsresult", tok);
    }
    // Interactive VPS browser session (explicit session words only —
    // plain «باز کن» stays with the /browse rendered-page read).
    if (/(مرورگر\s+تعاملی|مرورگر\s+سرور|جلسه\s+مرورگر)/.test(m)) {
      const um = text.match(/https?:\/\/[^\s"'<>]+/i)?.[0] || (text.match(/\b[a-z0-9-]+\.[a-z]{2,}(?:\/[^\s"'<>]*)?/i)?.[0] || "");
      return hit("/vpsbrowser", um ? `open ${um}` : "");
    }
    if (/(مرورگر|صفحه)/.test(m) && /(ببند|خاموش\s*کن|تموم\s*کن)/.test(m) && /(تعاملی|سرور|مرورگر)/.test(m)) return hit("/vpsbrowser", "close");
    {
      const refTok = text.match(/@[A-Za-z]*e\d+\b/i)?.[0] || text.match(/\be\d+\b/i)?.[0] || "";
      if (refTok && /کلیک\s*کن/.test(m)) return hit("/vpsbrowser", `click ${refTok}`);
      if (refTok && /(پر\s*کن|وارد\s*کن|بنویس)/.test(m)) {
        const ft = faTail || (text.includes("=>") ? text.slice(text.indexOf("=>") + 2).trim() : "");
        if (ft) return hit("/vpsbrowser", `fill ${refTok} => ${ft}`.slice(0, 1000));
      }
    }
    if (/(ردتیم|red\s*-?\s*team)/i.test(m) && /(بسته|ارزیابی|بساز|ساخت|تولید)/.test(m)) {
      const pTok = text.match(/`([^`\n]+)`/)?.[1] || "";
      return hit("/redevalpack", pTok.slice(0, 200));
    }

    // Workflow recipes by their Persian names — the word «رسپی»
    // is optional when the task itself names the recipe.
    if (/(رسپی|recipe)/i.test(m)
      || (/(گزارش\s*(تحقیق|پژوهش)|تحقیق\s*کامل)/i.test(m) && /(بنویس|بساز|تهیه\s*کن|اجرا\s*کن)/.test(m))
      || (/(اسپرینت|sprint\s*plan)/i.test(m) && /(طراحی|بساز|بنویس|برنامه)/.test(m))) {
      if (/(ریسک\s*انتشار|بررسی\s*ریسک|release\s*risk)/i.test(m)) {
        return hit("/recipe", faTail ? `release-risk-check ${faTail}`.slice(0, 1000) : "release-risk-check");
      }
      const aboutM = m.match(/(?:درباره|در\s*مورد)\s+(.+)$/);
      if (/(گزارش\s*(تحقیق|پژوهش|کامل)|تحقیق\s*کامل|research\s*report)/i.test(m)) {
        const topic = (faTail || (aboutM ? aboutM[1].trim() : "")).replace(/\s*(رو\s+)?(بنویس|بساز|تهیه\s*کن)\s*[؟?]?$/, "").trim();
        return hit("/recipe", topic ? `research-report ${topic}`.slice(0, 1000) : "research-report");
      }
      if (/(اسپرینت|چابک|sprint)/i.test(m)) {
        const task = (faTail || (aboutM ? aboutM[1].trim() : "")).replace(/\s*(رو\s+)?(بنویس|بساز|طراحی\s*کن|تهیه\s*کن)\s*[؟?]?$/, "").trim();
        return hit("/recipe", task ? `sprint-plan ${task}`.slice(0, 1000) : "sprint-plan");
      }
      if (showAsk) return hit("/recipes");
    }
  }

  // JWT by shape — distinctive enough on its own.
  const jwt = text.match(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/);
  if (jwt) return hit("/jwt", jwt[0]);

  // Hash *computation* ("هش کن: hello") must precede identification,
  // whose gate also contains the bare word هش.
  if (/(?:هش|hash|md5|sha-?256|sha-?1)\s*(?:کن|بگیر|بساز|محاسبه\s*کن)/i.test(m)) {
    let cand = tailAfterSep(text);
    if (!cand) {
      const mm = m.match(/(?:هش|hash|md5|sha-?256|sha-?1)\s*(?:کن|بگیر|بساز|محاسبه\s*کن)\s*[:؛]?\s*(.+)$/i);
      cand = mm ? mm[1].trim() : "";
    }
    cand = cand.split(/\s+/)[0] || "";
    if (cand && cand.length >= 1 && cand.length <= 500) return hit("/hash", cand);
  }

  // Hash by shape, gated on asking about it.
  const hash = text.match(/\$2[aby]\$\d{2}\$[\w./+]{53}|\$argon2(?:id|i)\$[\w$+/=.-]+|\$6\$[\w./]+|\b[0-9a-fA-F]{32}\b|\b[0-9a-fA-F]{40}\b|\b[0-9a-fA-F]{56}\b|\b[0-9a-fA-F]{64}\b|\b[0-9a-fA-F]{96}\b|\b[0-9a-fA-F]{128}\b/);
  if (hash && has("هش", "hash", "این چیه", "شناسایی کن", "چی هست")) return hit("/hashid", hash[0]);

  // Telegram proxy request ("پروکسی بده", "پروکسی تلگرام خفن
  // بده"): the /proxy handler answers with edge-tested MTProto
  // proxies. The bare topic stays conversational ("پروکسی چیه؟"
  // explains, it does not fetch).
  {
    const proxyWord = /(پروکسی|پراکسی|proxy|mtproto)/i.test(m);
    const askish = /(بده|بفرست|میخوام|لازم|پیدا کن|سریع|سرعت|پینگ|خفن|ضد تحریم|فیلتر|تلگرام|telegram|give|send|need|want|fast)/i.test(m);
    const questionish = /(چیه|چی هست|یعنی چی|معنی|توضیح|what is)/i.test(m);
    const wordCount = m.split(/\s+/).filter(Boolean).length;
    if (proxyWord && !questionish && (askish || wordCount <= 2)) {
      return hit("/proxy", /(تازه|جدید|همین الان|new|fresh|refresh)/i.test(m) ? "fresh" : "");
    }
  }

  // VPS file *send* ("روی VPS فایل X رو بفرست") — must precede the
  // generic /vps runner below; the handler re-checks the owner gate.
  if (/(روی\s*(وی\s*پی\s*اس|vps|سرورم|سرور)|توی\s+سرور|داخل\s+سرور)/i.test(m) && /(بفرست|ارسال\s*کن|send)/i.test(m)) {
    let pathArg = "";
    const tickS = text.match(/`([^`\n]+)`/);
    if (tickS) pathArg = tickS[1].trim();
    if (!pathArg) pathArg = tailAfterSep(text);
    if (!pathArg) {
      const toks = text.match(/[\w.\-\/]+\.[a-zA-Z0-9]{1,5}\b/g) || [];
      pathArg = toks.length ? toks[toks.length - 1] : "";
    }
    if (pathArg && (pathArg.includes(".") || pathArg.includes("/")) && pathArg.length <= 300) return hit("/vpssend", pathArg, "medium");
  }

  // Cycle 173: «کانفیگ ترکیبی» = combined multi-path config built from
  // the stored subscription (owner-gated handler), never the LLM.
  if (/(کانفیگ|config)/i.test(m) && /(ترکیبی|چندمسیره|combined)/i.test(m)) {
    return hit("/combocfg", "", "high");
  }

  // Cycle 171: «کانفیگ آماده» = instant ready-config pack from the
  // Worker (owner-gated handler), never the LLM, no VPS round-trip.
  if (/(کانفیگ|config)/i.test(m) && /(آماده|ready)/i.test(m)) {
    return hit("/readyconfig", "", "high");
  }

  // Cycle 131: «کانفیگ بده» really builds one — deterministic
  // route to the /makecfg handler (owner-gated), never the LLM.
  if (/(کانفیگ|config)/i.test(m) && /(بده|بساز|ساخت|درست\s*کن|بفرست|میخوام|تولید\s*کن|give\s*me|make|build|create)/i.test(lower)) {
    return hit("/makecfg", "", "high");
  }

  // VPS work (the /vps handler re-checks the owner gate downstream).
  if (/(روی\s*(وی\s*پی\s*اس|vps|سرورم|سرور)|توی\s+سرور|داخل\s+سرور)/i.test(m)) {
    let cmd = "";
    const tick = text.match(/`([^`\n]+)`/);
    if (tick) cmd = tick[1].trim();
    if (!cmd) cmd = tailAfterSep(text);
    if (!cmd) {
      cmd = m
        .replace(/.*?(?:روی\s*(?:وی\s*پی\s*اس|vps|سرورم|سرور)|توی\s+سرور|داخل\s+سرور)/i, "")
        .replace(/^\s*(دستور\s*)?/, "")
        .replace(/\s+(رو\s+)?(اجرا|بزن)\s*(کن)?\s*$/i, "")
        .replace(/\s+را\s+(اجرا|بزن)\s*(کن)?\s*$/i, "")
        .trim();
    }
    if (cmd && cmd.length >= 2 && cmd.length <= 500) return hit("/vps", cmd, "medium");
  }

  const urlTok = text.match(/https?:\/\/[^\s"'<>]+/i);
  const domainTok = text.match(/\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|io|co|app|xyz|info|biz|site|shop|me|cc|top|club|ir|uk|de|dev)(?:\/[^\s"'<>]*)?/i);
  const siteArg = (urlTok && urlTok[0]) || (domainTok && domainTok[0]) || "";

  if (siteArg && has("مشابه", "lookalike", "تایپ‌اسکوات", "تایپ اسکوات", "typosquat", "دامنه جعلی", "جعل دامنه", "دامنه فیک")) {
    return hit("/lookalike", siteArg.replace(/^https?:\/\//i, "").split("/")[0]);
  }
  if (siteArg && has("dns", "دی‌ان‌اس", "دی ان اس", "رکورد دامنه")) {
    return hit("/dnscheck", siteArg.replace(/^https?:\/\//i, "").split("/")[0]);
  }
  if (siteArg && has("کوکی", "cookie", "cookies")) {
    return hit("/cookies", siteArg);
  }
  if (siteArg && has("هدر", "header", "امنیت سایت", "بررسی امنیتی", "security header")) {
    return hit("/headers", siteArg);
  }
  if (siteArg && has("محتوای صفحه", "متن صفحه", "صفحه رو بگیر", "صفحه رو بیار", "صفحه رو بخون", "fetch the page", "fetch this page", "get the page")) {
    return hit("/fetch", siteArg);
  }
  // Cycle 102: the explicit fetch verb with any URL in the message
  // («فچ کن <url>», «این صفحه رو بخون <url>») — a real tool run, not
  // an AI promise. Security-ish intents keep their earlier handlers.
  if (siteArg && has("فچ", "fetch", "دریافت کن", "دریافت کنید", "بخون", "بخوان", "بخونید", "بخوانید", "مطالعه کن", "مطالعه کنید")) {
    return hit("/fetch", siteArg);
  }
  if (siteArg && has("مشکوک", "فیشینگ", "phishing", "suspicious", "امن هست", "امن است", "لینک امنه", "چک کن این لینک", "این لینک رو چک")) {
    return hit("/url", siteArg);
  }

  // Code tools require a fenced block (precision over recall).
  const fence = text.match(/```(?:[a-zA-Z0-9_-]*)\n?([\s\S]*?)```/);
  const codeBody = fence ? fence[1].trim() : "";
  if (codeBody) {
    if (has("راز", "secret", "کلید لورفته", "رمز لورفته", "leaked", "نشتی داده", "credential")) return hit("/secretscan", codeBody);
    if (has("اسکن کد", "اشکال امنیتی", "آسیب‌پذیری", "کد رو اسکن", "codescan", "امنیت کد", "مشکل امنیتی")) return hit("/codescan", codeBody);
    if (has("ریویو", "review", "بازبینی کن")) return hit("/review", codeBody);
    if (has("فشرده کن", "minify", "فشرده‌سازی کن")) return hit("/minify", codeBody);
    if (has("کامیت", "commit")) return hit("/commit", codeBody);
    if ((codeBody.startsWith("{") || codeBody.startsWith("[")) && has("json", "جیسون", "فرمت کن", "مرتب کن", "format")) return hit("/json", codeBody);
  }
  // Unfenced JSON blob + format intent.
  if (has("json", "جیسون") && has("فرمت کن", "مرتب کن", "format", "درست کن")) {
    const jb = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (jb && jb[0].includes(":") && jb[0].length >= 8) return hit("/json", jb[0].trim());
  }

  if (has("تحلیل حمله", "نقشه حمله", "mitre", "چه تکنیکی", "تکنیک حمله")) return hit("/attack", text);

  // Password-strength audit: explicit phrase + candidate after a separator.
  if (has("قدرت رمز", "قدرت پسورد", "بررسی رمز", "چک کردن رمز", "password strength")) {
    const cand = tailAfterSep(text).split(/\s+/)[0] || "";
    if (cand.length >= 4 && (/\d/.test(cand) || cand.length >= 8)) return hit("/passaudit", cand);
  }

  const ip = dm.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
  if (ip && has("آی‌پی", "آی پی", "ip address", "this ip", "این آی‌پی")) return hit("/ip", ip[0]);

  // --- Cycle 20: mid-sentence natural triggers for the prefix-only
  // tools (draw/tts/qr/summarize/stats/hash/base64/convert/color/
  // cron/regex/remember/quote/export). Handlers expect the canonical
  // "/cmd args" shape, which hit() produces. ---

  // Image generation: "یه عکس از گربه بساز", "عکس بساز از X", "draw a cat".
  {
    const faDraw = [
      /(?:عکس|تصویر|نقاشی)\s*(?:بساز|درست\s*کن|بکش|تولید\s*کن)(?:\s+از|\s+درباره)?\s+(.+)$/,
      /(?:بساز|درست\s*کن|بکش)\s*(?:یه\s+|یک\s+)?(?:عکس|تصویر|نقاشی)(?:\s+از)?\s+(.+)$/,
      /(?:یه|یک)\s+(?:عکس|تصویر|نقاشی)(?:\s+از)?\s+(.+?)\s*(?:بساز|درست\s*کن|بکش)\s*(?:برام)?\s*$/,
      /(?:عکس|تصویر|نقاشی)\s+(.+?)\s*(?:بساز|درست\s*کن|بکش)\s*(?:برام)?\s*$/,
    ];
    const drawStop = new Set(["رو", "را", "این", "اون", "آن", "من", "چی"]);
    for (const pat of faDraw) {
      const mm = m.match(pat);
      if (mm) {
        const prompt = cleanTailVerbs(mm[1]);
        if (prompt.length >= 3 && !drawStop.has(prompt)) return hit("/draw", prompt);
      }
    }
    const enDraw = text.match(/(?:can you\s+|please\s+)?(?:draw|generate|make|create)\s+(?:an?\s+)?(?:image|picture|photo)(?:\s+of)?\s+(.+)$/i);
    if (enDraw) {
      const prompt = enDraw[1].replace(/\s*(?:for me|please)\s*$/i, "").replace(/\?\s*$/, "").trim();
      if (prompt.length >= 2) return hit("/draw", prompt);
    }
  }

  // Voice settings (/voice): interactive Piper & Whisper menu
  if (has("تنظیمات ویس", "تنظیمات صدا", "صدای بات رو عوض", "پاسخ ویسی", "پاسخ صوتی خودکار", "voice settings", "voice mode")) {
    if (has("روشن", "فعال", "همیشه", "enable", "on")) return hit("/voice", "on");
    if (has("خاموش", "غیرفعال", "disable", "off")) return hit("/voice", "off");
    if (has("خودکار", "auto")) return hit("/voice", "auto");
    return hit("/voice");
  }

  // Questions asking Sylvie to answer/explain in voice ("با ویس جواب بده: ...")
  // must stay out of /tts so the LLM runs first and speaks its reply.
  if (detectVoiceReplyIntent(text)) return null;

  // Text-to-speech: "اینو با صدا بخون: ...", "ویس بده:", "read it
  // aloud: ...". Cycle 51 fixes: (a) extraction runs on the raw
  // text where \s misses نیم‌فاصله, so voice phrases tolerate ZWNJ;
  // (b) female/male voice phrases anywhere in the message become
  // a "با صدای ..." prefix in the /tts args (pipeline strips them
  // and picks the voice); (c) body-before-phrase ("اینو ویس بده")
  // via phrase stripping on the normalized text; (d) a bare voice
  // request rewrites to bare "/tts" — the handler then asks for
  // the text and speaks the next plain message. A bare "بخون"
  // still stays with the LLM (it usually means "explain this").
  {
    const voiceTail51 = "(?:زن|مرد|دخترانه|مردانه|خانم|پسرانه)";
    const said51 = "(?:بخون|بگو|تلفظ\\s*کن|بخوان)";
    const ttsHit51 = new RegExp(
      `(?:با\\s*صدا(?:ی\\s*${voiceTail51})?|بلند)\\s*${said51}`
      + `|${said51}[^:؛]{0,24}با\\s*صدا`
      + `|read\\s+(?:it\\s+)?aloud`
      + `|ویس\\s*(?:بده|بفرست|بساز|بگیر|کن|بدی)`
      + `|به\\s*صورت\\s*(?:ویس|صوتی)`
      + `|تبدیل[^:؛]{0,16}ویس`
      + `|صدا\\s*بده`
      + `|صوتی[^:؛]{0,12}بفرست`, "i").test(m);
    if (ttsHit51) {
      const voicePrefix51 = /صدای\s*(?:مرد|پسرانه)|مردانه/.test(m)
        ? "با صدای مرد "
        : (/صدای\s*(?:زن|دخترانه|خانم)|دخترانه/.test(m) ? "با صدای زن " : "");
      const voiceOnly51 = (s2) => /^(?:با\s*صدای\s*(?:زن|مرد|دخترانه|مردانه|خانم|پسرانه)\s*)?(?:ویس\s*(?:بده|بفرست|بساز|بگیر|کن|بدی)|صدا\s*بده|به\s*صورت\s*(?:ویس|صوتی)|صوتی\s*بفرست|تبدیل\s*به\s*ویس\s*کن?)\s*[:؛]?$/.test(normFa(s2));
      let body = tailAfterSep(text);
      if (body && voiceOnly51(body)) body = "";
      if (!body) {
        const vm = text.match(/(?:ویس[\s\u200c]*(?:بده|بفرست|بساز|بگیر|کن|بدی)|صدا[\s\u200c]*بده|به[\s\u200c]*صورت[\s\u200c]*(?:ویس|صوتی)|تبدیل[\s\u200c]*[^:؛]{0,16}ویس|صوتی[\s\u200c]*بفرست)\s*[:؛]?\s*(.+)$/i);
        body = vm ? vm[1].trim() : "";
        if (body && voiceOnly51(body)) body = "";
      }
      if (!body) {
        const mm = text.match(/read\s+(?:it\s+)?aloud\s*[:؛]?\s*(.+)$/i);
        body = mm ? mm[1].trim() : "";
      }
      if (!body) {
        // Body before the phrase ("این متن رو ویس بده"): strip the
        // voice request and polite lead-ins from normalized text.
        let cand51 = m
          .replace(new RegExp(`ویس\\s*(?:بده|بفرست|بساز|بگیر|کن|بدی)|صدا\\s*بده|به\\s*صورت\\s*(?:ویس|صوتی)|تبدیل[^:؛]{0,16}ویس|صوتی[^:؛]{0,12}بفرست|با\\s*صدا(?:ی\\s*${voiceTail51})?(?:\\s*${said51})?|بلند\\s*(?:بخون|بگو)|${said51}`, "gi"), " ")
          .replace(/\s+/g, " ")
          .trim();
        cand51 = cand51
          .replace(/^(?:لطفا\s+|می\s*(?:تونی|شه)\s+|این\s*متن\s*(?:رو|را)?\s*|اینو\s*(?:رو\s*)?|این\s+|یه\s+)+/i, "")
          .replace(/[:؛]\s*$/, "")
          .trim();
        if (cand51.length >= 2 && /[^\s:؛]/.test(cand51)) body = cand51;
      }
      if (body && body.length >= 2) return hit("/tts", (voicePrefix51 + body).slice(0, 600));
      return hit("/tts", voicePrefix51.trim());
    }
  }

  // Summarize: needs a real body in the same message (>=60 chars);
  // a bare follow-up "خلاصه‌ش کن" stays with the LLM, which has the
  // chat context the /summarize handler does not.
  if (has("خلاصه کن", "خلاصهاش کن", "چکیده بساز", "summarize")) {
    let body = tailAfterSep(text);
    if (!body || body.length < 60) {
      const stripped = m
        .replace(/\s*(?:رو\s+|را\s+)?(?:خلاصه\s*کن|خلاصهاش\s*کن|چکیده\s*بساز|summarize)\s*(?:کن\s*)?(?:برام\s*)?$/i, "")
        .replace(/^(?:لطفا\s+|می(?:تونی|شه)\s+)?(?:این\s+متن\s+رو\s+|اینو\s+رو\s+|این\s+متن\s+|اینو\s+|متن\s+رو\s+)?(?:خلاصه\s*کن|خلاصهاش\s*کن|چکیده\s*بساز|summarize)\s*(?:این\s+متن\s+رو\s+|اینو\s+رو\s+|این\s+متن\s+|اینو\s+)?[:؛]?\s*/i, "")
        .trim();
      if (stripped.length >= 80) body = stripped;
    }
    if (body && body.length >= 60) return hit("/summarize", body.slice(0, 4000));
  }

  // QR code: "برای این لینک کیوآر بساز", "make a QR code for X".
  if (has("کیوآر", "کیو آر", "qr code", "qrcode") && has("بساز", "درست کن", "تولید کن", "make", "create", "generate")) {
    let args = (urlTok && urlTok[0]) || tailAfterSep(text);
    if (!args) {
      const mm = m.match(/(?:برای|for)\s+(.+?)(?:\s+(?:بساز|درست\s*کن|تولید\s*کن|make|create|generate))?\s*(?:برام)?\s*$/i);
      if (mm) args = cleanTailVerbs(mm[1]);
    }
    args = args ? cleanTailVerbs(args).split(/\s+/).join(" ").slice(0, 300) : "";
    if (args) return hit("/qr", args);
  }

  // Word statistics: "تعداد کلمه‌های این متن: ...".
  if (has("تعداد کلمه", "شمار کلمات", "شمارش کلمات", "آمار متن", "word count")) {
    const body = tailAfterSep(text);
    if (body.length >= 10) return hit("/stats", body);
  }

  // Base64 encode/decode (the handler auto-detects direction).
  {
    const dmLower = dm.toLowerCase();
    const b64Trigger = dmLower.includes("base64") || /(?:^|\s)b64(?:\s|:|؛|$)/.test(dmLower) || dmLower.includes("بیس 64") || dmLower.replace(/ /g, "").includes("بیس64") || /(?:دیکود|decode|انکود|encode)\s*کن/i.test(m);
    if (b64Trigger) {
      let body = tailAfterSep(text);
      if (!body) {
        const mm = dm.match(/(?:بیس\s*64|base64|b64)\s*(?:کن|بگیر|بساز|decode|encode)?\s*[:؛]?\s*(.+)$/i);
        body = mm ? mm[1].trim() : "";
      }
      body = (body || "").split(/\s+/)[0] || "";
      if (body.length >= 2) return hit("/base64", body);
    }
  }

  // Unit conversion: "۱۵ کیلومتر چند مایله؟" -> "/convert 15 کیلومتر به مایل".
  {
    const groups = [
      new Set(["متر", "کیلومتر", "سانتیمتر", "میلیمتر", "مایل", "فوت", "اینچ", "یارد", "m", "km", "cm", "mm", "mi", "mile", "miles", "ft", "in", "yd", "meter", "meters", "kilometer", "kilometers", "centimeter", "millimeter", "foot", "feet", "inch", "inches", "yard", "yards"]),
      new Set(["گرم", "کیلوگرم", "میلیگرم", "پوند", "اونس", "تن", "g", "kg", "mg", "lb", "lbs", "oz", "ton", "gram", "grams", "kilogram", "kilograms", "milligram", "pound", "pounds", "ounce", "ounces"]),
      new Set(["بایت", "کیلوبایت", "مگابایت", "گیگابایت", "ترابایت", "b", "kb", "mb", "gb", "tb", "byte", "bytes", "kilobyte", "megabyte", "gigabyte", "terabyte"]),
      new Set(["سلسیوس", "سانتیگراد", "فارنهایت", "کلوین", "c", "f", "k", "celsius", "fahrenheit", "kelvin"]),
    ];
    const cv = dm.match(/(\d+(?:\.\d+)?)\s*([a-zA-Zآ-ی°]+)\s*(?:به|چند|to)\s*([a-zA-Zآ-ی°]+)/i);
    if (cv) {
      const cleanU = (u) => u.toLowerCase().replace(/(ه|است)$/, "");
      const from = cleanU(cv[2]);
      const to = cleanU(cv[3]);
      if (groups.some((g) => g.has(from) && g.has(to))) return hit("/convert", `${cv[1]} ${from} به ${to}`);
    }
  }

  // Color code: "این رنگ #FF5733 چیه؟".
  {
    const hexTok = text.match(/#[0-9a-fA-F]{6}\b|\brgb\s*\([^)]+\)/i) || (has("رنگ", "color") ? text.match(/\b[0-9a-fA-F]{6}\b/) : null);
    if (hexTok && has("رنگ", "color", "hex", "کد رنگ")) return hit("/color", hexTok[0]);
  }

  // Cron expression: five cron fields + a cron/meaning gate.
  if (has("کرون", "cron", "زمانبندی", "زمان‌بندی", "schedule", "یعنی چی")) {
    const toks = dm.split(/\s+/).map((t) => t.replace(/[؟?.,]+$/, ""));
    for (let i = 0; i + 4 < toks.length; i++) {
      const cand = toks.slice(i, i + 5);
      if (cand.every((t) => /^[\d\*\/,-]+$/.test(t)) && cand.filter((t) => t.includes("*")).length >= 2) {
        return hit("/cron", cand.join(" "));
      }
    }
  }

  // Regex explainer: "این ریجکس یعنی چی: ^\d+$" or backticked pattern.
  if (has("ریجکس", "regex")) {
    let pat = "";
    const tick = text.match(/`([^`\n]+)`/);
    if (tick) pat = tick[1].trim();
    if (!pat) pat = tailAfterSep(text);
    if (!pat) {
      const mm = m.match(/(?:ریجکس|regex)\s*(?:یعنی\s*چی)?\s*[:؛]?\s*(.+)$/i);
      pat = mm ? mm[1].trim() : "";
    }
    if (pat && pat.length >= 1 && pat.length <= 300) return hit("/regex", pat);
  }

  // Memory: "به خاطر بسپار: ...", "یادت باشه که ...".
  {
    const rem1 = m.match(/(?:به\s*خاطر\s*بسپار|به\s*حافظهات\s*بسپار)[:؛]?\s*(.+)$/);
    const rem2 = m.match(/یادت\s*باشه\s*که\s+(.+)$/);
    let body = (rem1 || rem2) ? (tailAfterSep(text) || (rem1 && rem1[1]) || (rem2 && rem2[1]) || "") : "";
    body = body.replace(/^که\s+/, "").trim();
    body = body.replace(/\s*(?:رو\s+)?(?:به\s*خاطر\s*بسپار)\s*$/i, "").trim();
    if (body.length >= 3) return hit("/remember", body);
  }

  if (has("جمله انگیزشی", "جملهٔ انگیزشی", "سخن انگیزشی", "انگیزشی بگو", "motivational quote", "سخن روز")) return hit("/quote");

  if (has("خروجی چت", "دانلود چت") || /(?:چت|گفتگو|مکالمه).{0,20}(?:خروجی\s*بگیر|دانلود\s*کن|اکسپورت\s*کن)/.test(m)) return hit("/export");

  // Media sending from public URLs ("این ویدیو رو بفرست <url>"):
  // /send resolves kind per extension; albums when >=2 URLs.
  {
    const mediaUrls = [...text.matchAll(/https?:\/\/[^\s"'<>]+/gi)].map((x) => x[0]);
    if (mediaUrls.length && has("بفرست", "ارسال کن", "send this", "send the") && has("عکس", "تصویر", "ویدیو", "فیلم", "آهنگ", "موسیقی", "ویدئو", "فایل", "استیکر", "گیف", "photo", "video", "song", "music", "file", "sticker", "gif", "clip")) {
      let kindPrefix = "";
      if (has("استیکر", "sticker")) kindPrefix = "sticker ";
      else if (has("گیف", "animation", "gif")) kindPrefix = "animation ";
      else if (has("ویس", "voice")) kindPrefix = "voice ";
      return hit("/send", kindPrefix + mediaUrls.slice(0, 10).join(" "));
    }
  }

  // Reverse-engineering triage: needs a concrete blob (backtick,
  // colon tail, or a long hex/base64 token) in the same message.
  {
    const reBody = () => {
      const tick = text.match(/`([^`\n]+)`/);
      if (tick && tick[1].trim()) return tick[1].trim();
      const tail = tailAfterSep(text);
      if (tail) return tail;
      const blob = text.match(/\b(?:[0-9a-fA-F]{16,}|[A-Za-z0-9+/]{16,}={0,2})\b/);
      return blob ? blob[0] : "";
    };
    if (has("رشته‌های مخفی", "استخراج رشته", "رشته ها رو دربیار", "strings")) { const b = reBody(); if (b) return hit("/strings", b); }
    if (has("هگزدامپ", "hexdump", "هگز دامپ")) { const b = reBody(); if (b) return hit("/hexdump", b); }
    if (has("آنتروپی", "entropy")) { const b = reBody(); if (b) return hit("/entropy", b); }
    if (has("این چه فایلیه", "چه نوع فایلی", "file type", "magic bytes", "امضای فایل", "شناسایی فایل")) { const b = reBody(); if (b) return hit("/magic", b); }
  }

  if (has("تاس بنداز", "تاس بریز", "یه تاس", "roll the dice", "throw a dice")) return hit("/dice");

  if (has("نظرسنجی بساز", "نظرسنجی درست کن", "create a poll", "make a poll")) {
    let body = tailAfterSep(text);
    if (!body) {
      const mm = m.match(/(?:نظرسنجی\s*(?:بساز|درست\s*کن)|create a poll|make a poll)\s*[:؛]?\s*(.+)$/i);
      body = mm ? mm[1] : "";
    }
    const qIndex = body.indexOf("؟");
    if (qIndex >= 0) {
      const question = body.slice(0, qIndex + 1).trim();
      const options = body.slice(qIndex + 1).split(/[|،,]/).map((x) => x.trim()).filter(Boolean);
      if (question && options.length >= 2) return hit("/poll", [question, ...options].slice(0, 11).join(" | "));
    }
    const parts = body.split(/[|،,]/).map((x) => x.trim()).filter(Boolean);
    if (parts.length >= 3) return hit("/poll", parts.slice(0, 11).join(" | "));
  }

  // Website screenshots ("یه اسکرین شات بگیر بفرست" + url/brand):
  // a bare screenshot request must never fall through to an LLM
  // refusal — with no target the /shot handler asks for the link.
  {
    const BRAND_SITES = {
      "دیجیکالا": "www.digikala.com",
      "گوگل": "www.google.com",
      "یوتیوب": "www.youtube.com",
      "اینستاگرام": "www.instagram.com",
      "آپارات": "www.aparat.com",
      "تلگرام": "web.telegram.org",
      "ورزش سه": "www.varzesh3.com",
      "خبرآنلاین": "www.khabaronline.ir",
      "گوگل ترنسلیت": "translate.google.com",
      "جی میل": "mail.google.com",
      "فیلیمو": "www.filimo.com",
      "نماوا": "www.namava.ir",
      "ایسنا": "www.isna.ir",
      "فارس نیوز": "www.farsnews.ir",
      "مهر نیوز": "www.mehrnews.com",
    };
    if (has("اسکرین شات", "اسکرینشات", "screenshot", "screen shot", "عکس بگیر از سایت", "از سایت عکس بگیر", "capture the site", "capture this page", "take a screenshot")) {
      let target = siteArg;
      if (!target) {
        // Compact copy too: «دیجی کالا» typed with a plain space
        // must match the «دیجیکالا» brand key (and vice versa).
        const mCompact = m.replace(/\s+/g, "");
        for (const [brand, host] of Object.entries(BRAND_SITES)) {
          if (m.includes(brand) || mCompact.includes(brand.replace(/\s+/g, ""))) { target = `https://${host}`; break; }
        }
      }
      let waitSec = 0;
      const waitNum = dm.match(/(\d+)\s*ثانیه/);
      if (waitNum && /(صبر|wait|منتظر)/.test(m)) waitSec = Math.min(20, Math.max(3, parseInt(waitNum[1], 10) || 0));
      else if (/(صبر\s*کن|منتظر\s*باش|کامل\s*لود|لود\s*بشه|لود\s*شود|fully loaded|wait.*load|after.*load)/i.test(m)) waitSec = 10;
      else if (/(دوباره|مجدد|دیگه)/.test(m) && /(اسکرین|screenshot)/i.test(m)) waitSec = 10;
      const waitArg = waitSec > 0 ? ` --wait=${waitSec}` : "";
      if (target) return hit("/shot", `${target.replace(/^https:\/\//i, "https://")}${waitArg}`);
      // Bare mentions ("این اسکرین‌شات رو دیدی؟") stay conversational;
      // only imperative requests route to the usage reply.
      if (has("بگیر", "گرفتن", "take", "capture")) return hit("/shot", waitArg.trim());
    }
  }

  // Screenshot corrections/retakes ("هنوز عکس‌ها لود نشدن",
  // "دوباره اسکرین‌شات بگیر"): bare --wait rewrite; the /shot
  // handler resolves the target from per-chat memory / the replied
  // caption instead of asking the user which item they mean.
  if (/(هنوز|کامل|اصلا)[^.!؟]{0,30}لود\s*نشد/.test(m)
    || /(عکس|تصویر|صفحه|سایت).{0,25}لود\s*نشد/.test(m)
    || /(عکس|تصویر|صفحه).{0,25}(ناقص|نیامده|نیامدن)/.test(m)
    || /اسکرین\s*شات.{0,25}(دوباره|مجدد|دیگه)/.test(m)
    || /(دوباره|مجدد|دیگه).{0,25}اسکرین\s*شات/.test(m)
    || /(still|not)[^.!?]{0,30}(fully\s*)?loaded|retake|screenshot again/i.test(m)) {
    return hit("/shot", "--wait=10");
  }

  // Real-browser interaction ("با مرورگر باز کن <url>", "open in
  // browser"): rendered-page read via the VPS Chromium (the
  // /fetch path cannot run JS). Owner-gated downstream.
  if ((has("مرورگر") && has("باز کن", "بازش کن")) || (has("browser") && has("open", "load", "visit"))) {
    const um = text.match(/https?:\/\/[^\s"'<>]+/i) || text.match(/\b[a-z0-9-]+\.[a-z]{2,}(?:\/[^\s"'<>]*)?/i);
    return hit("/browse", um ? um[0] : "");
  }

  // Workspace skills on the VPS agent ("اسکیل‌های VPS"): list/read
  // nanobot-format SKILL.md skills (owner-gated downstream).
  if ((has("اسکیل") && (has("vps") || has("نشون") || has("بگو") || has("لیست") || has("فهرست"))) || /vps skills|what skills|list.{0,15}skills/i.test(m)) {
    return hit("/vpsskills");
  }

  // Reminder scheduling without the word کرون ("یه یادآوری هر ۳۰
  // دقیقه بذار"): schedule fragment + leftover becomes a note job.
  if (has("یادآوری", "یاداوری")) {
    const schedM = text.match(/هر\s+(?:نیم\s+ساعت|[0-9۰-۹]+\s*(?:دقیقه|ساعت)|ساعت)|روزانه\s+ساعت\s*[0-9۰-۹]+/);
    if (schedM) {
      let noteTxt = text
        .slice(0, schedM.index) + " " + text.slice(schedM.index + schedM[0].length);
      const verbTokens = new Set(["بذار", "بزار", "ثبت", "کن", "بکن"]);
      noteTxt = noteTxt
        .replace(/یادآوری|یاداوری/g, " ")
        .split(/\s+/)
        .filter((tok) => tok && !verbTokens.has(tok))
        .join(" ")
        .trim()
        .slice(0, 120) || "یادآوری";
      return hit("/vpscron", `${schedM[0]} note ${noteTxt}`);
    }
  }

  // Scheduling on the VPS agent ("کرون هر ۳۰ دقیقه ..."): rewrites
  // to /vpscron with the tail as args (owner-gated downstream).
  // A pure list ask («کارهای زمان‌بندی‌شده چیان؟») must list, not
  // forward the leftover words as a bogus schedule (Cycle 125).
  if (has("کرون", "زمان‌بند", "cron job")) {
    if (/(نشون|لیست|فهرست|چی\s*هست|چی\s*هستند|چی\s*هستن|چیان)/.test(m)
      && !/(هر\s+\d|هر\s+روز|نیم\s+ساعت|روزانه|add|ثبت\s*کن|بذار)/.test(m)) {
      return hit("/vpscron", "");
    }
    const km = text.match(/(کرون|زمان‌بند|cron job)/i);
    const tail = km ? text.slice(km.index + km[0].length).trim() : "";
    return hit("/vpscron", tail);
  }

  // Self-code mentions ("کدت رو داری؟", "کدت رو نشون بده",
  // "به سورس خودت دسترسی داری؟", "show me your code"): these must
  // never reach the LLM — it denies access it actually has.
  // Improve imperatives -> owner-gated /propose; questions ->
  // /vpsstatus live proof; show/read imperatives -> /vpsfile of
  // the synced snapshot (owner-gated). Foreign-code ("این کد")
  // and my-code ("کد من") mentions fail the ref test.
  {
    const selfCodeRef = /(کدت|کد\s*خودت|کد\s*سورس|سورس\s*کدت|سورس\s*کد\s*خودت|کد\s*منبع)/.test(m)
      || /your (own\s*)?(code|source)|source code/i.test(m);
    const improveVerbs = ["درست کن", "اصلاح کن", "اعمال کن", "فیکس کن", "بهبود بده", "بهتر کن", "ارتقا بده", "تغییر بده", "آپدیت کن", "improve your", "fix your", "change your", "update your", "upgrade your"];
    if (selfCodeRef && has(...improveVerbs)) return hit("/propose", text.slice(0, 600));
    if (selfCodeRef) {
      const gm = text.match(/(?:دنبال|برای|for)\s+(.+?)\s*[؟?]?$/i);
      let gpat = gm ? gm[1].trim() : "";
      gpat = gpat.replace(/\s*(بگرد|جستجو\s*کن|سرچ\s*کن)\s*[؟?]?$/i, "").trim();
      gpat = gpat.replace(/\s*تو\s*(کدت|کد\s*خودت)\s*[؟?]?$/, "").trim();
      gpat = gpat.replace(/^(تو\s+)?(کدت|کد\s*خودت)\s*(رو\s+)?/, "").trim().slice(0, 100);
      if (/(بگرد|جستجو\s*کن|سرچ\s*کن)/.test(m) || (gpat && /(جستجو|سرچ|پیدا\s*کن|search|grep)/i.test(m))) {
        return hit("/vpsgrep", gpat);
      }
      const questionish = /(دسترسی|داری|نداری|دستته|می\s*تونی|میتونی|یا\s*نه)/.test(m)
        || /(have access|can you|do you|access to your|what is your|where is your)/i.test(m)
        || m.includes("؟") || m.includes("?");
      if (questionish) return hit("/vpsstatus");
      if (has("ببین", "بخون", "نشون بده", "نشان بده", "بفرست", "ارسال کن", "باز کن", "show me", "send me", "show your", "send your", "read your")) {
        return hit("/vpsfile", "sylvie-src/worker/index.js");
      }
    }
    // Self-improvement without a code mention.
    if (/(خودت\s*رو|yourself)/.test(m) && has(...improveVerbs)) return hit("/propose", text.slice(0, 600));
  }
  if (has("این مشکل رو درست کن", "این باگ رو درست کن", "مشکل رو از تو کدت درست کن")) return hit("/propose", text.slice(0, 600));

  if (has("رمز قوی بساز", "یه رمز قوی", "یک رمز قوی", "پسورد قوی تولید", "رمز امن بساز", "رمز تصادفی بساز", "strong password")) return hit("/password");
  if (has("uuid بساز", "شناسه یکتا بساز", "generate uuid", "یه uuid")) return hit("/uuid");
  if (has("ساعت چنده", "الان ساعت", "تاریخ امروز", "امروز چه روزی", "what time is it", "current time", "الان چه ساعتیه")) return hit("/time");

  if (has("وضعیت بات چطوره", "سلامت بات چطوره", "بات کار می‌کنه", "بات سالمه", "همه‌چیز مرتبه", "سرور چطوره", "وضعیت بات رو بگو")) return hit("/doctor");
  if (has("وضعیت مدل‌ها", "مدل‌ها چطورن", "کدوم مدل الان", "پیشرفت مدل")) return hit("/status");
  if (has("حالت رایگان", "فقط رایگان", "مصرف رایگان", "وضعیت رایگان", "free mode", "حالت مجانی")) return hit("/free");
  if (has("آپدیت ایجنت", "اپدیت ایجنت", "بروزرسانی ایجنت", "آپدیت vps", "بروزرسانی vps", "update agent")) return hit("/vpsupdate");

  // Multi-source Telegram ID & exposure / leak investigation ("ببین آیدی من لو رفته؟",
  // "آیدی @ali افشا شده؟", "بررسی افشای آیدی 123456", "check id exposure")
  {
    const expStripped = m
      .replace(/^(?:سلام\s+)?(?:سیلوی+|sylvie|sylvi|sylvia)\s*[،,:؛!؟\-]?\s*/i, "")
      .replace(/[؟?!.,:؛]+$/g, "")
      .trim();
    const hasLeakIntent = /(لو\s*رفت|افشا\s*شد|افشا\s*یافت|نشت\s*(?:داده|اطلاعات)|دیتابیس\s*(?:نشت|لو|افشا)|تطابق\s*(?:داره|داشته|یافت|ببین)|در\s*(?:سطح\s*)?(?:اینترنت|وب)\s*(?:لو|پخش|افشا|هست|موجود)|هک\s*شد|لیک\s*شد|اسکن\s*عمیق|بررسی\s*(?:افشا|لیک|نشت|امنیت\s*(?:آیدی|ایمیل|دامنه|شماره))|تحقیق\s*(?:کن|امنیتی)?[\s\S]{0,30}(?:آیدی|ایدی|اکانت|ایمیل|دامنه|شماره)|exposure|leak|breach|pwned|stealer|osint)/i.test(expStripped);
    const hasEntityHint = /(?:آیدی|ایدی|آی‌دی|ای‌دی|شناسه(?:\s*عددی)?|اکانت|پروفایل|ایمیل|شماره(?:\s*(?:تلفن|موبایل))?|دامنه|سایت|این\s*(?:فرد|شخص|نفر|کاربر|طرف)|خودم|تلگرام|@([A-Za-z][A-Za-z0-9_]{2,63})|\b\d{5,20}\b|(?:\+|00)\d[\d\s\-()]{7,16}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b[a-z0-9-]{1,63}\.[a-z]{2,12}\b|telegram\s*id|user\s*id|numeric\s*id|\bid\b)/i.test(expStripped);
    const expConceptBlock = /(یعنی\s*چی|چیه|چیست|چرا\s*(?:آیدی|اکانت)\s*لو|چطور\s*(?:بسازم|امنیت\s*سایت)|memory\s*leak|نشت\s*حافظه|سورس\s*کد|what\s+is\s+(?:a\s+)?(?:leak|breach|osint))/i.test(expStripped);
    if (hasLeakIntent && hasEntityHint && !expConceptBlock && !isBotSelfIdQuery(expStripped) && expStripped.length <= 220) {
      const deepSuffix = /(?:اسکن\s*عمیق|عمیق|deep\s*scan|--deep)/i.test(expStripped) ? " deep" : "";
      const emailHit = text.match(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,24}/);
      if (emailHit) return hit("/idcheck", `${emailHit[0]}${deepSuffix}`);
      const phoneHit = text.match(/(?:\+|00)\d[\d\s\-()]{7,16}/);
      if (phoneHit) return hit("/idcheck", phoneHit[0].trim());
      const unameHit = text.match(/(?<![A-Za-z0-9_])@([A-Za-z][A-Za-z0-9_]{2,63})\b/);
      if (unameHit) return hit("/idcheck", `@${unameHit[1]}${deepSuffix}`);
      const domHit = text.match(/\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|ir|me|dev|app|ai|co|de|uk|ru|info|biz|xyz|tech|cc|gg))\b/i);
      if (domHit && has("دامنه", "سایت", "وبسایت", "domain", "site")) return hit("/idcheck", `${domHit[1].toLowerCase()}${deepSuffix}`);
      const idHit = text.match(/(?<!\d)(-?\d{5,20})(?!\d)/);
      if (idHit) return hit("/idcheck", `${idHit[1]}${deepSuffix}`);
      if (/(?:خودم|من\b|آیدیم|ایدیم|آیدی\s*من|آیدی\s*عددیم|آیدی\s*شخصی|my\s+(?:telegram\s+)?id|this\s+(?:user|account|id)|این\s*(?:شخص|کاربر|اکانت|نفر|طرف)|آیدیش|ایدیش|آیدی\s*عددیش|طرف)/i.test(expStripped)) {
        return hit("/idcheck", deepSuffix.trim());
      }
      const tailNm = expStripped.match(/(?:آیدی|ایدی|شناسه)\s*(?:عددی|تلگرام)?\s*(?:آقای|خانم|کاربر)?\s*([^\s@،,]{2,28})/);
      const stopWords = /^(من|خودم|تو|ما|شما|این|اون|اونو|رو|را|عددیش|افشا|لیک|لو|چک|بررسی|امنیت|در|تو|با|عمیق|اسکن)$/i;
      if (tailNm && !stopWords.test(tailNm[1])) {
        return hit("/idcheck", `${tailNm[1]}${deepSuffix}`);
      }
      return hit("/idcheck", deepSuffix.trim());
    }
  }

  // Telegram numeric ID & inspector queries ("آیدی من چنده", "آیدی @foo و @bar",
  // "مشخصات کامل @foo", "آیدی این چت"): rewrite clean lookup asks to
  // /id or /info while leaving conceptual questions ("آیدی عددی چیه؟") and
  // other platforms ("آیدی اینستا") to the LLM.
  {
    const idStripped = m
      .replace(/^(?:سلام\s+)?(?:سیلوی+|sylvie|sylvi|sylvia)\s*[،,:؛!؟\-]?\s*/i, "")
      .replace(/[؟?!.,:؛]+$/g, "")
      .trim();
    const wantsFullInfo = /(?:^|\s)(?:اینفو|پروفایل\s*(?:تلگرام|من|خودم)|مشخصات\s*(?:تلگرام|اکانت|کاربری|من|خودم|(?:کامل\s+)?(?:این\s+)?(?:کاربر|گروه|کانال|پیام|فایل|استیکر|اکانت|@[A-Za-z][A-Za-z0-9_]*))|اطلاعات\s*(?:کامل\s*)?(?:اکانت|کاربری|تلگرام|(?:این\s+)?(?:گروه|کانال|استیکر|کاربر|پروفایل)))(?=$|\s|[؟?!.,:؛])/i.test(idStripped)
      || (/(?:^|\s)جزئیات\s*کامل(?=$|\s|[؟?!.,:؛])/i.test(idStripped) && /(?:آیدی|ایدی|شناسه|تلگرام|اکانت|پروفایل|کاربر|گروه|کانال|استیکر|فایل|@|خودم|\bمن\b)/i.test(idStripped));
    const cmdChoice = wantsFullInfo ? "/info" : "/id";
    const hasIdKeyword = wantsFullInfo
      || /(?:^|\s)(?:آیدی|ایدی|آی‌دی|ای‌دی|شناسه(?:\s*عددی)?|چت\s*آیدی|user\s*id|chat\s*id|telegram\s*id|numeric\s*id|tg\s*id|file\s*id|فایل\s*آیدی)(?=$|\s|م|ش|ت|مون|شون|ها|[؟?!.,:؛])/i.test(idStripped)
      || /\bmy\s+id\b|\bget\s+id\b|\bid\s+of\b/i.test(idStripped);
    const nonTgOrConcept = /(اینستا|instagram|توییتر|twitter|دیسکورد|discord|واتساپ|whatsapp|روبیکا|ایتا|سروش|کلاب|گیم|بازی|پیج|idpay|آیدی\s*پی|پیشنهاد|بساز|بذارم|مناسب|خفن|قشنگ|زیبا|آیدی\s*جدید|عوض\s*کن|تغییر\s*بده|چرا\s*آیدی|چطور\s*بسازم|تفاوت|فرقش|به\s*چه\s*درد|یعنی\s*چی|توضیح\s*بده|suggest|generate|create)/i.test(idStripped)
      || /^(?:آیدی|ایدی|آی‌دی|ای‌دی|شناسه)(?:\s*عددی|\s*تلگرام)?\s*(?:چیه|چی\s*هست|چیست)\s*[؟?]?$/i.test(idStripped)
      || /(?:در\s*بار[هه‌]?\s*ش|توضیح|نظرت|تحلیل|کیه\s*و)/i.test(idStripped);
    if (hasIdKeyword && !nonTgOrConcept && idStripped.length <= 160) {
      const allUnames = [...text.matchAll(/(?<![A-Za-z0-9_])@([A-Za-z][A-Za-z0-9_]{2,63})\b/g)].map((x) => `@${x[1]}`);
      if (allUnames.length) {
        const uniq = [...new Set(allUnames)].slice(0, 5);
        return hit(cmdChoice, uniq.join(" "));
      }
      const isAskAction = wantsFullInfo
        || /(?:چنده|چیه|چی\s*هست|چیست|بده|بگو|بفرست|پیدا\s*کن|نشون\s*بده|دربیار|ببین|اسکن\s*کن|می\s*خوام|لازمه|what\s*(?:is|'s)|get|show|find|give|check|tell|scan)/i.test(idStripped)
        || /^(?:آیدی|ایدی|شناسه)(?:\s*عددی)?(?:م|من|خودم|ش|ایشون|این|گروه|چت)?$/i.test(idStripped);
      if (isAskAction) {
        // Cycle 124: «آیدی سیلوی/ربات» is the BOT's own id — route to the
        // deterministic getMe-backed branch, never to the LLM (which
        // used to fabricate a number) and never to the speaker branch.
        if (isBotSelfIdQuery(idStripped)) {
          return hit(cmdChoice, BOT_SELF_QUERY_SENTINEL);
        }
        // Vocative form: the bot name was stripped as address
        // («سیلوی آیدی عددیش رو اسکن کن») — possessive + scan verb
        // after a Sylvie vocative still means the bot itself.
        if (/^(?:سلام\s+)?(?:سیلوی+|sylvie|sylvi|sylvia)\s*[،,:؛!؟\-]?\s*/i.test(m)
          && /(عددیش|آیدیش|ایدیش|شناسه.?اش)/.test(idStripped)
          && /(اسکن|scan)/.test(idStripped)) {
          return hit(cmdChoice, BOT_SELF_QUERY_SENTINEL);
        }
        if (/(?:گروه|چت|کانال|group|chat|channel)/i.test(idStripped) && !/(?:من|خودم|شخص|کاربر|فرد|عضو)/i.test(idStripped)) {
          return hit(cmdChoice, "گروه");
        }
        if (/(?:خودم|من\b|my\s+(?:telegram\s+|numeric\s+)?id|آیدیم|ایدیم|آیدی\s*من|شناسه\s*من|شناسه\s*عددی\s*من|آیدی\s*عددی\s*من|آیدی\s*عددیم)/i.test(idStripped)) {
          return hit(cmdChoice, "");
        }
        if (/(?:آیدیش|ایدیش|آیدی\s*عددیش|این\s*(?:شخص|کاربر|فرد|پیام|اکانت|نفر|طرف|استیکر|فایل)|اون\s*(?:شخص|کاربر|فرد|طرف|نفر)|اونی\s*که|ایشون|ریپلای|فوروارد|مال\s*کیه)/i.test(idStripped)) {
          return hit(cmdChoice, "");
        }
        const tailSep = tailAfterSep(idStripped);
        let targetName = tailSep;
        if (!targetName) {
          const nm = idStripped.match(/(?:آیدی|ایدی|آی‌دی|ای‌دی|شناسه|مشخصات|جزئیات)\s*(?:عددی|تلگرام|کامل)?\s*(?:کاربر|شخص|آقای|خانم|اکانت)?\s*(.+?)\s*(?:رو|را|چنده|چیه|چی\s*هست|چیست|بده|بگو|بفرست|پیدا\s*کن|نشون\s*بده|دربیار|لطفا|برام)?$/i)
            || idStripped.match(/(?:user\s*id|telegram\s*id|id)\s+(?:of|for)\s+(.+)$/i);
          targetName = nm ? nm[1] : "";
        }
        targetName = String(targetName || "")
          .replace(/(?:^|\s)(?:رو|را|چنده|چیه|چی\s*هست|چیست|بده|بگو|بفرست|پیدا\s*کن|نشون\s*بده|نشان\s*بده|دربیار|لطفا|لطفاً|برام|واسم|please|tell\s*me|is)(?=\s|$)/gi, " ")
          .replace(/[؟?!.,:؛]+$/g, "")
          .replace(/\s+/g, " ")
          .trim();
        targetName = targetName
          .replace(/(?:^|\s)(?:رو|را|چنده|چیه|چی\s*هست|چیست|بده|بگو|بفرست|پیدا\s*کن|نشون\s*بده|نشان\s*بده|دربیار|لطفا|لطفاً|برام|واسم)(?=\s|$)/gi, " ")
          .replace(/\s+/g, " ")
          .trim();
        if (!targetName || /^(?:این|اون|من|خودم|کاربر|شخص|فرد|اکانت|طرف|استیکر|فایل|پروفایل|تلگرام)$/i.test(targetName)) {
          return hit(cmdChoice, "");
        }
        if (targetName.length >= 2 && targetName.length <= 60) {
          return hit(cmdChoice, targetName);
        }
      }
    }
  }

  // Explicit web-search imperatives in plain words (Cycle 125),
  // placed last so ID/exposure intents always win. The /search
  // rewrite is picked up by detectSearchIntent in the webhook
  // dispatcher; on surfaces without it, it still reads as a search.
  {
    if (/(آخرین|تازه‌ترین|تازهترین|جدیدترین)\s+(خبر|اخبار)/.test(m) && /(بگو|نشون|بفرست)/.test(m)) {
      const aboutN = m.match(/(?:درباره|در\s*مورد)\s+(.+)$/);
      const nTopic = aboutN ? cleanTailVerbs(aboutN[1]).replace(/\s*(رو\s+)?(بگو|نشون\s*بده|بفرست)\s*[؟?]?$/, "").trim() : "";
      return hit("/search", nTopic || "آخرین اخبار ایران و جهان");
    }
    const webM = m.match(/(?:تو|در|روی)\s*(?:وب|اینترنت)\s*(?:جستجو|سرچ|گوگل)\s*کن\s+(.+)$/)
      || m.match(/^(?:لطفا\s+)?(?:جستجو|سرچ|گوگل)\s*کن\s+(.+)$/)
      || m.match(/^(.+?)\s+رو\s+(?:سرچ|جستجو|گوگل)\s*کن\s*$/)
      || m.match(/(?:درباره|در\s*مورد)\s+(.+?)\s+(?:جستجو|سرچ|گوگل)\s*کن\s*$/);
    if (webM) {
      const topic = cleanTailVerbs(webM[1]);
      if (topic.length >= 2 && !/(چیه|چیست|یعنی)/.test(topic)) return hit("/search", topic.slice(0, 300));
    }
  }

  return null;
}
