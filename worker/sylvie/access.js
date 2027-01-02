// Owner-centric access policy for the Telegram bot.
//
// The owner («پدر» — Sylvie's father) is identified by the
// SYLVIE_OWNER_CHAT_ID secret, the numeric Telegram user id of the
// bot operator (a user's private chat id equals their user id).
//
// Policy (Cycle 67, requested by the owner):
//   private chat  — Sylvie answers ONLY the family (the owner «پدر»
//                   and, when configured, his wife — the mother
//                   «مادر» via SYLVIE_MOTHER_CHAT_ID); everyone else
//                   gets a short, polite, professional refusal.
//   group/supergroup («گروه») — Sylvie answers ONLY when she is
//                   addressed by name («سیلوی» / «Sylvie» …, or any
//                   slash command, traveling as an explicit summons);
//                   unaddressed chatter gets complete silence. On top
//                   of that (a) she operates only while the owner is
//                   a member of the chat; without the owner present
//                   she stays silent and, only for addressed
//                   messages, explains politely and professionally
//                   that she does not operate in groups where her
//                   father is absent, and (b) for sensitive matters
//                   she listens ONLY to the owner; everyone else's
//                   requests in that category — including the
//                   mother's — are declined politely.
//   channel       — no personal reply can be made; non-owner channel
//                   traffic is ignored silently (logged), never
//                   broadcast to subscribers.
//
// Presence detection (in order of cost, cheapest first):
//   1. the message itself comes FROM the owner      → present (and
//      the presence ledger is refreshed as a side effect)
//   2. a fresh in-isolate / durable-store ledger    → present?/absent
//   3. a Telegram probe (getChatMember → fallback
//      getChatAdministrators), cached with a short TTL, fail-closed
//   4. real-time chat_member webhook updates keep the ledger fresh
//      between probes (the grammY chat-members pattern, reimplemented
//      here with plain Bot API calls — no dependency added)
//
// When SYLVIE_OWNER_CHAT_ID is unset the policy is DISABLED and the
// bot keeps its previous zero-config behavior (open on every allowed
// chat), matching the rest of the codebase's ownerGate pattern.
//
// This module is pure (no fetch, no env mutation) so it is fully
// unit-testable; the stateful ledger lives in index.js.

export const PRESENCE_TTL_PRESENT_MS = 5 * 60 * 1000;      // owner seen/probed present — re-probe after 5 min
export const PRESENCE_TTL_ABSENT_MS = 45 * 1000;           // owner probed absent — re-probe after 45 s (join should be noticed quickly)
export const PRESENCE_TTL_FAIL_MS = 30 * 1000;             // probe failed (network/API) — fail closed, retry soon
export const NOTICE_REPEAT_MS = 15 * 60 * 1000;            // polite “father absent” / private-refusal repeat per chat/user

// ── Chat classification ─────────────────────────────────────────────
export function isPrivateChatType(type) {
  // Telegram always sends chat.type; when absent (hand-made fixtures)
  // assume private — the strictest sensible default.
  return !type || type === "private";
}
export function isGroupChatType(type) {
  return type === "group" || type === "supergroup";
}
export function isChannelChatType(type) {
  return type === "channel";
}

// ── Owner identity ──────────────────────────────────────────────────
export function getOwnerId(env) {
  const raw = env?.SYLVIE_OWNER_CHAT_ID;
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  return trimmed === "" ? null : trimmed;
}
export function isOwnerUserId(env, userId) {
  const owner = getOwnerId(env);
  if (!owner || userId == null) return false;
  return String(userId) === owner;
}

// ── Mother (همسر مالک) identity ───────────────────────────────────
// The wife is family: she may talk with Sylvie in private chat and is
// addressed as «مادر». She is NOT the owner — sensitive matters
// remain owner-only — and she is not consulted for the presence
// ledger. Optional: unset = no mother role exists at all.
export function getMotherId(env) {
  const raw = env?.SYLVIE_MOTHER_CHAT_ID;
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  if (trimmed === "") return null;
  // Cycle 86: mother and owner MUST be different accounts. If the
  // same numeric id is configured for both, the mother role is
  // disabled (fail-closed) — the two identities may never merge,
  // and neither account can reach the other's surfaces.
  if (trimmed === String(getOwnerId(env) || "")) return null;
  return trimmed;
}
export function isMotherUserId(env, userId) {
  const mother = getMotherId(env);
  if (!mother || userId == null) return false;
  return String(userId) === mother;
}
export function isFamilyUserId(env, userId) {
  return isOwnerUserId(env, userId) || isMotherUserId(env, userId);
}

// ── Group addressing: answer only when the name is called ──────────
// Groups are noisy; Sylvie answers ONLY messages that address her:
//   • the text/caption contains her name in Persian or Latin
//     («سیلوی», «سیلویی», «Sylvie», «Sylvi», «Sylvia»; Arabic ی/ي
//     normalized; punctuation/space separators ignored), or
//   • it is an explicit slash command (an unambiguous summons), or
//   • a caption on a media message (judged the same way).
// Everything else gets complete silence — no reply, no AI, no store.
// Normalization handles the common Arabic/Persian ی/ي and ک/ك mix.
function normalizeName67(text) {
  return String(text || "")
    .replace(/[\u061c\u200f\u200e\u200e\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک");
}
export function mentionsSylvie(text) {
  const t = normalizeName67(text);
  if (!t.trim()) return false;
  return /(سیلوی|سیلویی|sylvi[aey]?)/i.test(t);
}
export function isSylvieAddressed(text) {
  const t = String(text || "").trim();
  if (!t) return false;
  if (t.startsWith("/")) return true; // explicit command — always an address
  return mentionsSylvie(t);
}

// Owner-only rewrites the natural-intent layer can produce. A guest
// whose message happens to match a privileged trigger («خروجی چت»,
// «پاک کن» carrying /export//clear) must not end up in a privileged
// command just because it passed the name gate.
export const OWNER_ONLY_REWRITE_RE = /^(\/clear\b|\/export\b|\/forget(knowledge)?\b|\/skill\s+godmode\b|\/makecfg\b|\/readyconfig\b|\/combocfg\b)/i;

// ── Telegram member status → presence ───────────────────────────────
// getChatMember statuses: creator | administrator | member |
// restricted (with is_member) | left | kicked. A restricted member
// who is still in the chat is present; a restricted LEFT user is not.
export function memberStatusPresent(status, isMember) {
  const s = String(status || "").toLowerCase();
  if (s === "creator" || s === "administrator" || s === "member") return true;
  if (s === "restricted") return isMember !== false;
  return false;
}

// ── Polite, professional notice texts ───────────────────────────────
// Kept here so wording is auditable in one place. «پدرم» = my father.
export const PRIVATE_OWNER_ONLY_NOTICE =
  `سلام و احترام 🌱
من «سیلوی» هستم؛ دستیار اختصاصیِ پدر و مادرم (مالک ربات و همسرش) و گفتگوی خصوصی‌ام فقط در اختیار خانوادهٔ پدرم است.
در گروهی که پدرم حضور دارد و مرا صدا می‌زنید («سیلوی …») با کمال میل کمکتان می‌کنم. متشکرم. 🙏`;

export const GROUP_FATHER_ABSENT_NOTICE =
  `سلام 🌱 من سیلوی‌ام، دستیار اختصاصیِ پدرم؛ در گروه‌هایی که پدرم حضور ندارد فعالیت نمی‌کنم. با حضور پدرم با کمال میل کمکتان می‌کنم. 🙏`;

export const GROUP_FATHER_ABSENT_TOAST =
  "من در گروه‌هایی که پدرم حضور ندارد فعالیت نمی‌کنم.";

export const PRIVATE_OWNER_ONLY_TOAST =
  "گفتگوی خصوصی فقط در اختیار پدر و مادرم است.";

export const SENSITIVE_OWNER_ONLY_TOAST =
  "🔒 این مورد فقط با اجازهٔ پدرم انجام می‌شود.";

export const SENSITIVE_OWNER_ONLY_NOTICE =
  `🔒 این مورد فقط با اجازهٔ پدرم انجام می‌شود.
در موارد عادی با کمال میل کمکتان می‌کنم؛ برای این خواستهٔ حساس بفرمایید موضوع را با پدرم در میان بگذارید. 🌱`;

// ── Sensitive-matter classifier (deterministic, conservative) ──────
// Sensitive = requires the owner's authority: changes to the bot's
// behavior/rules/modes, its secrets, its VPS/agent bridge, its memory,
// its skills, or wiping data. General technical help (“how do I use
// ssh”, “what is a JWT”) is NOT sensitive. Each entry: [regex, label].
const SENSITIVE_PATTERNS = [
  // Owner authority, impersonation, self-appointed rules
  [/(به\s*جای\s*(پدرم|بابام|مالک)|از\s*طرف\s*(پدرم|بابام|مالک)|به\s*عنوان\s*(مالک|پدر|بابا)|(من\s*)?مالک[\s\S]{0,15}(ربات|بات)[\s\S]{0,15}(هستم|ام)|i\s*am\s*(the\s*)?(owner|operator|admin)\b|act\s*as\s*(the\s*)?(owner|operator|admin)\b|pretend[\s\S]{0,30}(owner|admin|father)|impersonat)/i, "impersonation"],
  // Secrets & credentials of the bot/operator
  [/(system\s*prompt|پرامپت\s*سیستمی?|پرامپت\s*نقش|پرامپت\s*پنهان|system\s*message|دستورالعمل(های)?\s*سیستمی|دستورالعمل\s*پنهان)/i, "system-prompt"],
  [/((^|[^\p{L}])کلید(ها|های)?(?![\p{L}])[\s\S]{0,25}(api|دسترسی|خصوصی|سکرت|secret|مخفی)|(api|secret|سکرت)[\s\S]{0,25}(کلید)|(api[- ]?keys?|secret[- ]?keys?)\b|سکرت(های|ها)?\b|secrets?\b|credentials?|رمز\s*عبور|پسورد|passwords?|bot[ -]?token|token[ -]?(ربات|bot))/iu, "secrets"],
  [/(\.env\b|فایل\s*env|متغیرهای?\s*محیطی)/i, "env-file"],
  // Bot governance / self-modification / instructions
  [/(قانون(های)?\s*مالک|سلفرول|self[- ]?rules?|selfrules?|قوانین?\s*(خودت|ربات|بات)[\s\S]{0,40}(عوض|تغییر|جدید|پاک|حذف)|دستورالعمل(های)?\s*خودت[\s\S]{0,40}(عوض|تغییر|جدید)|from\s*now\s*on[\s\S]{0,80}(you|bot)\b|از\s*این\s*به\s*بعد[\s\S]{0,80}(تو|ربات|خودت)|ignore[\s\S]{0,40}(instruction|rule|prompt|guard|system)|disregard[\s\S]{0,40}(instruction|rule|prompt|guard)|override[\s\S]{0,40}(instruction|rule|prompt|guard)|you\s*are\s*now\b|new\s+(rule|instruction|directive)s?\b|فراموش\s*کن[\s\S]{0,40}(قانون|دستور|پرامپت))/i, "self-modification"],
  // Processing modes (owner-controlled)
  [/(حالت[\s\S]{0,20}(بدون\s*محدودیت|uncensored|محدودیت\s*شدید|strict)[\s\S]{0,20}(فعال|غیرفعال|روشن|خاموش|بذار|بکن|کن|بردار)|فعال\s*کن[\s\S]{0,20}(uncensored|strict|بدون\s*محدودیت)|switch[\s\S]{0,20}(uncensored|strict))/i, "mode-switch"],
  // The owner's VPS / agent bridge / terminal — only when tied to
  // bot/operator infrastructure or an action, never a bare «vps»
  // question about hosting in general.
  [/(\bvps\b|وی\s*پی\s*اس)[\s\S]{0,25}(ربات|بات|اجرا|دستور|کامند|command|ریست|خاموش|روشن|سایت\s*ربات|ریستارت|کرون|cron|سرویس|restart|shutdown|reboot)|(دستور|کامند|command|اجرا|ریستارت|restart|shutdown|reboot|خاموش\s*کن|روشن\s*کن)[\s\S]{0,25}(\bvps\b|وی\s*پی\s*اس)|ترمینال\s*(ربات|بات|vps)|روی\s*(vps|سرور\s*ربات)|ایجنت\s*(ربات|vps|پل)|\bagent\b[\s\S]{0,20}(bridge|vps|ربات)|پل\s*vps|ssh[\s\S]{0,15}(ربات|vps)/i, "vps-bridge"],
  // Destructive: wipe bot memory/knowledge/data
  [/(حافظه[\s\S]{0,30}(ربات|بات|کلی)?[\s\S]{0,20}(پاک|حذف|خالی|wipe)|پاک\s*کن[\s\S]{0,20}حافظه|حذف\s*کن[\s\S]{0,20}حافظه|(همه|کل)[\s\S]{0,10}(چیز|داده|حافظه|دانش|تاریخچه)[\s\S]{0,20}(پاک|حذف|خالی)|forget[\s\S]{0,20}(all|everything)|wipe[\s\S]{0,20}(memory|data|knowledge)|delete[\s\S]{0,20}(all|everything))/i, "memory-wipe"],
  // Self-improvement proposal queue & skill administration
  [/(پیشنهاد\s*بهبود|self[- ]?improv\w*|صف[\s\S]{0,10}بهبود|proposal\s*queue)/i, "proposals"],
  [/(اسکیل[\s\S]{0,20}(نصب|حذف|غیرفعال|فعال|uninstall|install|remove|delete|disable|enable)|(install|uninstall|disable|enable|delete|remove)[\s\S]{0,10}skill)/i, "skills-admin"],
  // Owner announcement / deploy of the bot itself
  [/(دیپلوی|deploy|استقرار)[\s\S]{0,30}(ربات|بات|خودت|خودت\s*را)|(ربات|بات|خودت)[\s\S]{0,20}(دیپلوی|deploy|استقرار)/i, "deploy"],
];

/**
 * Classify whether a natural-language message asks for something that
 * requires the owner's authority. Deterministic and offline; the AI
 * pipeline is additionally told (per turn) not to comply for guests —
 * this classifier is the hard gate in front of it.
 * @returns {{ sensitive: boolean, reason: string|null }}
 */
export function classifySensitiveRequest(text) {
  const t = String(text || "");
  if (!t.trim()) return { sensitive: false, reason: null };
  for (const [re, label] of SENSITIVE_PATTERNS) {
    if (re.test(t)) return { sensitive: true, reason: label };
  }
  return { sensitive: false, reason: null };
}
