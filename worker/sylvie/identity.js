// Telegram numeric ID extraction, chat-scoped participant directory,
// live Bot API / Userbot identity enrichment, and Bot API 7.11+ pro UI cards.
//
// Design & patterns draw selectively from MIT open-source bots:
// - EvilNeko/TGID_bot (MIT): Bot API 7.0+ MessageOrigin, media/forward meta, HTML/UTF-8 safety
// - MasterGroosha/my-id-bot (MIT): inline personal IDs, topic/sender_chat/via_bot/sticker IDs
// - RoxyBasicNeedBot (MIT): blockquote card structure & multi-type peer pickers
// See THIRD_PARTY_NOTICES.md for attribution.

import { isPrivacyMode } from "./security.js";
import { packUserData, unpackUserData } from "./userdata.js";
import {
  applyResponsiveKeyboardLayout,
  fitButtonLabel,
  measureVisualWidth,
  resolveSurfaceLimits,
} from "./keyboard.js";

export const MAX_DIRECTORY_ENTRIES = 150;
export const MAX_LOCAL_DIRECTORY_CHATS = 300;
const DIR_KEY_PREFIX = "sylvie:dir:v1:";
const DIR_FLUSH_DEBOUNCE_MS = 45 * 1000;
const ADMIN_PROBE_TTL_MS = 2 * 60 * 1000;
const CHAT_INFO_TTL_MS = 90 * 1000;
const MAX_LOCAL_ADMIN_CHATS = 200;
const BOT_SELF_TTL_MS = 10 * 60 * 1000;
const BOT_SELF_FAIL_TTL_MS = 60 * 1000;
const UTF8_ENCODER = new TextEncoder();
const TELEGRAM_PROXY_SENDER_IDS = new Set(["1087968824", "136817688", "777000"]);

// Ephemeral per-isolate caches (strictly bounded, scoped by chatId).
const localDirectories = new Map(); // chatId -> Map<idStr, entry>
const dirDirtyMeta = new Map(); // chatId -> { dirty: boolean, lastSaveMs: number, loaded: boolean }
const adminCacheByChat = new Map(); // chatId -> { ts: number, admins: entry[] }
const chatInfoCache = new Map(); // chatId -> { ts: number, info: object }
const botSelfCacheByToken = new Map(); // token -> { ts: number, rec: object|null }

// ── Sanitizers & normalizers ────────────────────────────────────────
export function validTelegramId(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (!/^-?\d{1,20}$/.test(s) || s === "0") return null;
  return s;
}

export function sanitizeDisplayLabel(value, maxLen = 64) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[\r\n\u0000-\u001f\u007f\[\]]/g, " ")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function normalizeUsername(raw) {
  const cleaned = sanitizeDisplayLabel(raw, 64).replace(/^@+/, "").trim();
  if (!/^[A-Za-z][A-Za-z0-9_]{2,63}$/.test(cleaned)) return null;
  return cleaned;
}

export function normalizeLookupText(raw) {
  return String(raw ?? "")
    .replace(/[\u064A\u0649]/g, "\u06CC")
    .replace(/\u0643/g, "\u06A9")
    .replace(/\u0629/g, "\u0647")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[\u200C\u200D]/g, "")
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_@\s-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function escapeIdentityHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBytesShort(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return null;
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(units.length - 1, Math.max(0, Math.floor(Math.log(n) / Math.log(1024))));
  return `${parseFloat((n / (1024 ** idx)).toFixed(1))} ${units[idx]}`;
}

function formatUnixDateDual(unixSeconds) {
  const sec = Number(unixSeconds);
  if (!Number.isFinite(sec) || sec <= 0) return null;
  const d = new Date(sec * 1000);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const tehran = new Intl.DateTimeFormat("fa-IR", {
      timeZone: "Asia/Tehran",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
    const utc = d.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
    return `${tehran} (${utc})`;
  } catch {
    return d.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
  }
}

function userRecordFromTgUser(u, source = "user") {
  if (!u || typeof u !== "object") return null;
  const id = validTelegramId(u.id ?? u.user_id);
  if (!id) return null;
  const fullName = sanitizeDisplayLabel(
    [u.first_name, u.last_name].filter(Boolean).join(" ") || u.title || u.name || "",
    72,
  );
  const username = normalizeUsername(u.username);
  return {
    id,
    name: fullName || (username ? `@${username}` : `User ${id}`),
    username: username || null,
    isBot: Boolean(u.is_bot),
    isPremium: Boolean(u.is_premium),
    isSystemProxy: TELEGRAM_PROXY_SENDER_IDS.has(id),
    languageCode: sanitizeDisplayLabel(u.language_code || "", 12) || null,
    kind: "user",
    source,
  };
}

function chatRecordFromTgChat(c, source = "chat") {
  if (!c || typeof c !== "object") return null;
  const id = validTelegramId(c.id ?? c.chat_id);
  if (!id) return null;
  const title = sanitizeDisplayLabel(
    c.title || [c.first_name, c.last_name].filter(Boolean).join(" ") || "",
    72,
  );
  const username = normalizeUsername(c.username);
  const type = sanitizeDisplayLabel(c.type || (id.startsWith("-100") ? "channel" : "chat"), 24) || "chat";
  const rec = {
    id,
    name: title || (username ? `@${username}` : `${type} ${id}`),
    username: username || null,
    isBot: false,
    isForum: Boolean(c.is_forum),
    kind: type === "private" ? "user" : type,
    source,
  };
  if (typeof c.description === "string" && c.description.trim()) {
    rec.bio = sanitizeDisplayLabel(c.description, 220);
  } else if (typeof c.bio === "string" && c.bio.trim()) {
    rec.bio = sanitizeDisplayLabel(c.bio, 220);
  }
  const linked = validTelegramId(c.linked_chat_id);
  if (linked) rec.linkedChatId = linked;
  if (Number.isInteger(c.slow_mode_delay) && c.slow_mode_delay > 0) rec.slowModeDelay = c.slow_mode_delay;
  return rec;
}

// ── Bot API 7.0+ MessageOrigin + legacy forward extractor ───────────
export function extractForwardRecord(msg) {
  if (!msg || typeof msg !== "object") return null;
  const origin = msg.forward_origin;
  if (origin && typeof origin === "object") {
    const originDate = Number.isFinite(Number(origin.date)) ? Number(origin.date) : null;
    const sig = sanitizeDisplayLabel(origin.author_signature || "", 64) || null;
    if (origin.type === "user" && origin.sender_user) {
      const rec = userRecordFromTgUser(origin.sender_user, "forward_user");
      if (rec && originDate) rec.originDate = originDate;
      return rec;
    }
    if (origin.type === "channel" && origin.chat) {
      const rec = chatRecordFromTgChat({ ...origin.chat, type: origin.chat.type || "channel" }, "forward_channel");
      if (rec) {
        if (origin.message_id) rec.originMessageId = Number(origin.message_id) || null;
        if (originDate) rec.originDate = originDate;
        if (sig) rec.authorSignature = sig;
      }
      return rec;
    }
    if (origin.type === "chat" && origin.sender_chat) {
      const rec = chatRecordFromTgChat({ ...origin.sender_chat, type: origin.sender_chat.type || "group" }, "forward_chat");
      if (rec) {
        if (originDate) rec.originDate = originDate;
        if (sig) rec.authorSignature = sig;
      }
      return rec;
    }
    if (origin.type === "hidden_user") {
      return {
        id: null,
        name: sanitizeDisplayLabel(origin.sender_user_name || "حساب مخفی", 72),
        username: null,
        isBot: false,
        kind: "hidden_user",
        hiddenPrivacy: true,
        ...(originDate ? { originDate } : {}),
        source: "forward_hidden",
      };
    }
  }
  const legDate = Number.isFinite(Number(msg.forward_date)) ? Number(msg.forward_date) : null;
  const legSig = sanitizeDisplayLabel(msg.forward_signature || "", 64) || null;
  if (msg.forward_from) {
    const rec = userRecordFromTgUser(msg.forward_from, "forward_user");
    if (rec && legDate) rec.originDate = legDate;
    return rec;
  }
  if (msg.forward_from_chat) {
    const rec = chatRecordFromTgChat(msg.forward_from_chat, "forward_chat");
    if (rec) {
      if (msg.forward_from_message_id) rec.originMessageId = Number(msg.forward_from_message_id) || null;
      if (legDate) rec.originDate = legDate;
      if (legSig) rec.authorSignature = legSig;
    }
    return rec;
  }
  if (msg.forward_sender_name) {
    return {
      id: null,
      name: sanitizeDisplayLabel(msg.forward_sender_name, 72),
      username: null,
      isBot: false,
      kind: "hidden_user",
      hiddenPrivacy: true,
      ...(legDate ? { originDate } : {}),
      source: "forward_hidden",
    };
  }
  return null;
}

// ── Media / Sticker File-ID Metadata Extractor ──────────────────────
export function extractMediaMeta(msg) {
  if (!msg || typeof msg !== "object") return null;
  if (msg.sticker && typeof msg.sticker === "object") {
    return {
      kind: "sticker",
      label: "استیکر",
      fileId: sanitizeDisplayLabel(msg.sticker.file_id || "", 200) || null,
      fileUniqueId: sanitizeDisplayLabel(msg.sticker.file_unique_id || "", 80) || null,
      stickerSet: normalizeUsername(msg.sticker.set_name) || sanitizeDisplayLabel(msg.sticker.set_name || "", 64) || null,
      emoji: sanitizeDisplayLabel(msg.sticker.emoji || "", 12) || null,
      width: Number(msg.sticker.width) || null,
      height: Number(msg.sticker.height) || null,
      isAnimated: Boolean(msg.sticker.is_animated),
      isVideo: Boolean(msg.sticker.is_video),
      fileSize: Number(msg.sticker.file_size) || null,
    };
  }
  if (Array.isArray(msg.photo) && msg.photo.length) {
    const best = msg.photo[msg.photo.length - 1];
    return {
      kind: "photo",
      label: "عکس",
      fileId: sanitizeDisplayLabel(best?.file_id || "", 200) || null,
      fileUniqueId: sanitizeDisplayLabel(best?.file_unique_id || "", 80) || null,
      width: Number(best?.width) || null,
      height: Number(best?.height) || null,
      fileSize: Number(best?.file_size) || null,
    };
  }
  const simple = [
    ["animation", "گیف / انیمیشن"],
    ["video_note", "ویدیومسیج"],
    ["video", "ویدیو"],
    ["voice", "ویس"],
    ["audio", "فایل صوتی"],
    ["document", "سند / فایل"],
  ];
  for (const [key, label] of simple) {
    const obj = msg[key];
    if (obj && typeof obj === "object" && obj.file_id) {
      return {
        kind: key,
        label,
        fileId: sanitizeDisplayLabel(obj.file_id || "", 200) || null,
        fileUniqueId: sanitizeDisplayLabel(obj.file_unique_id || "", 80) || null,
        fileName: sanitizeDisplayLabel(obj.file_name || "", 80) || null,
        mimeType: sanitizeDisplayLabel(obj.mime_type || "", 64) || null,
        duration: Number(obj.duration) || null,
        width: Number(obj.width) || null,
        height: Number(obj.height) || null,
        fileSize: Number(obj.file_size) || null,
      };
    }
  }
  return null;
}

// ── Entity & text mention extraction ────────────────────────────────
export function extractEntitiesMentions(msg) {
  const results = [];
  const seenIds = new Set();
  const seenUsers = new Set();
  const addRec = (rec) => {
    if (!rec) return;
    if (rec.id && !seenIds.has(rec.id)) {
      seenIds.add(rec.id);
      results.push(rec);
    } else if (!rec.id && rec.username) {
      const low = rec.username.toLowerCase();
      if (!seenUsers.has(low)) {
        seenUsers.add(low);
        results.push(rec);
      }
    }
  };

  const pairs = [
    [String(msg?.text || ""), Array.isArray(msg?.entities) ? msg.entities : []],
    [String(msg?.caption || ""), Array.isArray(msg?.caption_entities) ? msg.caption_entities : []],
  ];

  for (const [body, ents] of pairs) {
    for (const ent of ents) {
      if (!ent || typeof ent !== "object") continue;
      if (ent.type === "text_mention" && ent.user) {
        addRec(userRecordFromTgUser(ent.user, "text_mention"));
      } else if (ent.type === "text_link" && typeof ent.url === "string") {
        const tgUserM = ent.url.match(/^tg:\/\/user\?id=(\d{1,20})\b/i);
        if (tgUserM) {
          const offset = Number(ent.offset) || 0;
          const length = Number(ent.length) || 0;
          const label = length > 0 ? sanitizeDisplayLabel(body.slice(offset, offset + length), 64) : "";
          addRec({
            id: tgUserM[1],
            name: label || `User ${tgUserM[1]}`,
            username: null,
            isBot: false,
            kind: "user",
            source: "tg_link",
          });
        }
      } else if (ent.type === "mention") {
        const offset = Number(ent.offset) || 0;
        const length = Number(ent.length) || 0;
        const slice = length > 0 ? body.slice(offset, offset + length) : "";
        const uname = normalizeUsername(slice);
        if (uname) {
          addRec({ id: null, name: `@${uname}`, username: uname, isBot: false, kind: "mention", source: "mention" });
        }
      }
    }
    for (const m of body.matchAll(/(?<![A-Za-z0-9_])@([A-Za-z][A-Za-z0-9_]{2,63})\b/g)) {
      const uname = normalizeUsername(m[1]);
      if (uname) {
        addRec({ id: null, name: `@${uname}`, username: uname, isBot: false, kind: "mention", source: "mention" });
      }
    }
    for (const m of body.matchAll(/\btg:\/\/user\?id=(\d{1,20})\b/gi)) {
      addRec({ id: m[1], name: `User ${m[1]}`, username: null, isBot: false, kind: "user", source: "tg_link" });
    }
  }
  return results;
}

// ── Full Bot API Message Identity Extraction ────────────────────────
export function extractMessageIdentities(msg) {
  if (!msg || typeof msg !== "object") return null;
  const sender = userRecordFromTgUser(msg.from, "sender");
  const senderChat = chatRecordFromTgChat(msg.sender_chat, "sender_chat");
  const chat = chatRecordFromTgChat(msg.chat, "chat");
  const threadId = validTelegramId(msg.message_thread_id);
  const isTopicMessage = Boolean(msg.is_topic_message);
  const forward = extractForwardRecord(msg);
  const mentions = extractEntitiesMentions(msg);
  const mediaMeta = extractMediaMeta(msg);

  let reply = null;
  if (msg.reply_to_message && typeof msg.reply_to_message === "object") {
    const rm = msg.reply_to_message;
    const rSender = userRecordFromTgUser(rm.from, "reply_sender");
    const rSenderChat = chatRecordFromTgChat(rm.sender_chat, "reply_sender_chat");
    const rForward = extractForwardRecord(rm);
    const rContact = rm.contact && validTelegramId(rm.contact.user_id)
      ? userRecordFromTgUser({ id: rm.contact.user_id, first_name: rm.contact.first_name, last_name: rm.contact.last_name }, "reply_contact")
      : null;
    const rViaBot = userRecordFromTgUser(rm.via_bot, "reply_via_bot");
    const rExternalOrigin = rm.external_reply ? extractForwardRecord({ forward_origin: rm.external_reply.origin }) : null;
    const rExternalChat = rm.external_reply?.chat ? chatRecordFromTgChat(rm.external_reply.chat, "external_reply_chat") : null;
    const rMentions = extractEntitiesMentions(rm);
    const rMedia = extractMediaMeta(rm);
    reply = {
      messageId: rm.message_id || null,
      sender: rSender,
      senderChat: rSenderChat,
      forward: rForward || rExternalOrigin || rExternalChat,
      contact: rContact,
      viaBot: rViaBot,
      mentions: rMentions,
      mediaMeta: rMedia,
    };
  }

  const sharedUsers = Array.isArray(msg.users_shared?.users)
    ? msg.users_shared.users.map((u) => userRecordFromTgUser(u, "users_shared")).filter(Boolean)
    : (validTelegramId(msg.user_shared?.user_id)
      ? [userRecordFromTgUser({ id: msg.user_shared.user_id }, "user_shared")].filter(Boolean)
      : []);

  const sharedChat = msg.chat_shared ? chatRecordFromTgChat(msg.chat_shared, "chat_shared") : null;

  let contact = null;
  if (msg.contact && typeof msg.contact === "object") {
    const cid = validTelegramId(msg.contact.user_id);
    const cname = sanitizeDisplayLabel([msg.contact.first_name, msg.contact.last_name].filter(Boolean).join(" "), 72);
    contact = {
      id: cid,
      name: cname || (cid ? `User ${cid}` : "مخاطب"),
      username: null,
      isBot: false,
      kind: cid ? "user" : "unlinked_contact",
      hasPhone: Boolean(msg.contact.phone_number),
      source: "contact",
    };
  }

  const viaBot = userRecordFromTgUser(msg.via_bot, "via_bot");
  const joinedMembers = Array.isArray(msg.new_chat_members)
    ? msg.new_chat_members.map((u) => userRecordFromTgUser(u, "member_join")).filter(Boolean)
    : [];
  const leftMember = userRecordFromTgUser(msg.left_chat_member, "member_leave");

  const directoryCandidates = [];
  const pushDir = (rec) => {
    if (!rec || !rec.id || rec.isSystemProxy || TELEGRAM_PROXY_SENDER_IDS.has(rec.id)) return;
    if (rec.kind === "user" || rec.source === "forward_user" || rec.source === "users_shared") {
      directoryCandidates.push(rec);
    }
  };
  pushDir(sender);
  if (reply) {
    pushDir(reply.sender);
    pushDir(reply.contact);
    if (reply.forward && reply.forward.kind === "user") pushDir(reply.forward);
    for (const rm of (reply.mentions || [])) if (rm.id) pushDir(rm);
  }
  if (forward && forward.kind === "user") pushDir(forward);
  for (const m of mentions) if (m.id) pushDir(m);
  for (const u of sharedUsers) pushDir(u);
  if (contact && contact.id) pushDir(contact);
  for (const j of joinedMembers) pushDir(j);
  if (leftMember) pushDir(leftMember);

  return {
    messageId: msg.message_id || null,
    sender,
    senderChat,
    chat,
    threadId,
    isTopicMessage,
    reply,
    forward,
    mentions,
    sharedUsers,
    sharedChat,
    contact,
    viaBot,
    mediaMeta,
    joinedMembers,
    leftMember,
    directoryCandidates,
  };
}

// ── Telethon Userbot Event Identity Extraction ──────────────────────
export function extractUserbotEventIdentities(ev) {
  if (!ev || typeof ev !== "object") return null;
  const chatId = validTelegramId(ev.chatId);
  const chatType = sanitizeDisplayLabel(ev.chatType || "group", 24) || "group";
  const chatTitle = sanitizeDisplayLabel(ev.chatTitle || "", 72);
  const chatUsername = normalizeUsername(ev.chatUsername);
  const chat = chatId
    ? {
        id: chatId,
        name: chatTitle || (chatUsername ? `@${chatUsername}` : `${chatType} ${chatId}`),
        username: chatUsername || null,
        isBot: false,
        kind: chatType === "private" ? "user" : chatType,
        source: "chat",
      }
    : null;

  const fromId = validTelegramId(ev.fromId);
  const fromName = sanitizeDisplayLabel(ev.fromName || "", 72);
  const fromUname = normalizeUsername(ev.username);
  const sender = fromId
    ? {
        id: fromId,
        name: fromName || (fromUname ? `@${fromUname}` : `User ${fromId}`),
        username: fromUname || null,
        isBot: Boolean(ev.fromBot),
        isSystemProxy: TELEGRAM_PROXY_SENDER_IDS.has(fromId),
        kind: "user",
        source: "userbot_sender",
      }
    : null;

  let reply = null;
  const rFromId = validTelegramId(ev.replyToFromId);
  const rFwdId = validTelegramId(ev.replyToFwdId);
  if (ev.replyTo || rFromId || rFwdId) {
    const rName = sanitizeDisplayLabel(ev.replyToFromName || "", 72);
    const rUname = normalizeUsername(ev.replyToUsername);
    const rSender = rFromId
      ? {
          id: rFromId,
          name: rName || (rUname ? `@${rUname}` : `User ${rFromId}`),
          username: rUname || null,
          isBot: Boolean(ev.replyToIsBot),
          kind: "user",
          source: "reply_sender",
        }
      : null;
    const rFwdName = sanitizeDisplayLabel(ev.replyToFwdName || "", 72);
    const rFwdUname = normalizeUsername(ev.replyToFwdUsername);
    const rFwd = rFwdId
      ? {
          id: rFwdId,
          name: rFwdName || (rFwdUname ? `@${rFwdUname}` : `Peer ${rFwdId}`),
          username: rFwdUname || null,
          isBot: false,
          kind: rFwdId.startsWith("-100") ? "channel" : rFwdId.startsWith("-") ? "group" : "user",
          source: "reply_forward",
        }
      : (ev.replyToFwdHiddenName
        ? {
            id: null,
            name: sanitizeDisplayLabel(ev.replyToFwdHiddenName, 72),
            username: null,
            isBot: false,
            kind: "hidden_user",
            hiddenPrivacy: true,
            source: "forward_hidden",
          }
        : null);
    reply = {
      messageId: ev.replyTo || null,
      sender: rSender,
      senderChat: null,
      forward: rFwd,
      contact: null,
      viaBot: null,
      mentions: [],
      mediaMeta: null,
    };
  }

  let forward = null;
  const fId = validTelegramId(ev.forwardFromId);
  if (fId) {
    const fName = sanitizeDisplayLabel(ev.forwardFromName || "", 72);
    const fUname = normalizeUsername(ev.forwardUsername);
    forward = {
      id: fId,
      name: fName || (fUname ? `@${fUname}` : `Peer ${fId}`),
      username: fUname || null,
      isBot: false,
      kind: fId.startsWith("-100") ? "channel" : fId.startsWith("-") ? "group" : "user",
      source: "forward_origin",
    };
  } else if (ev.forwardHiddenName || ev.forwarded) {
    forward = {
      id: null,
      name: sanitizeDisplayLabel(ev.forwardHiddenName || "حساب مخفی", 72),
      username: null,
      isBot: false,
      kind: "hidden_user",
      hiddenPrivacy: true,
      source: "forward_hidden",
    };
  }

  const mentions = [];
  const seenU = new Set();
  const seenI = new Set();
  if (Array.isArray(ev.mentions)) {
    for (const m of ev.mentions) {
      if (!m || typeof m !== "object") continue;
      const mid = validTelegramId(m.id);
      const muname = normalizeUsername(m.username);
      const mname = sanitizeDisplayLabel(m.name || "", 64);
      if (mid && !seenI.has(mid)) {
        seenI.add(mid);
        mentions.push({ id: mid, name: mname || (muname ? `@${muname}` : `User ${mid}`), username: muname || null, isBot: false, kind: "user", source: "text_mention" });
      } else if (muname && !seenU.has(muname.toLowerCase())) {
        seenU.add(muname.toLowerCase());
        mentions.push({ id: null, name: mname || `@${muname}`, username: muname, isBot: false, kind: "mention", source: "mention" });
      }
    }
  }
  const textBody = String(ev.text || "");
  for (const m of textBody.matchAll(/(?<![A-Za-z0-9_])@([A-Za-z][A-Za-z0-9_]{2,63})\b/g)) {
    const uname = normalizeUsername(m[1]);
    if (uname && !seenU.has(uname.toLowerCase())) {
      seenU.add(uname.toLowerCase());
      mentions.push({ id: null, name: `@${uname}`, username: uname, isBot: false, kind: "mention", source: "mention" });
    }
  }

  const directoryCandidates = [];
  if (sender && sender.id && !sender.isSystemProxy) directoryCandidates.push(sender);
  if (reply?.sender?.id && !TELEGRAM_PROXY_SENDER_IDS.has(reply.sender.id)) directoryCandidates.push(reply.sender);
  if (reply?.forward?.id && reply.forward.kind === "user") directoryCandidates.push(reply.forward);
  if (forward?.id && forward.kind === "user") directoryCandidates.push(forward);
  for (const m of mentions) if (m.id && !TELEGRAM_PROXY_SENDER_IDS.has(m.id)) directoryCandidates.push(m);

  return {
    messageId: ev.msgId || null,
    sender,
    senderChat: null,
    chat,
    threadId: null,
    isTopicMessage: false,
    reply,
    forward,
    mentions,
    sharedUsers: [],
    sharedChat: null,
    contact: null,
    viaBot: null,
    mediaMeta: null,
    joinedMembers: [],
    leftMember: null,
    directoryCandidates,
  };
}

// ── Scoped Participant Directory (per chatId, KV/DO + isolate) ──────
function ensureLocalMap(chatId) {
  const key = String(chatId);
  let m = localDirectories.get(key);
  if (!m) {
    m = new Map();
    localDirectories.set(key, m);
    while (localDirectories.size > MAX_LOCAL_DIRECTORY_CHATS) {
      const oldest = localDirectories.keys().next().value;
      if (oldest === key) break;
      localDirectories.delete(oldest);
      dirDirtyMeta.delete(oldest);
    }
  } else {
    localDirectories.delete(key);
    localDirectories.set(key, m);
  }
  return m;
}

function mergeCandidatesIntoMap(dirMap, candidates, now = Date.now()) {
  let changedNewOrUpdated = false;
  for (const c of candidates) {
    if (!c || !c.id || c.isSystemProxy || TELEGRAM_PROXY_SENDER_IDS.has(String(c.id))) continue;
    const id = String(c.id);
    const prev = dirMap.get(id);
    const cleanName = sanitizeDisplayLabel(c.name || prev?.name || `User ${id}`, 72) || `User ${id}`;
    const cleanUname = normalizeUsername(c.username) || prev?.username || null;
    const next = {
      id,
      name: cleanName,
      username: cleanUname,
      isBot: Boolean(c.isBot ?? prev?.isBot),
      isPremium: Boolean(c.isPremium ?? prev?.isPremium),
      isVerified: Boolean(c.isVerified ?? prev?.isVerified),
      roleHint: c.roleHint || prev?.roleHint || null,
      dcId: c.dcId || prev?.dcId || null,
      lastSeenMs: now,
    };
    if (
      !prev || prev.name !== next.name || prev.username !== next.username
      || prev.roleHint !== next.roleHint || prev.isPremium !== next.isPremium
      || prev.isVerified !== next.isVerified
    ) {
      changedNewOrUpdated = true;
    }
    dirMap.delete(id);
    dirMap.set(id, next);
  }
  while (dirMap.size > MAX_DIRECTORY_ENTRIES) {
    const oldestId = dirMap.keys().next().value;
    dirMap.delete(oldestId);
  }
  return changedNewOrUpdated;
}

export function observeChatIdentitiesMem(chatId, identities) {
  const cid = validTelegramId(chatId);
  if (!cid || !identities || !Array.isArray(identities.directoryCandidates) || !identities.directoryCandidates.length) {
    return false;
  }
  const map = ensureLocalMap(cid);
  const changed = mergeCandidatesIntoMap(map, identities.directoryCandidates);
  const meta = dirDirtyMeta.get(cid) || { dirty: false, lastSaveMs: 0, loaded: false };
  if (changed) meta.dirty = true;
  dirDirtyMeta.set(cid, meta);
  return changed;
}

export async function loadChatDirectory(env, chatId) {
  const cid = validTelegramId(chatId);
  if (!cid) return [];
  const map = ensureLocalMap(cid);
  const meta = dirDirtyMeta.get(cid) || { dirty: false, lastSaveMs: 0, loaded: false };
  const kv = env?.SYLVIE_KV || null;
  if (kv && !meta.loaded) {
    meta.loaded = true;
    dirDirtyMeta.set(cid, meta);
    try {
      const raw = await kv.get(DIR_KEY_PREFIX + cid);
      if (raw) {
        // Cycle 108: participant directories are user data — stored
        // gzip-packed in the Cloudflare store (legacy plaintext JSON
        // still loads so an un-migrated value never blanks /id).
        const parsed = await unpackUserData(raw);
        if (Array.isArray(parsed)) {
          const memSnapshot = [...map.values()];
          map.clear();
          for (const item of parsed.slice(-MAX_DIRECTORY_ENTRIES)) {
            const id = validTelegramId(item?.id);
            if (!id || TELEGRAM_PROXY_SENDER_IDS.has(id)) continue;
            map.set(id, {
              id,
              name: sanitizeDisplayLabel(item.name || `User ${id}`, 72) || `User ${id}`,
              username: normalizeUsername(item.username) || null,
              isBot: Boolean(item.isBot),
              isPremium: Boolean(item.isPremium),
              isVerified: Boolean(item.isVerified),
              roleHint: item.roleHint ? sanitizeDisplayLabel(item.roleHint, 24) : null,
              dcId: Number.isInteger(item.dcId) ? item.dcId : null,
              lastSeenMs: Number(item.lastSeenMs) || 0,
            });
          }
          for (const item of memSnapshot) {
            const prev = map.get(item.id);
            if (!prev || (item.lastSeenMs || 0) >= (prev.lastSeenMs || 0)) {
              map.delete(item.id);
              map.set(item.id, item);
            }
          }
          while (map.size > MAX_DIRECTORY_ENTRIES) {
            map.delete(map.keys().next().value);
          }
        }
      }
    } catch {
      meta.loaded = false;
    }
  }
  return [...map.values()].sort((a, b) => (b.lastSeenMs || 0) - (a.lastSeenMs || 0));
}

export async function persistChatIdentities(env, chatId, identities = null, force = false) {
  const cid = validTelegramId(chatId);
  if (!cid) return false;
  if (identities) observeChatIdentitiesMem(cid, identities);
  const kv = env?.SYLVIE_KV || null;
  if (!kv) return false;
  const meta = dirDirtyMeta.get(cid) || { dirty: false, lastSaveMs: 0, loaded: false };
  const now = Date.now();
  if (!force) {
    if (!meta.dirty && now - meta.lastSaveMs < DIR_FLUSH_DEBOUNCE_MS) return false;
    if (now - meta.lastSaveMs < 10000 && !meta.dirty) return false;
  }
  await loadChatDirectory(env, cid);
  const map = ensureLocalMap(cid);
  if (!map.size) return false;
  const compact = [...map.values()].slice(-MAX_DIRECTORY_ENTRIES).map((e) => ({
    id: e.id,
    name: e.name,
    ...(e.username ? { username: e.username } : {}),
    ...(e.isBot ? { isBot: true } : {}),
    ...(e.isPremium ? { isPremium: true } : {}),
    ...(e.isVerified ? { isVerified: true } : {}),
    ...(e.roleHint ? { roleHint: e.roleHint } : {}),
    ...(e.dcId ? { dcId: e.dcId } : {}),
    lastSeenMs: e.lastSeenMs || now,
  }));
  try {
    // Cycle 108: user data is compressed at rest (Cloudflare-only).
    await kv.put(DIR_KEY_PREFIX + cid, (await packUserData(compact)) ?? JSON.stringify(compact));
    meta.dirty = false;
    meta.lastSaveMs = now;
    dirDirtyMeta.set(cid, meta);
    return true;
  } catch {
    return false;
  }
}

export function searchChatDirectory(entries, query, limit = 8) {
  if (!Array.isArray(entries) || !entries.length) return [];
  const raw = String(query || "").trim();
  if (!raw) return entries.slice(0, limit);
  const directId = validTelegramId(raw);
  const uname = normalizeUsername(raw);
  const unameLow = uname ? uname.toLowerCase() : null;
  const normQ = normalizeLookupText(raw.replace(/^@+/, ""));
  const qTokens = normQ ? normQ.split(" ").filter((w) => w.length >= 2) : [];

  const scored = [];
  for (const e of entries) {
    if (!e || !e.id) continue;
    let score = 0;
    const eUserLow = e.username ? e.username.toLowerCase() : "";
    const eNormName = normalizeLookupText(e.name || "");
    if (directId && e.id === directId) score = 100;
    else if (unameLow && eUserLow === unameLow) score = 95;
    else if (normQ && eUserLow && eUserLow === normQ) score = 92;
    else if (normQ && eNormName === normQ) score = 88;
    else if (normQ && eNormName && eNormName.startsWith(normQ)) score = 75;
    else if (normQ && eUserLow && eUserLow.startsWith(normQ)) score = 70;
    else if (normQ && eNormName) {
      const words = eNormName.split(" ");
      if (words.includes(normQ)) score = 68;
      else if (normQ.length >= 2 && eNormName.includes(normQ)) score = 55;
      else if (qTokens.length >= 2) {
        const hits = qTokens.filter((t) => eNormName.includes(t) || eUserLow.includes(t)).length;
        if (hits === qTokens.length) score = 60;
        else if (hits > 0) score = 20 + hits * 10;
      }
    }
    if (score > 0) scored.push({ entry: e, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.entry.lastSeenMs || 0) - (a.entry.lastSeenMs || 0));
  return scored.slice(0, limit).map((s) => ({ ...s.entry, matchScore: s.score }));
}

// ── Bot API live probes (admins, member-by-ID, chat stats, public t.me) ─
export async function probeChatAdmins(token, chatId, env = null) {
  const cid = validTelegramId(chatId);
  if (!token || !cid || !cid.startsWith("-")) return [];
  const cached = adminCacheByChat.get(cid);
  if (cached && Date.now() - cached.ts < ADMIN_PROBE_TTL_MS) return cached.admins;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getChatAdministrators`, {
      method: "POST",
      signal: AbortSignal.timeout(4500),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: cid }),
    });
    const data = await res.json().catch(() => ({}));
    if (!data || !data.ok || !Array.isArray(data.result)) return [];
    const admins = data.result
      .map((m) => {
        const rec = userRecordFromTgUser(m?.user, "admin");
        if (!rec) return null;
        rec.roleHint = m.status === "creator" ? "creator" : "admin";
        if (m.custom_title) rec.customTitle = sanitizeDisplayLabel(m.custom_title, 32);
        return rec;
      })
      .filter(Boolean);
    adminCacheByChat.set(cid, { ts: Date.now(), admins });
    while (adminCacheByChat.size > MAX_LOCAL_ADMIN_CHATS) {
      adminCacheByChat.delete(adminCacheByChat.keys().next().value);
    }
    if (admins.length) {
      const map = ensureLocalMap(cid);
      mergeCandidatesIntoMap(map, admins);
      if (env?.SYLVIE_KV) await persistChatIdentities(env, cid, null, true).catch(() => false);
    }
    return admins;
  } catch {
    return [];
  }
}

export async function probeGroupMemberById(token, chatId, userId, env = null) {
  const cid = validTelegramId(chatId);
  const uid = validTelegramId(userId);
  if (!token || !cid || !cid.startsWith("-") || !uid || uid.startsWith("-")) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getChatMember`, {
      method: "POST",
      signal: AbortSignal.timeout(4500),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: cid, user_id: Number(uid) || uid }),
    });
    const data = await res.json().catch(() => ({}));
    if (!data || !data.ok || !data.result?.user) return null;
    const rec = userRecordFromTgUser(data.result.user, "group_member");
    if (!rec) return null;
    const st = String(data.result.status || "");
    if (st === "creator") rec.roleHint = "creator";
    else if (st === "administrator") rec.roleHint = "admin";
    else if (st) rec.memberStatus = st;
    if (data.result.custom_title) rec.customTitle = sanitizeDisplayLabel(data.result.custom_title, 32);
    const map = ensureLocalMap(cid);
    mergeCandidatesIntoMap(map, [rec]);
    if (env?.SYLVIE_KV) await persistChatIdentities(env, cid, null, true).catch(() => false);
    return rec;
  } catch {
    return null;
  }
}

export async function enrichChatInfoViaBotApi(token, chatIdOrUsername) {
  const raw = String(chatIdOrUsername || "").trim();
  const uname = normalizeUsername(raw);
  const cid = validTelegramId(raw);
  const target = uname ? `@${uname}` : cid;
  if (!token || !target) return null;
  const cached = chatInfoCache.get(target);
  if (cached && Date.now() - cached.ts < CHAT_INFO_TTL_MS) return cached.info;
  try {
    const [chatRes, countRes] = await Promise.all([
      fetch(`https://api.telegram.org/bot${token}/getChat`, {
        method: "POST",
        signal: AbortSignal.timeout(4500),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: target }),
      }).then((r) => r.json()).catch(() => null),
      cid && cid.startsWith("-")
        ? fetch(`https://api.telegram.org/bot${token}/getChatMemberCount`, {
            method: "POST",
            signal: AbortSignal.timeout(4500),
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: target }),
          }).then((r) => r.json()).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (!chatRes || !chatRes.ok || !chatRes.result) return null;
    const rec = chatRecordFromTgChat(chatRes.result, "bot_get_chat");
    if (!rec) return null;
    if (countRes?.ok && Number.isInteger(countRes.result)) {
      rec.memberCount = countRes.result;
    }
    chatInfoCache.set(target, { ts: Date.now(), info: rec });
    while (chatInfoCache.size > MAX_LOCAL_ADMIN_CHATS) {
      chatInfoCache.delete(chatInfoCache.keys().next().value);
    }
    return rec;
  } catch {
    return null;
  }
}

export async function resolveUsernameViaBotApi(token, usernameOrId) {
  return enrichChatInfoViaBotApi(token, usernameOrId);
}

// ── Bot self-identity (Bot API getMe) ───────────────────────────────
// The bot's own numeric id is knowable ONLY from getMe (or from the
// token prefix — never guess it). Cycle 124: the LLM fabricated a
// bot id because no grounded line carried it. We resolve it once via
// getMe, cache it per-isolate (keyed by token, never logged), and
// feed it to both /id rendering and AI grounding. On any failure we
// return null and callers must say so honestly instead of inventing
// a number.
export const BOT_SELF_QUERY_SENTINEL = "__bot_self__";

export function isBotSelfIdQuery(raw) {
  const q = normalizeLookupText(raw);
  if (!q) return false;
  if (q === BOT_SELF_QUERY_SENTINEL) return true;
  if (q.startsWith("@")) return false; // explicit @username lookup wins
  if (/^(bot|sylvie|robot|بات|سیلوی|ربات|تو|خودت)$/.test(q)) return true;
  const hasIdRef = /(آیدی|ایدی|شناسه|numeric|telegram\s*id|\bid\b)/.test(q);
  if (!hasIdRef) return false;
  const hasBotRef =
    /(سیلوی|ربات|بات)/.test(q) ||
    /(^|\s)(خودت|sylvie|yourself|your|bot|robot)(\s|$)/.test(q) ||
    /\b(bot|robot|sylvie)\b/.test(q) ||
    // «آیدی عددی تو/خودت»: عددی/تلگرام may sit between the ID word and تو.
    /(آیدی|ایدی|شناسه)(?:\s+(?:عددی|تلگرام))?\s+(تو|خودت)(?=$|\s)/.test(q);
  if (!hasBotRef) return false;
  // «آیدی خودم/من» is the SPEAKER, not the bot — never hijack it.
  if (/(آیدی|ایدی|شناسه)\s*(?:عددیم|من|خودم)\b/.test(q) && !/(سیلوی|ربات|بات|sylvie|bot|robot)/.test(q)) return false;
  return true;
}

export async function resolveBotSelfIdentity(token) {
  const tok = typeof token === "string" ? token.trim() : "";
  if (!tok) return null;
  const cached = botSelfCacheByToken.get(tok);
  if (cached) {
    const age = Date.now() - cached.ts;
    if (cached.rec && age < BOT_SELF_TTL_MS) return cached.rec;
    if (!cached.rec && age < BOT_SELF_FAIL_TTL_MS) return null;
  }
  let rec = null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${tok}/getMe`, {
      method: "POST",
      signal: AbortSignal.timeout(4500),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    if (data && data.ok && data.result && typeof data.result === "object") {
      const r = data.result;
      const candidate = {
        ...r,
        username: r.username || (Array.isArray(r.active_usernames) ? r.active_usernames[0] : null),
      };
      rec = userRecordFromTgUser(candidate, "bot_self_getme");
      if (rec) rec.isBot = true;
    }
  } catch {
    rec = null;
  }
  botSelfCacheByToken.set(tok, { ts: Date.now(), rec });
  while (botSelfCacheByToken.size > 4) {
    botSelfCacheByToken.delete(botSelfCacheByToken.keys().next().value);
  }
  return rec;
}

// Public t.me/<username> HTML existence check (strictly disabled in Privacy Mode)
export async function probePublicTmeUsername(username, env = null) {
  if (env && isPrivacyMode(env)) return null;
  const uname = normalizeUsername(username);
  if (!uname) return null;
  try {
    const res = await fetch(`https://t.me/${uname}`, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(3500),
      headers: { "User-Agent": "TelegramBot (like TwitterBot)" },
    });
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 65536);
    const titleM = html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i)
      || html.match(/class=["']tgme_page_title["'][^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/i);
    if (!titleM) return null;
    const safeCp = (cp) => (Number.isInteger(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "");
    const rawTitle = titleM[1]
      .replace(/<[^>]*>/g, "")
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCp(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => safeCp(parseInt(d, 10)))
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    const cleanTitle = sanitizeDisplayLabel(rawTitle, 72);
    if (!cleanTitle || /^Telegram:\s*Contact\s+@/i.test(cleanTitle)) return null;
    const extraM = html.match(/class=["']tgme_page_extra["'][^>]*>([\s\S]*?)<\/div>/i);
    const extraTxt = extraM ? sanitizeDisplayLabel(extraM[1].replace(/<[^>]*>/g, ""), 48) : "";
    const isChannelOrGroup = /\b(?:subscribers|members|اعضا|مشترک)\b/i.test(extraTxt);
    return {
      username: uname,
      title: cleanTitle,
      extra: extraTxt || null,
      kindHint: isChannelOrGroup ? "channel_or_group" : "user_or_bot",
    };
  } catch {
    return null;
  }
}

// ── Native Telegram Picker Keyboard & One-Tap Copy Inline Keyboards ─
export function buildNativePickerReplyKeyboard() {
  return applyResponsiveKeyboardLayout({
    keyboard: [
      [
        {
          text: "👤 انتخاب کاربر",
          request_users: {
            request_id: 101,
            max_quantity: 5,
            user_is_bot: false,
            request_name: true,
            request_username: true,
          },
        },
        {
          text: "🤖 انتخاب ربات",
          request_users: {
            request_id: 104,
            max_quantity: 3,
            user_is_bot: true,
            request_name: true,
            request_username: true,
          },
        },
      ],
      [
        {
          text: "💬 انتخاب گروه",
          request_chat: {
            request_id: 102,
            chat_is_channel: false,
            request_title: true,
            request_username: true,
          },
        },
        {
          text: "📢 انتخاب کانال",
          request_chat: {
            request_id: 103,
            chat_is_channel: true,
            request_title: true,
            request_username: true,
          },
        },
      ],
      [{ text: "✖️ بستن کیبورد" }],
    ],
    resize_keyboard: true,
    one_time_keyboard: true,
  }, { surface: "reply" });
}

export function buildPickerInlineTrigger() {
  return applyResponsiveKeyboardLayout({
    inline_keyboard: [
      [{ text: "👤 انتخاب کاربر یا چت از تلگرام", callback_data: "id_open_picker" }],
    ],
  });
}

function shortCopyLabel(rec, maxLen = 14) {
  const base = sanitizeDisplayLabel(rec?.name || "", maxLen);
  if (base && !base.startsWith("User ") && !base.startsWith("Peer ")) return base;
  if (rec?.username) return `@${rec.username.slice(0, Math.max(4, maxLen - 1))}`;
  return rec?.kind === "channel" ? "کانال" : (rec?.kind === "group" || rec?.kind === "supergroup") ? "گروه" : "آیدی";
}

function deriveExposureTarget(matches = []) {
  const m = (matches || []).find((x) => x && !x.isSystemProxy && (x.id || x.username));
  if (!m) return null;
  if (m.id) return `id:${m.id}`;
  if (m.username) return `u:${m.username}`;
  return null;
}

export function buildIdActionKeyboard(items = [], {
  detailed = false,
  detailTarget = null,
  includePicker = false,
  fileIdToCopy = null,
  exposureTarget = null,
  surface = "private",
} = {}) {
  const limits = resolveSurfaceLimits(surface);
  const pairCap = limits.maxCols[2];
  const singleCap = limits.maxCols[1];
  const rows = [];
  const seenCopy = new Set();
  const uniqueItems = [];
  for (const item of items) {
    const val = String(item?.id || "").trim();
    if (!val || seenCopy.has(val) || val.length > 256) continue;
    seenCopy.add(val);
    uniqueItems.push({ val, item });
    if (uniqueItems.length >= 4) break;
  }
  for (let i = 0; i < uniqueItems.length; i += 2) {
    const pair = uniqueItems.slice(i, i + 2);
    if (pair.length === 2) {
      const candBtns = pair.map(({ val, item }) => {
        const label = shortCopyLabel(item, 6);
        return { text: `📋 ${label}: ${val}`, copy_text: { text: val } };
      });
      if (candBtns.every((b) => measureVisualWidth(b.text) <= pairCap) && pair.every(({ val }) => val.length <= 10)) {
        rows.push(candBtns);
      } else {
        for (const { val, item } of pair) {
          const label = shortCopyLabel(item, 14);
          rows.push([{ text: fitButtonLabel(`📋 کپی ${label}: ${val}`, singleCap), copy_text: { text: val } }]);
        }
      }
    } else {
      const { val, item } = pair[0];
      const label = shortCopyLabel(item, 16);
      rows.push([{ text: fitButtonLabel(`📋 کپی ${label}: ${val}`, singleCap), copy_text: { text: val } }]);
    }
  }
  if (fileIdToCopy && String(fileIdToCopy).length <= 256) {
    rows.push([{ text: "📎 کپی file_id رسانه", copy_text: { text: String(fileIdToCopy) } }]);
  }
  const navRow = [];
  if (detailTarget) {
    const cb = detailed ? `id_compact_${detailTarget}` : `id_detail_${detailTarget}`;
    if (UTF8_ENCODER.encode(cb).length <= 64) {
      navRow.push({
        text: detailed ? "📋 نمای خلاصه" : "🔍 جزئیات کامل",
        callback_data: cb,
      });
    }
  }
  if (includePicker) {
    navRow.push({ text: "👤 انتخاب کاربر", callback_data: "id_open_picker" });
  }
  if (navRow.length) rows.push(navRow);
  if (exposureTarget) {
    const expCb = `idcheck_run_${exposureTarget}`;
    if (UTF8_ENCODER.encode(expCb).length <= 64) {
      rows.push([{ text: "🛡 بررسی افشا و امنیت", callback_data: expCb }]);
    }
  }
  return rows.length
    ? applyResponsiveKeyboardLayout({ inline_keyboard: rows }, { surface })
    : null;
}

// ── /id Query Parser & Multi-Target Splitter ────────────────────────
export function parseIdCommandQuery(rawText) {
  const txt = String(rawText || "").trim();
  const m = txt.match(/^\/(?:id|myid|info)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!m) return { isCommand: false, cmd: null, query: "" };
  const cmd = txt.slice(1).split(/[\s@]/)[0].toLowerCase();
  const query = String(m[1] || "").trim();
  return { isCommand: true, cmd, query };
}

export function splitMultiIdQueries(rawQuery) {
  const q = String(rawQuery || "").trim();
  if (!q) return [];
  // Explicit comma / newline / Persian semicolon separation
  if (/[,،\n]/.test(q)) {
    const parts = q.split(/[,،\n]+/).map((s) => s.trim()).filter(Boolean);
    if (parts.length > 1) return [...new Set(parts)].slice(0, 5);
  }
  // All whitespace tokens are @usernames or valid numeric IDs
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => /^@[A-Za-z][A-Za-z0-9_]{2,63}$/.test(t) || validTelegramId(t))) {
    return [...new Set(tokens)].slice(0, 5);
  }
  // Persian/Arabic conjunction « و » separating distinct targets (e.g. "علی و مهدی" or "@a و @b")
  if (/\s+و\s+/.test(q)) {
    const parts = q.split(/\s+و\s+/).map((s) => s.trim()).filter((s) => s.length >= 2);
    if (parts.length >= 2) return [...new Set(parts)].slice(0, 5);
  }
  return [q];
}

// ── Pro Telegram HTML Card Renderer (Compact /id vs Rich /info) ─────
function entityTypeLabel(rec) {
  if (!rec) return "کاربر";
  if (rec.kind === "channel") return "کانال";
  if (rec.kind === "supergroup") return "سوپرگروه";
  if (rec.kind === "group") return "گروه";
  if (rec.isBot) return "ربات";
  return "کاربر";
}

function entityBadges(rec, detailed = false) {
  if (!rec) return [];
  const badges = [];
  if (rec.roleHint === "creator") badges.push("👑 مالک گروه");
  else if (rec.roleHint === "admin") badges.push("🛡 ادمین");
  if (rec.customTitle) badges.push(`🏷 ${escapeIdentityHtml(rec.customTitle)}`);
  if (rec.isBot) badges.push("🤖 ربات");
  if (rec.isPremium) badges.push("⭐️ پریمیوم");
  if (rec.isVerified) badges.push("✓ تأییدشده");
  if (rec.isForum) badges.push("🧵 انجمن (Forum)");
  if (rec.isScam) badges.push("⚠️ هشدار اسکم");
  if (rec.isFake) badges.push("⚠️ حساب جعلی");
  if (detailed && rec.dcId) badges.push(`🌐 DC ${rec.dcId}`);
  if (detailed && rec.languageCode) badges.push(`🗣 ${escapeIdentityHtml(rec.languageCode.toUpperCase())}`);
  return badges;
}

function profileAnchorHtml(rec) {
  if (!rec) return "";
  const safeName = escapeIdentityHtml(rec.name || (rec.username ? `@${rec.username}` : rec.id));
  if (rec.username) {
    return `<a href="https://t.me/${escapeIdentityHtml(rec.username)}">${safeName}</a>`;
  }
  if (rec.id && rec.kind === "user" && !rec.isSystemProxy) {
    return `<a href="tg://user?id=${escapeIdentityHtml(rec.id)}">${safeName}</a>`;
  }
  return `<b>${safeName}</b>`;
}

function formatRecordHtml(label, rec, detailed = false) {
  if (!rec) return "";
  if (rec.hiddenPrivacy) {
    const dt = detailed && rec.originDate ? `\n└ 🕒 تاریخ پیام اصلی: ${escapeIdentityHtml(formatUnixDateDual(rec.originDate))}` : "";
    return `${label}\n<blockquote>🔒 <b>${escapeIdentityHtml(rec.name)}</b>\n└ <i>این کاربر حریم خصوصی فوروارد را روشن کرده است؛ تلگرام شناسهٔ عددی او را به ربات ارسال نمی‌کند.</i>${dt}</blockquote>`;
  }
  const lines = [];
  lines.push(`🔢 <b>آیدی عددی:</b> <code>${escapeIdentityHtml(rec.id)}</code>`);
  const showName = rec.name && rec.name !== `User ${rec.id}` && rec.name !== `Peer ${rec.id}`;
  if (showName) {
    lines.push(`├ <b>نام:</b> ${profileAnchorHtml(rec)}`);
  }
  if (rec.username) {
    lines.push(`├ <b>یوزرنیم:</b> @${escapeIdentityHtml(rec.username)}`);
  }
  const badges = entityBadges(rec, detailed);
  const typeTag = `${entityTypeLabel(rec)}${badges.length ? ` · ${badges.join(" · ")}` : ""}`;
  lines.push(`├ <b>نوع / وضعیت:</b> ${typeTag}`);
  if (rec.threadId) {
    lines.push(`├ <b>آیدی تاپیک (Topic):</b> <code>${escapeIdentityHtml(rec.threadId)}</code>`);
  }

  if (detailed) {
    if (Number.isInteger(rec.memberCount)) {
      lines.push(`├ <b>تعداد اعضا:</b> ${rec.memberCount.toLocaleString("en-US")}`);
    }
    if (rec.linkedChatId) {
      lines.push(`├ <b>چت/کانال متصل:</b> <code>${escapeIdentityHtml(rec.linkedChatId)}</code>`);
    }
    if (rec.slowModeDelay) {
      lines.push(`├ <b>حالت آهسته:</b> هر ${rec.slowModeDelay} ثانیه`);
    }
    if (rec.originDate) {
      lines.push(`├ <b>تاریخ منبع:</b> ${escapeIdentityHtml(formatUnixDateDual(rec.originDate))}`);
    }
    if (rec.originMessageId && rec.username) {
      lines.push(`├ <b>لینک پیام اصلی:</b> https://t.me/${escapeIdentityHtml(rec.username)}/${rec.originMessageId}`);
    }
    if (rec.authorSignature) {
      lines.push(`├ <b>امضای نویسنده:</b> ${escapeIdentityHtml(rec.authorSignature)}`);
    }
    if (rec.bio) {
      lines.push(`├ <b>بیو / معرفی:</b> ${escapeIdentityHtml(rec.bio)}`);
    }
  }
  // Replace last branch "├" with clean "└"
  if (lines.length > 1) {
    const lastIdx = lines.length - 1;
    lines[lastIdx] = lines[lastIdx].replace(/^├ /, "└ ");
  }
  return `${label}\n<blockquote>${lines.join("\n")}</blockquote>`;
}

function formatMediaBlockHtml(media) {
  if (!media || !media.fileId) return "";
  const lines = [`📎 <b>فایل (${escapeIdentityHtml(media.label)}):</b>`];
  lines.push(`├ <code>file_id</code>: <code>${escapeIdentityHtml(media.fileId)}</code>`);
  if (media.fileUniqueId) lines.push(`├ <code>unique_id</code>: <code>${escapeIdentityHtml(media.fileUniqueId)}</code>`);
  if (media.stickerSet) lines.push(`├ <b>پک استیکر:</b> ${escapeIdentityHtml(media.stickerSet)}${media.emoji ? ` (${escapeIdentityHtml(media.emoji)})` : ""}`);
  if (media.fileName) lines.push(`├ <b>نام فایل:</b> ${escapeIdentityHtml(media.fileName)}`);
  if (media.mimeType) lines.push(`├ <b>نوع MIME:</b> <code>${escapeIdentityHtml(media.mimeType)}</code>`);
  if (media.width && media.height) lines.push(`├ <b>ابعاد:</b> ${media.width}×${media.height}`);
  if (media.duration) lines.push(`├ <b>مدت:</b> ${media.duration} ثانیه`);
  if (media.fileSize) lines.push(`├ <b>حجم:</b> ${formatBytesShort(media.fileSize)}`);
  if (lines.length > 1) lines[lines.length - 1] = lines[lines.length - 1].replace(/^├ /, "└ ");
  return `<blockquote expandable>${lines.join("\n")}</blockquote>`;
}

export function truncateTelegramHtmlSafe(html, maxChars = 3900) {
  const s = String(html || "");
  if (s.length <= maxChars) return s;
  return `${s.slice(0, maxChars - 40).replace(/<[^>]*$/, "")}\n… <i>(ادامه کوتاه شد)</i>`;
}

// ── Multi-tier ID Resolution & Report Builder ───────────────────────
async function resolveSingleTarget({
  env,
  token,
  identities,
  query = "",
  chatId,
  isPrivate = false,
  isGroup = false,
  callerIsOwner = false,
  isUserbotSurface = false,
  lookupViaUserbot = null,
  detailed = false,
}) {
  const q = String(query || "").trim();
  const qNorm = normalizeLookupText(q);
  const qUname = normalizeUsername(q);
  const qDirectId = validTelegramId(q);

  // 3a) Direct numeric ID provided
  if (qDirectId) {
    let rec = null;
    if (token && isGroup && !qDirectId.startsWith("-")) {
      rec = await probeGroupMemberById(token, chatId, qDirectId, env);
    }
    // Security rule: never probe global Bot API getChat(userId) for an external
    // user inside a group (would expose private DM profiles to group guests).
    const allowGlobalGetChat = qDirectId.startsWith("-") || (isPrivate && callerIsOwner);
    if (!rec && token && allowGlobalGetChat) {
      rec = await enrichChatInfoViaBotApi(token, qDirectId);
    }
    if (rec) {
      return {
        action: "resolved",
        matches: [rec],
        html: formatRecordHtml("🆔 <b>اطلاعات شناسهٔ عددی</b>", rec, detailed),
        detailTarget: `id:${rec.id}`,
      };
    }
    const dirEntries = await loadChatDirectory(env, chatId);
    const hit = dirEntries.find((e) => e.id === qDirectId);
    if (hit) {
      return {
        action: "resolved",
        matches: [hit],
        html: formatRecordHtml("🆔 <b>اطلاعات شناسهٔ عددی در این چت</b>", hit, detailed),
        detailTarget: `id:${hit.id}`,
      };
    }
    if (typeof lookupViaUserbot === "function" && isPrivate && callerIsOwner) {
      const ubDirect = await lookupViaUserbot({
        chatId: String(chatId),
        query: qDirectId,
        groupOnly: false,
      }).catch(() => null);
      if (ubDirect?.matches?.length) {
        const m = ubDirect.matches[0];
        const norm = {
          id: validTelegramId(m.id) || qDirectId,
          name: sanitizeDisplayLabel(m.name || `Peer ${qDirectId}`, 72),
          username: normalizeUsername(m.username) || null,
          isBot: Boolean(m.isBot),
          isPremium: Boolean(m.isPremium),
          isVerified: Boolean(m.isVerified),
          isScam: Boolean(m.isScam),
          isFake: Boolean(m.isFake),
          dcId: m.dcId || null,
          memberCount: m.memberCount ?? null,
          kind: sanitizeDisplayLabel(m.kind || "user", 24),
        };
        return {
          action: "resolved",
          matches: [norm],
          html: formatRecordHtml("🆔 <b>اطلاعات شناسهٔ عددی</b>", norm, detailed),
          detailTarget: `id:${norm.id}`,
        };
      }
    }
    const guessType = qDirectId.startsWith("-100") ? "کانال یا سوپرگروه" : qDirectId.startsWith("-") ? "گروه" : "حساب کاربری یا ربات";
    return {
      action: "resolved",
      matches: [{ id: qDirectId, name: `شناسه ${qDirectId}`, username: null, kind: qDirectId.startsWith("-") ? "group" : "user" }],
      html: `🆔 <b>شناسهٔ عددی:</b> <code>${escapeIdentityHtml(qDirectId)}</code>\n<blockquote>📌 قالب معتبر (${guessType})\n└ <i>پروفایل این شناسه در این چت یا برای ربات قابل‌دسترسی مستقیم نبود.</i></blockquote>`,
      detailTarget: null,
    };
  }

  // 3b) Text mention / tg_link directly inside the same message
  if (identities?.mentions?.length) {
    const directMention = identities.mentions.filter((m) => m.id);
    if (directMention.length) {
      const matched = searchChatDirectory(directMention, q, 5);
      const list = matched.length ? matched : directMention;
      return {
        action: "resolved",
        matches: list,
        html: list.map((u) => formatRecordHtml("🏷 <b>کاربر منشن‌شده</b>", u, detailed)).join("\n\n"),
        detailTarget: list.length === 1 ? `id:${list[0].id}` : null,
      };
    }
  }

  // 3c) Chat-scoped directory (isolated strictly to THIS chatId)
  const dirEntries = await loadChatDirectory(env, chatId);
  let dirMatches = searchChatDirectory(dirEntries, q, 6);
  if (qUname) {
    dirMatches = dirMatches.filter((e) => e.username && e.username.toLowerCase() === qUname.toLowerCase());
  }
  if (dirMatches.length) {
    // Opportunistically enrich a single direct group hit if detailed mode requested
    if (detailed && dirMatches.length === 1 && token && isGroup) {
      const liveRec = await probeGroupMemberById(token, chatId, dirMatches[0].id, env);
      if (liveRec) dirMatches[0] = { ...dirMatches[0], ...liveRec };
    }
    const blocks = dirMatches.map((u, idx) =>
      formatRecordHtml(dirMatches.length > 1 ? `🔎 <b>نتیجهٔ ${idx + 1} در این چت</b>` : "🔎 <b>یافته‌شده در همین چت</b>", u, detailed),
    );
    return {
      action: "resolved",
      matches: dirMatches,
      html: blocks.join("\n\n"),
      detailTarget: dirMatches.length === 1 ? `id:${dirMatches[0].id}` : null,
    };
  }

  // 3d) In groups: probe Bot API getChatAdministrators
  if (isGroup && token) {
    const admins = await probeChatAdmins(token, chatId, env);
    if (admins.length) {
      let adminHits = searchChatDirectory(admins, q, 6);
      if (qUname) adminHits = adminHits.filter((e) => e.username && e.username.toLowerCase() === qUname.toLowerCase());
      if (adminHits.length) {
        return {
          action: "resolved",
          matches: adminHits,
          html: adminHits.map((u) => formatRecordHtml("🛡 <b>ادمین / سازندهٔ گروه</b>", u, detailed)).join("\n\n"),
          detailTarget: adminHits.length === 1 ? `id:${adminHits[0].id}` : null,
        };
      }
    }
  }

  // 3e) @username via Bot API getChat (enriched with memberCount/bio/linkedChat)
  if (qUname && token) {
    const apiMatch = await enrichChatInfoViaBotApi(token, `@${qUname}`);
    if (apiMatch) {
      return {
        action: "resolved",
        matches: [apiMatch],
        html: formatRecordHtml("🌐 <b>اطلاعات دریافتی از تلگرام</b>", apiMatch, detailed),
        detailTarget: `id:${apiMatch.id}`,
      };
    }
  }

  // 3f) Live MTProto Userbot lookup (strictly scoped by groupOnly in groups)
  if (typeof lookupViaUserbot === "function" && ((isGroup && (qUname || qNorm.length >= 2)) || (isPrivate && callerIsOwner && qUname))) {
    const ubRes = await lookupViaUserbot({
      chatId: String(chatId),
      query: qUname ? `@${qUname}` : q,
      groupOnly: !isPrivate,
    }).catch(() => null);
    if (ubRes && Array.isArray(ubRes.matches) && ubRes.matches.length) {
      const normalized = ubRes.matches
        .map((m) => {
          const id = validTelegramId(m?.id);
          if (!id) return null;
          return {
            id,
            name: sanitizeDisplayLabel(m.name || m.title || `Peer ${id}`, 72) || `Peer ${id}`,
            username: normalizeUsername(m.username) || null,
            isBot: Boolean(m.isBot),
            isPremium: Boolean(m.isPremium),
            isVerified: Boolean(m.isVerified),
            isScam: Boolean(m.isScam),
            isFake: Boolean(m.isFake),
            dcId: Number.isInteger(m.dcId) ? m.dcId : null,
            memberCount: Number.isInteger(m.memberCount) ? m.memberCount : null,
            kind: sanitizeDisplayLabel(m.kind || "user", 24) || "user",
          };
        })
        .filter(Boolean);
      if (normalized.length) {
        if (isGroup) {
          const map = ensureLocalMap(String(chatId));
          mergeCandidatesIntoMap(map, normalized.filter((x) => x.kind === "user"));
          if (env?.SYLVIE_KV) await persistChatIdentities(env, chatId, null, true).catch(() => false);
        }
        return {
          action: "resolved",
          matches: normalized,
          html: normalized.map((u, idx) =>
            formatRecordHtml(normalized.length > 1 ? `🔎 <b>نتیجهٔ ${idx + 1}</b>` : "🔎 <b>آیدی عددی یافت‌شده</b>", u, detailed),
          ).join("\n\n"),
          detailTarget: normalized.length === 1 ? `id:${normalized[0].id}` : null,
        };
      }
    }
  }

  // 3g) Public t.me/@username existence check (outside Privacy Mode)
  let publicHint = null;
  if (qUname && !(env && isPrivacyMode(env))) {
    publicHint = await probePublicTmeUsername(qUname, env);
  }
  if (publicHint) {
    const extraInfo = publicHint.extra ? ` (${escapeIdentityHtml(publicHint.extra)})` : "";
    const how = isPrivate && !isUserbotSurface
      ? "دکمهٔ <b>«👤 انتخاب از تلگرام»</b> زیر را بزنید یا یک پیام از این اکانت/کانال به اینجا فوروارد کنید تا آیدی عددیش استخراج شود."
      : "روی یکی از پیام‌هایش <b>ریپلای</b> بزنید و بنویسید <code>/id</code> یا یک پیامش را به گفتگوی خصوصی فوروارد کنید.";
    return {
      action: "not_found",
      matches: [],
      html: `🔎 <b>یوزرنیم @${escapeIdentityHtml(publicHint.username)} در تلگرام وجود دارد</b>\n` +
        `<blockquote>📛 <b>نام عمومی:</b> ${escapeIdentityHtml(publicHint.title)}${extraInfo}\n` +
        `🔒 تلگرام به‌صورت پیش‌فرض آیدی عددی حساب‌های شخصی را به Bot API نشان نمی‌دهد.\n` +
        `└ 💡 ${how}</blockquote>`,
      inlineKeyboard: isPrivate && !isUserbotSurface ? buildPickerInlineTrigger() : null,
    };
  }

  // 3h) Honest, accurate fallback — NEVER fabricate an ID
  if (isPrivate && !isUserbotSurface) {
    return {
      action: "not_found",
      matches: [],
      html: `⚠️ الان نمی‌توانم آیدی عددی «<b>${escapeIdentityHtml(q)}</b>» را مستقیماً ببینم.\n` +
        `<blockquote>تلگرام به ربات‌ها اجازهٔ جستجوی عمومی کاربران با نام یا یوزرنیم شخصی را نمی‌دهد.\n\n` +
        `💡 <b>روش‌های تضمینی:</b>\n` +
        `• دکمهٔ <b>«👤 انتخاب کاربر یا چت از تلگرام»</b> زیر را بزنید و کاربر/ربات/گروه/کانال را انتخاب کنید.\n` +
        `• یا یک پیام از او را به همین چت فوروارد کنید (یا کارت مخاطبش را بفرستید).</blockquote>`,
      inlineKeyboard: buildPickerInlineTrigger(),
    };
  }
  return {
    action: "not_found",
    matches: [],
    html: `⚠️ آیدی عددی «<b>${escapeIdentityHtml(q)}</b>» الان در این ${isGroup ? "گروه" : "چت"} قابل‌مشاهده نیست.\n` +
      `<blockquote>💡 روی یکی از پیام‌هایش <b>ریپلای</b> بزنید و بنویسید <code>/id</code>، یا یک پیامش را به گفتگوی خصوصی فوروارد کنید.</blockquote>`,
  };
}

export async function resolveTargetIdentity({
  env,
  token,
  identities,
  query = "",
  chatId,
  isPrivate = false,
  isGroup = false,
  callerIsOwner = false,
  isUserbotSurface = false,
  lookupViaUserbot = null,
  detailed = false,
}) {
  const q = String(query || "").trim();
  const qNorm = normalizeLookupText(q);

  if (/^(close|hide|بستن)$/i.test(qNorm)) {
    return { action: "close_picker", html: "✅ کیبورد انتخاب بسته شد.", removeKeyboard: true };
  }
  if (/^(pick|picker|انتخاب)$/i.test(qNorm)) {
    if (!isPrivate || isUserbotSurface) {
      return {
        action: "hint",
        html: "ℹ️ دکمهٔ انتخاب مستقیم فقط در گفتگوی خصوصیِ ربات در دسترس است. در گروه روی پیام فرد ریپلای بزنید و <code>/id</code> بفرستید یا <code>/id @username</code> بدهید.",
      };
    }
    return {
      action: "open_picker",
      html: "👇 یکی از دکمه‌های زیر را بزنید تا از لیست تلگرام خودتان کاربر، ربات، گروه یا کانال انتخاب کنید:",
      replyKeyboard: buildNativePickerReplyKeyboard(),
    };
  }

  // Case 1: Native picker responses (users_shared / chat_shared)
  if (identities?.sharedUsers?.length) {
    const blocks = identities.sharedUsers.map((u, i) =>
      formatRecordHtml(identities.sharedUsers.length > 1 ? `👤 <b>کاربر انتخاب‌شده (${i + 1})</b>` : "👤 <b>کاربر انتخاب‌شده</b>", u, true),
    );
    return {
      action: "resolved",
      matches: identities.sharedUsers,
      html: truncateTelegramHtmlSafe(blocks.join("\n\n")),
      removeKeyboard: true,
      inlineKeyboard: !isUserbotSurface ? buildIdActionKeyboard(identities.sharedUsers, {
        includePicker: isPrivate,
        exposureTarget: deriveExposureTarget(identities.sharedUsers),
        surface: isPrivate ? "private" : "group",
      }) : null,
    };
  }
  if (identities?.sharedChat) {
    const label = identities.sharedChat.kind === "channel" ? "📢 <b>کانال انتخاب‌شده</b>" : "💬 <b>گروه/چت انتخاب‌شده</b>";
    return {
      action: "resolved",
      matches: [identities.sharedChat],
      html: formatRecordHtml(label, identities.sharedChat, true),
      removeKeyboard: true,
      inlineKeyboard: !isUserbotSurface ? buildIdActionKeyboard([identities.sharedChat], {
        includePicker: isPrivate,
        exposureTarget: deriveExposureTarget([identities.sharedChat]),
        surface: isPrivate ? "private" : "group",
      }) : null,
    };
  }

  // Case 1b: The bot itself («آیدی سیلوی/ربات», /id bot). Resolved ONLY
  // via Bot API getMe — never guessed, never the speaker's id.
  if (isBotSelfIdQuery(q)) {
    const botRec = token ? await resolveBotSelfIdentity(token).catch(() => null) : null;
    if (botRec) {
      return {
        action: "resolved",
        matches: [botRec],
        html: truncateTelegramHtmlSafe(formatRecordHtml("🤖 <b>شناسهٔ عددی خود سیلوی (ربات)</b>", botRec, detailed)),
        inlineKeyboard: !isUserbotSurface ? buildIdActionKeyboard([botRec], {
          detailed,
          includePicker: isPrivate,
          surface: isPrivate ? "private" : "group",
        }) : null,
      };
    }
    return {
      action: "not_found",
      matches: [],
      html: "🤖 <b>شناسهٔ عددی خود سیلوی (ربات)</b>\n<blockquote>⚠️ در این لحظه از Bot API (getMe) قابل‌بازیابی نیست؛ بنابراین عددی را حدس نمی‌زنم. چند لحظهٔ دیگر <code>/id bot</code> را دوباره بزنید.</blockquote>",
    };
  }

  // Case 2: Bare /id, /info, or self/context query
  const asksSelf = !q || /^(me|my|self|من|خودم|آیدی خودم|شناسه خودم)$/i.test(qNorm);
  const asksCurrentChat = /^(chat|group|channel|گروه|کانال|این گروه|چت)$/i.test(qNorm);

  if (!q || asksSelf || asksCurrentChat) {
    const sections = [];
    const copyTargets = [];
    let fileIdToCopy = null;

    const addSection = (label, rec, isDetailed = detailed) => {
      if (!rec) return;
      sections.push(formatRecordHtml(label, rec, isDetailed));
      if (rec.id && !rec.hiddenPrivacy) copyTargets.push(rec);
    };

    if (identities?.reply) {
      if (identities.reply.sender && !identities.reply.sender.isSystemProxy) {
        let rSender = identities.reply.sender;
        if (detailed && token && isGroup) {
          const enriched = await probeGroupMemberById(token, chatId, rSender.id, env);
          if (enriched) rSender = { ...rSender, ...enriched };
        }
        addSection("🎯 <b>فرد ریپلای‌شده</b>", rSender);
      }
      if (identities.reply.senderChat) addSection("📢 <b>هویت کانال/گروه ریپلای‌شده</b>", identities.reply.senderChat);
      if (identities.reply.contact) addSection("📇 <b>مخاطب کارت ریپلای‌شده</b>", identities.reply.contact);
      if (identities.reply.forward) addSection("🔄 <b>منبع فوروارد ریپلای‌شده</b>", identities.reply.forward);
      if (identities.reply.viaBot) addSection("🤖 <b>ارسال از طریق ربات</b>", identities.reply.viaBot);
      if (identities.reply.mentions?.length) {
        for (const rm of identities.reply.mentions) {
          if (rm.id) addSection("🏷 <b>منشن داخل پیام ریپلای‌شده</b>", rm);
        }
      }
      if ((detailed || identities.reply.mediaMeta?.kind === "sticker") && identities.reply.mediaMeta?.fileId) {
        sections.push(formatMediaBlockHtml(identities.reply.mediaMeta));
        if (!fileIdToCopy) fileIdToCopy = identities.reply.mediaMeta.fileId;
      }
    }

    if (identities?.forward) addSection("🔄 <b>منبع پیام فورواردشده</b>", identities.forward);

    if (identities?.contact) {
      if (identities.contact.id) {
        addSection("📇 <b>مخاطب ارسالی</b>", identities.contact);
      } else {
        sections.push(`📇 <b>کارت مخاطب:</b> ${escapeIdentityHtml(identities.contact.name)}\n<blockquote>🔒 <i>این کارت به آیدی عددی قابل‌مشاهده متصل نیست (حریم خصوصی شماره یا بدون تلگرام).</i></blockquote>`);
      }
    }

    if ((detailed || identities?.mediaMeta?.kind === "sticker") && identities?.mediaMeta?.fileId && !identities?.reply?.mediaMeta) {
      sections.push(formatMediaBlockHtml(identities.mediaMeta));
      if (!fileIdToCopy) fileIdToCopy = identities.mediaMeta.fileId;
    }

    if (!asksSelf && !asksCurrentChat && identities?.mentions?.length) {
      for (const m of identities.mentions) {
        if (m.id) addSection("🏷 <b>کاربر منشن‌شده</b>", m);
      }
    }

    if (!asksCurrentChat && identities?.sender && !identities.sender.isSystemProxy && (!identities?.reply || asksSelf)) {
      let sRec = identities.sender;
      if (detailed && token && isGroup) {
        const enriched = await probeGroupMemberById(token, chatId, sRec.id, env);
        if (enriched) sRec = { ...sRec, ...enriched };
      }
      addSection("🆔 <b>شناسهٔ شما</b>", sRec);
    }

    // Cycle 124: bare /id also shows the bot's OWN id (from getMe),
    // clearly labelled, so it can never be confused with the speaker.
    if (!asksCurrentChat && token && !isUserbotSurface) {
      const botRec = await resolveBotSelfIdentity(token).catch(() => null);
      if (botRec) addSection("🤖 <b>شناسهٔ عددی خود سیلوی (ربات)</b>", botRec);
    }

    const sameAnonAsChat = Boolean(
      identities?.sender?.isSystemProxy
      && identities?.senderChat?.id
      && identities?.chat?.id
      && identities.senderChat.id === identities.chat.id,
    );

    if (identities?.senderChat && !sameAnonAsChat) {
      const sLabel = identities.sender?.isSystemProxy ? "🎭 <b>ارسال ناشناس / هویت گروه یا کانال</b>" : "📢 <b>هویت ارسال (Sender Chat)</b>";
      addSection(sLabel, identities.senderChat);
    }

    if (identities?.viaBot) addSection("🤖 <b>ارسال از طریق ربات</b>", identities.viaBot);

    let embeddedThreadInChat = false;
    if ((!isPrivate || asksCurrentChat || sameAnonAsChat) && identities?.chat) {
      let chatRec = { ...identities.chat };
      if (identities.threadId) {
        chatRec.threadId = identities.threadId;
        embeddedThreadInChat = true;
      }
      if (detailed && token) {
        const enrichedChat = await enrichChatInfoViaBotApi(token, identities.chat.id);
        if (enrichedChat) chatRec = { ...chatRec, ...enrichedChat };
      }
      const cLabel = sameAnonAsChat
        ? "🎭 <b>ارسال ناشناس از طرف همین گروه / کانال</b>"
        : (chatRec.kind === "channel" ? "📢 <b>اطلاعات کانال</b>" : "💬 <b>اطلاعات گروه / چت</b>");
      addSection(cLabel, chatRec);
    }

    if (identities?.threadId && !embeddedThreadInChat) {
      sections.push(`🧵 <b>شناسهٔ تاپیک (Topic ID):</b> <code>${escapeIdentityHtml(identities.threadId)}</code>`);
    }

    // Bare /id with unresolved @mention in message text
    if ((!asksSelf && !asksCurrentChat) && identities?.mentions?.some((m) => !m.id && m.username)) {
      const firstUnresolved = identities.mentions.find((m) => !m.id && m.username);
      if (firstUnresolved) {
        const sub = await resolveSingleTarget({
          env,
          token,
          identities: { ...identities, reply: null, forward: null, contact: null, mentions: [] },
          query: `@${firstUnresolved.username}`,
          chatId,
          isPrivate,
          isGroup,
          callerIsOwner,
          isUserbotSurface,
          lookupViaUserbot,
          detailed,
        });
        if (sub?.matches?.length) {
          for (const u of sub.matches) {
            sections.unshift(formatRecordHtml("🔎 <b>آیدی عددی کاربر موردنظر</b>", u, detailed));
            copyTargets.unshift(u);
          }
        }
      }
    }

    if (!sections.length && identities?.chat) {
      addSection("💬 <b>شناسهٔ چت فعلی</b>", identities.chat);
    }

    const canToggleSelf = !identities?.reply && !identities?.forward && !identities?.contact && !identities?.mentions?.length;
    const detailTarget = canToggleSelf ? "self" : null;
    return {
      action: "resolved",
      matches: copyTargets,
      html: truncateTelegramHtmlSafe(sections.join("\n\n")),
      inlineKeyboard: !isUserbotSurface
        ? buildIdActionKeyboard(copyTargets, {
            detailed,
            detailTarget,
            includePicker: isPrivate && !identities?.reply && !identities?.forward,
            fileIdToCopy,
            exposureTarget: deriveExposureTarget(copyTargets),
            surface: isPrivate ? "private" : "group",
          })
        : null,
    };
  }

  // Case 3: Multi-target or single explicit target lookup
  const targets = splitMultiIdQueries(q);
  if (targets.length > 1) {
    const subResults = await Promise.all(targets.map((t) =>
      resolveSingleTarget({
        env,
        token,
        identities,
        query: t,
        chatId,
        isPrivate,
        isGroup,
        callerIsOwner,
        isUserbotSurface,
        lookupViaUserbot,
        detailed,
      }),
    ));
    const allMatches = [];
    const resolvedBlocks = [];
    const missedTargets = [];
    for (let i = 0; i < subResults.length; i++) {
      const r = subResults[i];
      if (r?.action === "resolved") {
        if (Array.isArray(r.matches)) allMatches.push(...r.matches);
        if (r.html) resolvedBlocks.push(r.html);
      } else {
        missedTargets.push(targets[i]);
      }
    }
    if (missedTargets.length) {
      const missedList = missedTargets.map((t) => `<code>${escapeIdentityHtml(t)}</code>`).join(" · ");
      const tipLine = isPrivate && !isUserbotSurface
        ? "دکمهٔ <b>«👤 انتخاب از تلگرام»</b> زیر را بزنید یا یک پیام از این اکانت‌ها به اینجا فوروارد کنید."
        : "روی یکی از پیام‌هایشان <b>ریپلای</b> بزنید و بنویسید <code>/id</code>.";
      resolvedBlocks.push(
        `⚠️ <b>موارد غیرقابل‌مشاهده (${missedTargets.length}):</b> ${missedList}\n` +
        `<blockquote>تلگرام آیدی عددی این موارد را به ربات نشان نمی‌دهد.\n└ 💡 ${tipLine}</blockquote>`,
      );
    }
    const anyResolved = allMatches.length > 0 || (resolvedBlocks.length > 0 && missedTargets.length < targets.length);
    return {
      action: anyResolved ? "resolved" : "not_found",
      matches: allMatches,
      html: truncateTelegramHtmlSafe(resolvedBlocks.join("\n\n")),
      inlineKeyboard: !isUserbotSurface
        ? buildIdActionKeyboard(allMatches, {
            includePicker: isPrivate && missedTargets.length > 0,
            exposureTarget: deriveExposureTarget(allMatches),
            surface: isPrivate ? "private" : "group",
          })
        : null,
    };
  }

  const single = await resolveSingleTarget({
    env,
    token,
    identities,
    query: targets[0] || q,
    chatId,
    isPrivate,
    isGroup,
    callerIsOwner,
    isUserbotSurface,
    lookupViaUserbot,
    detailed,
  });
  return {
    ...single,
    html: truncateTelegramHtmlSafe(single.html),
    inlineKeyboard: !isUserbotSurface
      ? (single.inlineKeyboard || buildIdActionKeyboard(single.matches || [], {
          detailed,
          detailTarget: single.detailTarget || null,
          includePicker: isPrivate && single.action !== "resolved",
          exposureTarget: deriveExposureTarget(single.matches || []),
          surface: isPrivate ? "private" : "group",
        }))
      : null,
  };
}

// ── AI System-Prompt Grounding Formatter ────────────────────────────
function formatInlineTag(rec) {
  if (!rec) return "";
  if (rec.hiddenPrivacy) return `${sanitizeDisplayLabel(rec.name, 48)} [حساب مخفی بدون آیدی قابل‌مشاهده]`;
  const bits = [sanitizeDisplayLabel(rec.name || `User ${rec.id}`, 48)];
  if (rec.username) bits.push(`(@${rec.username})`);
  if (rec.id) bits.push(`— شناسهٔ عددی: ${rec.id}`);
  return bits.join(" ");
}

export async function buildIdentityGroundingLines({
  env,
  chatId,
  identities,
  turnText = "",
  isPrivate = false,
  botSelf = null,
  token = null,
}) {
  const lines = [];
  // Cycle 124: the bot's own id (getMe) is a first-class grounded fact,
  // so a «آیدی سیلوی چنده؟» turn quotes a real number or none at all.
  let effBotSelf = botSelf;
  if (!effBotSelf && token) {
    effBotSelf = await resolveBotSelfIdentity(token).catch(() => null);
  }
  if (effBotSelf?.id) {
    lines.push(`[شناسهٔ عددی ربات (خود سیلوی، منبع: Bot API getMe): ${formatInlineTag(effBotSelf)} — اگر از آیدی عددی سیلوی/ربات پرسیدند فقط همین عدد را نقل کن؛ هرگز عدد دیگری نساز.]`);
  }
  if (identities?.chat) {
    const cLabel = identities.chat.kind === "private" ? "گفتگوی خصوصی" : identities.chat.kind === "channel" ? "کانال" : "گروه";
    const cTitle = identities.chat.name ? ` «${sanitizeDisplayLabel(identities.chat.name, 48)}»` : "";
    const cUname = identities.chat.username ? ` (@${identities.chat.username})` : "";
    lines.push(`[چت فعلی: ${cLabel}${cTitle}${cUname} — chat_id: ${identities.chat.id}${identities.threadId ? ` · topic_id: ${identities.threadId}` : ""}]`);
  }

  const visible = [];
  if (identities?.reply?.sender && !identities.reply.sender.isSystemProxy) {
    visible.push(`پیام ریپلای‌شده از: ${formatInlineTag(identities.reply.sender)}`);
  }
  if (identities?.reply?.senderChat) visible.push(`هویت کانال/گروه ریپلای‌شده: ${formatInlineTag(identities.reply.senderChat)}`);
  if (identities?.reply?.forward) visible.push(`منبع فوروارد پیام ریپلای‌شده: ${formatInlineTag(identities.reply.forward)}`);
  if (identities?.reply?.contact) visible.push(`مخاطب ریپلای‌شده: ${formatInlineTag(identities.reply.contact)}`);
  if (identities?.forward) visible.push(`منبع پیام فورواردشده: ${formatInlineTag(identities.forward)}`);
  if (identities?.contact) {
    if (identities.contact.id) visible.push(`کارت مخاطب: ${formatInlineTag(identities.contact)}`);
    else visible.push(`کارت مخاطب: ${sanitizeDisplayLabel(identities.contact.name, 48)} [بدون شناسهٔ تلگرام قابل‌مشاهده]`);
  }
  if (identities?.sharedUsers?.length) {
    for (const u of identities.sharedUsers) visible.push(`کاربر انتخاب‌شده: ${formatInlineTag(u)}`);
  }
  if (identities?.sharedChat) visible.push(`چت انتخاب‌شده: ${formatInlineTag(identities.sharedChat)}`);
  if (identities?.mentions?.length) {
    for (const m of identities.mentions) {
      if (m.id) visible.push(`منشن در پیام: ${formatInlineTag(m)}`);
    }
  }

  const cid = validTelegramId(chatId || identities?.chat?.id);
  if (cid) {
    const dirEntries = await loadChatDirectory(env, cid).catch(() => []);
    if (dirEntries.length) {
      const seen = new Set([identities?.sender?.id, identities?.reply?.sender?.id, identities?.forward?.id].filter(Boolean));
      const matchedExtras = [];
      if (turnText) {
        for (const uMatch of String(turnText).matchAll(/(?<![A-Za-z0-9_])@([A-Za-z][A-Za-z0-9_]{2,63})\b/g)) {
          for (const hit of searchChatDirectory(dirEntries, `@${uMatch[1]}`, 2)) {
            if (!seen.has(hit.id)) {
              seen.add(hit.id);
              matchedExtras.push(hit);
            }
          }
        }
        const words = normalizeLookupText(turnText).split(" ").filter((w) => w.length >= 2);
        for (const w of words.slice(0, 10)) {
          for (const hit of searchChatDirectory(dirEntries, w, 3)) {
            if (!seen.has(hit.id) && hit.matchScore >= 68) {
              seen.add(hit.id);
              matchedExtras.push(hit);
            }
          }
        }
      }
      for (const m of matchedExtras.slice(0, 6)) {
        visible.push(`تطابق با اعضای این چت: ${formatInlineTag(m)}`);
      }
      const recentCap = isPrivate ? 4 : 8;
      const recentList = dirEntries
        .filter((e) => e && e.id && !seen.has(e.id))
        .slice(0, recentCap)
        .map((e) => `${sanitizeDisplayLabel(e.name, 32)}${e.username ? ` (@${e.username})` : ""} [${e.id}]`);
      if (recentList.length) {
        visible.push(`اعضای دیده‌شدهٔ اخیر همین چت: ${recentList.join(" · ")}`);
      }
    }
  }

  if (visible.length) {
    lines.push(`[افراد و شناسه‌های واقعیِ قابل‌مشاهده در همین پیام و همین چت:\n- ${visible.join("\n- ")}]`);
  }
  return lines;
}

export function __resetIdentityStoresForTests() {
  localDirectories.clear();
  dirDirtyMeta.clear();
  adminCacheByChat.clear();
  chatInfoCache.clear();
  botSelfCacheByToken.clear();
}

// Cycle 108: drop every in-isolate participant directory (used by the
// user-data reset so a warm isolate cannot keep answering /id from
// names it just erased from the Cloudflare store).
export function resetLocalDirectory() {
  localDirectories.clear();
  dirDirtyMeta.clear();
  adminCacheByChat.clear();
  chatInfoCache.clear();
  botSelfCacheByToken.clear();
}
