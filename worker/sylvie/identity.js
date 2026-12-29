// Telegram numeric ID extraction, chat-scoped participant directory,
// and multi-tier live identity resolution for Sylvie.
//
// Patterns for Bot API 7.0+ MessageOrigin (`forward_origin`), legacy
// forward fallback, reply metadata extraction, HTML escaping, and
// UTF-8 safe fallback were informed by EvilNeko/TGID_bot (MIT).
// See THIRD_PARTY_NOTICES.md for attribution.

import { isStrictPrivacyMode } from "./security.js";

export const MAX_DIRECTORY_ENTRIES = 150;
export const MAX_LOCAL_DIRECTORY_CHATS = 300;
const DIR_KEY_PREFIX = "sylvie:dir:v1:";
const DIR_FLUSH_DEBOUNCE_MS = 45 * 1000;
const ADMIN_PROBE_TTL_MS = 2 * 60 * 1000;
const MAX_LOCAL_ADMIN_CHATS = 200;

// Ephemeral per-isolate caches (strictly bounded, scoped by chatId).
const localDirectories = new Map(); // chatId -> Map<idStr, entry>
const dirDirtyMeta = new Map(); // chatId -> { dirty: boolean, lastSaveMs: number, loaded: boolean }
const adminCacheByChat = new Map(); // chatId -> { ts: number, admins: entry[] }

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
  return {
    id,
    name: title || (username ? `@${username}` : `${type} ${id}`),
    username: username || null,
    isBot: false,
    kind: type === "private" ? "user" : type,
    source,
  };
}

// ── Bot API 7.0+ MessageOrigin + legacy forward extractor ───────────
export function extractForwardRecord(msg) {
  if (!msg || typeof msg !== "object") return null;
  const origin = msg.forward_origin;
  if (origin && typeof origin === "object") {
    if (origin.type === "user" && origin.sender_user) {
      return userRecordFromTgUser(origin.sender_user, "forward_user");
    }
    if (origin.type === "channel" && origin.chat) {
      const rec = chatRecordFromTgChat({ ...origin.chat, type: origin.chat.type || "channel" }, "forward_channel");
      if (rec && origin.message_id) rec.originMessageId = Number(origin.message_id) || null;
      return rec;
    }
    if (origin.type === "chat" && origin.sender_chat) {
      return chatRecordFromTgChat({ ...origin.sender_chat, type: origin.sender_chat.type || "group" }, "forward_chat");
    }
    if (origin.type === "hidden_user") {
      return {
        id: null,
        name: sanitizeDisplayLabel(origin.sender_user_name || "حساب مخفی", 72),
        username: null,
        isBot: false,
        kind: "hidden_user",
        hiddenPrivacy: true,
        source: "forward_hidden",
      };
    }
  }
  if (msg.forward_from) {
    return userRecordFromTgUser(msg.forward_from, "forward_user");
  }
  if (msg.forward_from_chat) {
    return chatRecordFromTgChat(msg.forward_from_chat, "forward_chat");
  }
  if (msg.forward_sender_name) {
    return {
      id: null,
      name: sanitizeDisplayLabel(msg.forward_sender_name, 72),
      username: null,
      isBot: false,
      kind: "hidden_user",
      hiddenPrivacy: true,
      source: "forward_hidden",
    };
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
    // Fallback regex scan for @usernames even when synthetic payloads omit entities.
    for (const m of body.matchAll(/(?<![A-Za-z0-9_])@([A-Za-z][A-Za-z0-9_]{2,63})\b/g)) {
      const uname = normalizeUsername(m[1]);
      if (uname) {
        addRec({ id: null, name: `@${uname}`, username: uname, isBot: false, kind: "mention", source: "mention" });
      }
    }
    // Fallback regex scan for tg://user?id=123 in plain text.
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
  const forward = extractForwardRecord(msg);
  const mentions = extractEntitiesMentions(msg);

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
    reply = {
      messageId: rm.message_id || null,
      sender: rSender,
      senderChat: rSenderChat,
      forward: rForward || rExternalOrigin || rExternalChat,
      contact: rContact,
      viaBot: rViaBot,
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

  // Collect every concrete user/peer observed in this message suitable for directory indexing.
  const directoryCandidates = [];
  const pushDir = (rec) => {
    if (!rec || !rec.id) return;
    // Never pollute user directory with group/channel IDs except sender_chat? Wait: directory is for users + bots + senderChats.
    if (rec.kind === "user" || rec.kind === "sender_chat" || rec.source === "forward_user" || rec.source === "users_shared") {
      directoryCandidates.push(rec);
    }
  };
  pushDir(sender);
  if (reply) {
    pushDir(reply.sender);
    pushDir(reply.contact);
    if (reply.forward && reply.forward.kind === "user") pushDir(reply.forward);
  }
  if (forward && forward.kind === "user") pushDir(forward);
  for (const m of mentions) if (m.id) pushDir(m);
  for (const u of sharedUsers) pushDir(u);
  if (contact && contact.id) pushDir(contact);
  for (const j of joinedMembers) pushDir(j);
  if (leftMember) pushDir(leftMember);

  return {
    sender,
    senderChat,
    chat,
    threadId,
    reply,
    forward,
    mentions,
    sharedUsers,
    sharedChat,
    contact,
    viaBot,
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
  if (sender && sender.id) directoryCandidates.push(sender);
  if (reply?.sender?.id) directoryCandidates.push(reply.sender);
  if (reply?.forward?.id && reply.forward.kind === "user") directoryCandidates.push(reply.forward);
  if (forward?.id && forward.kind === "user") directoryCandidates.push(forward);
  for (const m of mentions) if (m.id) directoryCandidates.push(m);

  return {
    sender,
    senderChat: null,
    chat,
    threadId: null,
    reply,
    forward,
    mentions,
    sharedUsers: [],
    sharedChat: null,
    contact: null,
    viaBot: null,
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
    // Refresh chat recency in LRU map
    localDirectories.delete(key);
    localDirectories.set(key, m);
  }
  return m;
}

function mergeCandidatesIntoMap(dirMap, candidates, now = Date.now()) {
  let changedNewOrUpdated = false;
  for (const c of candidates) {
    if (!c || !c.id) continue;
    const id = String(c.id);
    const prev = dirMap.get(id);
    const cleanName = sanitizeDisplayLabel(c.name || prev?.name || `User ${id}`, 72) || `User ${id}`;
    const cleanUname = normalizeUsername(c.username) || prev?.username || null;
    const next = {
      id,
      name: cleanName,
      username: cleanUname,
      isBot: Boolean(c.isBot ?? prev?.isBot),
      roleHint: c.roleHint || prev?.roleHint || null,
      lastSeenMs: now,
    };
    if (!prev || prev.name !== next.name || prev.username !== next.username || prev.roleHint !== next.roleHint) {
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

export function observeChatIdentitiesMem(chatId, identities, env = null) {
  if (isStrictPrivacyMode(env)) return false;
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
  if (isStrictPrivacyMode(env)) return [];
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
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          // Load stored entries first, then preserve fresher RAM entries on top
          const memSnapshot = [...map.values()];
          map.clear();
          for (const item of parsed.slice(-MAX_DIRECTORY_ENTRIES)) {
            const id = validTelegramId(item?.id);
            if (!id) continue;
            map.set(id, {
              id,
              name: sanitizeDisplayLabel(item.name || `User ${id}`, 72) || `User ${id}`,
              username: normalizeUsername(item.username) || null,
              isBot: Boolean(item.isBot),
              roleHint: item.roleHint ? sanitizeDisplayLabel(item.roleHint, 24) : null,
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
  if (isStrictPrivacyMode(env)) return false;
  const cid = validTelegramId(chatId);
  if (!cid) return false;
  if (identities) observeChatIdentitiesMem(cid, identities, env);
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
    ...(e.roleHint ? { roleHint: e.roleHint } : {}),
    lastSeenMs: e.lastSeenMs || now,
  }));
  try {
    await kv.put(DIR_KEY_PREFIX + cid, JSON.stringify(compact));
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

// ── Bot API live probes (getChatAdministrators, getChat) ─────────────
export async function probeChatAdmins(token, chatId, env = null) {
  if (isStrictPrivacyMode(env)) return [];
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

export async function resolveUsernameViaBotApi(token, usernameOrId) {
  if (!token || !usernameOrId) return null;
  const raw = String(usernameOrId).trim();
  const uname = normalizeUsername(raw);
  const directId = validTelegramId(raw);
  const target = uname ? `@${uname}` : directId;
  if (!target) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getChat`, {
      method: "POST",
      signal: AbortSignal.timeout(4500),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: target }),
    });
    const data = await res.json().catch(() => ({}));
    if (!data || !data.ok || !data.result) return null;
    return chatRecordFromTgChat(data.result, "bot_get_chat");
  } catch {
    return null;
  }
}

// ── Native Telegram Picker Keyboard (PV-only Bot API feature) ───────
export function buildNativePickerReplyKeyboard() {
  return {
    keyboard: [
      [
        {
          text: "👤 انتخاب کاربر و گرفتن آیدی",
          request_users: {
            request_id: 101,
            max_quantity: 1,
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
      [{ text: "❌ بستن کیبورد انتخاب" }],
    ],
    resize_keyboard: true,
    one_time_keyboard: true,
  };
}

export function buildPickerInlineTrigger() {
  return {
    inline_keyboard: [
      [{ text: "👤 انتخاب کاربر / گروه / کانال از تلگرام", callback_data: "id_open_picker" }],
    ],
  };
}

// ── /id Query Parser ────────────────────────────────────────────────
export function parseIdCommandQuery(rawText) {
  const txt = String(rawText || "").trim();
  const m = txt.match(/^\/(?:id|myid|info)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!m) return { isCommand: false, cmd: null, query: "" };
  const cmd = txt.slice(1).split(/[\s@]/)[0].toLowerCase();
  const query = String(m[1] || "").trim();
  return { isCommand: true, cmd, query };
}

// ── Multi-tier ID Resolution & Report Builder ───────────────────────
function formatRecordHtml(label, rec) {
  if (!rec) return "";
  if (rec.hiddenPrivacy) {
    return `${label}: <b>${escapeIdentityHtml(rec.name)}</b>\n└ <i>🔒 این کاربر حریم خصوصی فوروارد را روشن کرده و تلگرام اجازهٔ دیدن آیدی عددیش را نمی‌دهد.</i>`;
  }
  const parts = [`${label}: <code>${escapeIdentityHtml(rec.id)}</code>`];
  const meta = [];
  if (rec.name && rec.name !== `User ${rec.id}` && !rec.name.startsWith("@")) {
    meta.push(escapeIdentityHtml(rec.name));
  }
  if (rec.username) meta.push(`@${escapeIdentityHtml(rec.username)}`);
  if (rec.isBot) meta.push("ربات");
  if (rec.roleHint === "creator") meta.push("سازندهٔ گروه");
  else if (rec.roleHint === "admin") meta.push("ادمین گروه");
  if (meta.length) parts.push(`└ ${meta.join(" · ")}`);
  return parts.join("\n");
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
}) {
  if (isStrictPrivacyMode(env)) {
    return { action: "strict_privacy", matches: [], html: "🔒 Identity lookup is disabled in strict privacy mode." };
  }
  const q = String(query || "").trim();
  const qNorm = normalizeLookupText(q);
  const qUname = normalizeUsername(q);
  const qDirectId = validTelegramId(q);

  // Explicit picker close or picker menu trigger
  if (/^(close|hide|بستن)$/i.test(qNorm)) {
    return { action: "close_picker", html: "✅ کیبورد انتخاب بسته شد.", removeKeyboard: true };
  }
  if (/^(pick|picker|انتخاب)$/i.test(qNorm)) {
    if (!isPrivate || isUserbotSurface) {
      return {
        action: "hint",
        html: "ℹ️ دکمهٔ انتخاب مستقیم کاربر فقط در گفتگوی خصوصیِ ربات در دسترس است. در گروه روی پیام فرد موردنظر ریپلای بزنید و <code>/id</code> بفرستید یا <code>/id @username</code> بدهید.",
      };
    }
    return {
      action: "open_picker",
      html: "👇 یکی از دکمه‌های زیر را بزنید تا لیست مخاطبین، گروه‌ها یا کانال‌های خودتان باز شود و با انتخاب آن آیدی عددیش را بفرستم:",
      replyKeyboard: buildNativePickerReplyKeyboard(),
    };
  }

  // Case 1: Native picker responses (users_shared / chat_shared)
  if (identities?.sharedUsers?.length) {
    const blocks = identities.sharedUsers.map((u) => formatRecordHtml("👤 <b>آیدی عددی کاربر انتخاب‌شده</b>", u));
    return {
      action: "resolved",
      matches: identities.sharedUsers,
      html: blocks.join("\n\n"),
      removeKeyboard: true,
    };
  }
  if (identities?.sharedChat) {
    const label = identities.sharedChat.kind === "channel" ? "📢 <b>آیدی عددی کانال</b>" : "💬 <b>آیدی عددی گروه/چت</b>";
    return {
      action: "resolved",
      matches: [identities.sharedChat],
      html: formatRecordHtml(label, identities.sharedChat),
      removeKeyboard: true,
    };
  }

  // Case 2: Bare /id or self/context query without external target name
  const asksSelf = !q || /^(me|my|self|من|خودم|آیدی خودم|شناسه خودم)$/i.test(qNorm);
  const asksCurrentChat = /^(chat|group|channel|گروه|کانال|این گروه|چت)$/i.test(qNorm);

  if (!q || asksSelf || asksCurrentChat) {
    const sections = [];
    if (identities?.reply) {
      if (identities.reply.sender) sections.push(formatRecordHtml("🎯 <b>آیدی عددی فرد ریپلای‌شده</b>", identities.reply.sender));
      if (identities.reply.senderChat) sections.push(formatRecordHtml("📢 <b>آیدی کانال/هویت ریپلای‌شده</b>", identities.reply.senderChat));
      if (identities.reply.contact) sections.push(formatRecordHtml("📇 <b>آیدی مخاطب کارت</b>", identities.reply.contact));
      if (identities.reply.forward) sections.push(formatRecordHtml("🔄 <b>منبع فوروارد پیام ریپلای‌شده</b>", identities.reply.forward));
      if (identities.reply.viaBot) sections.push(formatRecordHtml("🤖 <b>از طریق ربات</b>", identities.reply.viaBot));
    }
    if (identities?.forward) {
      sections.push(formatRecordHtml("🔄 <b>منبع پیام فورواردشده</b>", identities.forward));
    }
    if (identities?.contact) {
      if (identities.contact.id) {
        sections.push(formatRecordHtml("📇 <b>آیدی عددی مخاطب</b>", identities.contact));
      } else {
        sections.push(`📇 <b>کارت مخاطب:</b> ${escapeIdentityHtml(identities.contact.name)}\n└ <i>این شماره/کارت به شناسهٔ تلگرامِ قابل‌مشاهده متصل نیست (ممکن است اکانت تلگرام نداشته باشد یا حریم خصوصی شماره بسته باشد).</i>`);
      }
    }
    // Text mentions in the same message (unless only self asked)
    if (!asksSelf && !asksCurrentChat && identities?.mentions?.length) {
      for (const m of identities.mentions) {
        if (m.id) sections.push(formatRecordHtml("🏷 <b>کاربر منشن‌شده</b>", m));
      }
    }
    if (!asksCurrentChat && identities?.sender && (!identities?.reply || asksSelf)) {
      sections.push(formatRecordHtml("🆔 <b>آیدی عددی شما</b>", identities.sender));
    }
    if (identities?.senderChat) {
      sections.push(formatRecordHtml("📢 <b>هویت ارسال (Sender Chat)</b>", identities.senderChat));
    }
    if ((!isPrivate || asksCurrentChat) && identities?.chat) {
      const cLabel = identities.chat.kind === "channel" ? "📢 <b>آیدی عددی کانال</b>" : "💬 <b>آیدی عددی گروه/چت</b>";
      sections.push(formatRecordHtml(cLabel, identities.chat));
    }
    if (identities?.threadId) {
      sections.push(`🧵 <b>شناسهٔ تاپیک (Topic ID):</b> <code>${escapeIdentityHtml(identities.threadId)}</code>`);
    }
    // If bare /id had unresolved @mention, try resolving it too!
    if (!sections.length || (!asksSelf && !asksCurrentChat && identities?.mentions?.some((m) => !m.id && m.username))) {
      const firstUnresolved = identities?.mentions?.find((m) => !m.id && m.username);
      if (firstUnresolved) {
        const sub = await resolveTargetIdentity({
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
        });
        if (sub?.matches?.length) {
          sections.unshift(...sub.matches.map((u) => formatRecordHtml("🔎 <b>آیدی عددی کاربر موردنظر</b>", u)));
        }
      }
    }
    if (!sections.length && identities?.chat) {
      sections.push(formatRecordHtml("💬 <b>شناسهٔ چت فعلی</b>", identities.chat));
    }
    return {
      action: "resolved",
      html: sections.join("\n\n"),
      inlineKeyboard: isPrivate && !isUserbotSurface && !identities?.reply && !identities?.forward ? buildPickerInlineTrigger() : null,
    };
  }

  // Case 3: Explicit target lookup (q)
  // 3a) Direct numeric ID provided
  if (qDirectId) {
    if (token) {
      const apiChat = await resolveUsernameViaBotApi(token, qDirectId);
      if (apiChat) {
        return { action: "resolved", matches: [apiChat], html: formatRecordHtml("🆔 <b>اطلاعات شناسهٔ عددی</b>", apiChat) };
      }
    }
    const dirEntries = await loadChatDirectory(env, chatId);
    const hit = dirEntries.find((e) => e.id === qDirectId);
    if (hit) {
      return { action: "resolved", matches: [hit], html: formatRecordHtml("🆔 <b>اطلاعات شناسهٔ عددی در این چت</b>", hit) };
    }
    return {
      action: "resolved",
      matches: [{ id: qDirectId, name: `شناسه ${qDirectId}`, username: null }],
      html: `🆔 <b>شناسهٔ عددی:</b> <code>${escapeIdentityHtml(qDirectId)}</code>\n└ <i>این عدد از نظر قالب معتبر است، اما جزئیات پروفایلش در این چت دیده نشده است.</i>`,
    };
  }

  // 3b) Text mention / tg_link directly inside the same message matching query
  if (identities?.mentions?.length) {
    const directMention = identities.mentions.filter((m) => m.id);
    if (directMention.length) {
      const matched = searchChatDirectory(directMention, q, 5);
      const list = matched.length ? matched : directMention;
      return {
        action: "resolved",
        matches: list,
        html: list.map((u) => formatRecordHtml("🏷 <b>آیدی عددی کاربر منشن‌شده</b>", u)).join("\n\n"),
      };
    }
  }

  // 3c) Chat-scoped directory (isolated strictly to THIS chatId)
  const dirEntries = await loadChatDirectory(env, chatId);
  let dirMatches = searchChatDirectory(dirEntries, q, 6);
  // If user gave exact @username, require username match in directory before accepting a fuzzy name match
  if (qUname) {
    dirMatches = dirMatches.filter((e) => e.username && e.username.toLowerCase() === qUname.toLowerCase());
  }
  if (dirMatches.length) {
    const blocks = dirMatches.map((u, idx) =>
      formatRecordHtml(dirMatches.length > 1 ? `🔎 <b>نتیجهٔ ${idx + 1} در این چت</b>` : "🔎 <b>آیدی عددی یافت‌شده در این چت</b>", u),
    );
    return { action: "resolved", matches: dirMatches, html: blocks.join("\n\n") };
  }

  // 3d) In groups: probe Bot API getChatAdministrators and search again
  if (isGroup && token) {
    const admins = await probeChatAdmins(token, chatId, env);
    if (admins.length) {
      let adminHits = searchChatDirectory(admins, q, 6);
      if (qUname) adminHits = adminHits.filter((e) => e.username && e.username.toLowerCase() === qUname.toLowerCase());
      if (adminHits.length) {
        return {
          action: "resolved",
          matches: adminHits,
          html: adminHits.map((u) => formatRecordHtml("🛡 <b>آیدی عددی ادمین گروه</b>", u)).join("\n\n"),
        };
      }
    }
  }

  // 3e) @username via Bot API getChat (works for public channels/groups/some chats)
  if (qUname && token) {
    const apiMatch = await resolveUsernameViaBotApi(token, `@${qUname}`);
    if (apiMatch) {
      return {
        action: "resolved",
        matches: [apiMatch],
        html: formatRecordHtml("🌐 <b>آیدی عددی یافت‌شده از تلگرام</b>", apiMatch),
      };
    }
  }

  // 3f) Live MTProto Userbot lookup (if connected & permitted for scope)
  // Security rule: in groups never inspect owner's private dialogs; only
  // resolve within THIS group (participants) or public @username. In PV,
  // only owner may invoke MTProto lookup.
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
            kind: sanitizeDisplayLabel(m.kind || "user", 24) || "user",
          };
        })
        .filter(Boolean);
      if (normalized.length) {
        // Cache user results inside this group directory (only for this chatId)
        if (isGroup) {
          const map = ensureLocalMap(String(chatId));
          mergeCandidatesIntoMap(map, normalized.filter((x) => x.kind === "user"));
          if (env?.SYLVIE_KV) await persistChatIdentities(env, chatId, null, true).catch(() => false);
        }
        return {
          action: "resolved",
          matches: normalized,
          html: normalized.map((u, idx) =>
            formatRecordHtml(normalized.length > 1 ? `🔎 <b>نتیجهٔ ${idx + 1}</b>` : "🔎 <b>آیدی عددی یافت‌شده</b>", u),
          ).join("\n\n"),
        };
      }
    }
  }

  // 3g) Honest, accurate fallback — NEVER fabricate an ID!
  if (isPrivate && !isUserbotSurface) {
    return {
      action: "not_found",
      matches: [],
      html: `⚠️ الان نمی‌توانم آیدی عددی «<b>${escapeIdentityHtml(q)}</b>» را مستقیماً ببینم (تلگرام به ربات‌ها اجازهٔ جستجوی عمومی کاربران با نام یا بسیاری از یوزرنیم‌ها را نمی‌دهد).\n\n` +
        `💡 <b>سریع‌ترین راه (تضمینی حتی با حریم خصوصی بسته):</b>\n` +
        `• دکمهٔ <b>«👤 انتخاب کاربر و گرفتن آیدی»</b> زیر را بزنید و مخاطب یا گروه موردنظر را انتخاب کنید، <b>یا</b>\n` +
        `• یک پیام از آن شخص را به اینجا فوروارد کنید یا کارت مخاطبش را بفرستید.`,
      inlineKeyboard: buildPickerInlineTrigger(),
    };
  }
  return {
    action: "not_found",
    matches: [],
    html: `⚠️ آیدی عددی «<b>${escapeIdentityHtml(q)}</b>» الان در این ${isGroup ? "گروه" : "چت"} برایم قابل‌مشاهده نیست.\n` +
      `💡 برای گرفتن آیدی عددیش، روی یکی از پیام‌هایش <b>ریپلای</b> بزنید و بنویسید <code>/id</code> یا یک پیام از او را به گفتگوی خصوصی فوروارد کنید.`,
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
}) {
  const lines = [];
  if (identities?.chat) {
    const cLabel = identities.chat.kind === "private" ? "گفتگوی خصوصی" : identities.chat.kind === "channel" ? "کانال" : "گروه";
    const cTitle = identities.chat.name ? ` «${sanitizeDisplayLabel(identities.chat.name, 48)}»` : "";
    const cUname = identities.chat.username ? ` (@${identities.chat.username})` : "";
    lines.push(`[چت فعلی: ${cLabel}${cTitle}${cUname} — chat_id: ${identities.chat.id}${identities.threadId ? ` · topic_id: ${identities.threadId}` : ""}]`);
  }

  const visible = [];
  if (identities?.reply?.sender) visible.push(`پیام ریپلای‌شده از: ${formatInlineTag(identities.reply.sender)}`);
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

  // Check scoped chat directory for any mentioned @username or name tokens in turnText
  const cid = validTelegramId(chatId || identities?.chat?.id);
  if (cid) {
    const dirEntries = await loadChatDirectory(env, cid).catch(() => []);
    if (dirEntries.length) {
      const seen = new Set([identities?.sender?.id, identities?.reply?.sender?.id, identities?.forward?.id].filter(Boolean));
      const matchedExtras = [];
      if (turnText) {
        // Match any @username tokens or query words against this chat's directory
        for (const uMatch of String(turnText).matchAll(/(?<![A-Za-z0-9_])@([A-Za-z][A-Za-z0-9_]{2,63})\b/g)) {
          for (const hit of searchChatDirectory(dirEntries, `@${uMatch[1]}`, 2)) {
            if (!seen.has(hit.id)) {
              seen.add(hit.id);
              matchedExtras.push(hit);
            }
          }
        }
        // Check significant words (>=2 chars) from turnText against directory names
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
      // Also attach compact recent participants in groups (or PV if helpful) so Sylvie naturally sees who is around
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

// Test-only reset helper for isolate state hygiene
export function __resetIdentityStoresForTests() {
  localDirectories.clear();
  dirDirtyMeta.clear();
  adminCacheByChat.clear();
}
