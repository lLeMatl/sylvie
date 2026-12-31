/**
 * Voice & Speech Helpers for Sylvie Worker
 * Handles Piper/Whisper catalog metadata, voice-reply vs literal-TTS
 * intent disambiguation, MP3/OGG/WAV magic validation, ID3v2-safe
 * MP3 chunk concatenation, speech text cleanup, and /voice command parsing.
 */

export const PIPER_VOICE_CATALOG = {
  mana: {
    key: "mana",
    piperVoice: "fa_IR-mana-medium",
    language: "fa",
    gender: "female",
    label: "Mana (زن · فارسی طبیعی پیش‌فرض)",
    cloudVoice: "nova",
  },
  magnoliasis: {
    key: "magnoliasis",
    piperVoice: "fa_IR-magnoliasis-medium",
    language: "fa",
    gender: "female",
    label: "Magnoliasis (زن · فارسی رسمی Piper)",
    cloudVoice: "nova",
  },
  gyro: {
    key: "gyro",
    piperVoice: "fa_IR-gyro-medium",
    language: "fa",
    gender: "male",
    label: "Gyro (مرد · فارسی)",
    cloudVoice: "onyx",
  },
  "gyro-female": {
    key: "gyro-female",
    piperVoice: "gyro-female",
    language: "fa",
    gender: "female",
    label: "Gyro-Female (تنظیم فرکانس زن روی مدل Gyro)",
    cloudVoice: "nova",
  },
  amir: {
    key: "amir",
    piperVoice: "fa_IR-amir-medium",
    language: "fa",
    gender: "male",
    label: "Amir (مرد · فارسی)",
    cloudVoice: "onyx",
  },
  en: {
    key: "en",
    piperVoice: "en_US-hfc_female-medium",
    language: "en",
    gender: "female",
    label: "HFC Female (English)",
    cloudVoice: "nova",
  },
  lessac: {
    key: "lessac",
    piperVoice: "en_US-lessac-medium",
    language: "en",
    gender: "female",
    label: "Lessac (English Female)",
    cloudVoice: "nova",
  },
  "en-male": {
    key: "en-male",
    piperVoice: "en_US-ryan-medium",
    language: "en",
    gender: "male",
    label: "Ryan (English Male)",
    cloudVoice: "onyx",
  },
};

export const WHISPER_MODEL_CATALOG = {
  "persian-v3-turbo-q5_0": { id: "persian-v3-turbo-q5_0", label: "Persian Large v3 Turbo Q5_0 (دقت بسیار بالا · ۵۷۴MB)" },
  "persian-v3-turbo-q8_0": { id: "persian-v3-turbo-q8_0", label: "Persian Large v3 Turbo Q8_0 (حداکثر دقت · ۸۷۴MB)" },
  "persian-base-q8_0": { id: "persian-base-q8_0", label: "Persian Base Q8_0 (سریع و کم‌حافظه · ۸۲MB)" },
  "small-q5_1": { id: "small-q5_1", label: "Whisper Small Q5_1 (چندزبانه · ۱۹۰MB)" },
  "base-q5_1": { id: "base-q5_1", label: "Whisper Base Q5_1 (چندزبانه سبک · ۶۰MB)" },
};

export const DEFAULT_VOICE_PREF = Object.freeze({
  replyMode: "auto", // "auto" (voice-in -> voice-out), "on" (always voice), "off" (text only)
  voice: "mana",     // canonical key in PIPER_VOICE_CATALOG
  speed: 1.0,        // 0.70 .. 1.50
  model: "auto",     // whisper model id or "auto"
});

export function normalizeVoicePref(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const replyMode = ["auto", "on", "off"].includes(src.replyMode) ? src.replyMode : "auto";
  const voiceKey = normalizeVoiceAlias(src.voice) || "mana";
  const numSpeed = Number(src.speed);
  const speed = Number.isFinite(numSpeed) ? Math.min(1.5, Math.max(0.7, Math.round(numSpeed * 100) / 100)) : 1.0;
  const model = src.model && WHISPER_MODEL_CATALOG[src.model] ? src.model : "auto";
  return { replyMode, voice: voiceKey, speed, model };
}

export function normalizeVoiceAlias(raw) {
  const s = String(raw || "").trim().toLowerCase()
    .replace(/[\u200c\u200d]/g, "")
    .replace(/\u064a/g, "\u06cc")
    .replace(/\u0643/g, "\u06a9");
  if (!s) return null;
  if (["mana", "مانا", "female", "fa-female", "زن", "زنانه", "دخترانه", "خانم", "nova", "fa_ir-mana-medium"].includes(s)) return "mana";
  if (["magnoliasis", "ماگنولیا", "fa_ir-magnoliasis-medium"].includes(s)) return "magnoliasis";
  if (["gyro-female", "gyro_female", "جیروزن", "gyro female"].includes(s)) return "gyro-female";
  if (["gyro", "جیرو", "male", "fa-male", "مرد", "مردانه", "پسرانه", "آقا", "onyx", "fa_ir-gyro-medium"].includes(s)) return "gyro";
  if (["amir", "امیر", "fa_ir-amir-medium"].includes(s)) return "amir";
  if (["en", "english", "en-female", "hfc_female", "انگلیسی", "en_us-hfc_female-medium"].includes(s)) return "en";
  if (["lessac", "en_us-lessac-medium"].includes(s)) return "lessac";
  if (["en-male", "ryan", "en_us-ryan-medium"].includes(s)) return "en-male";
  return null;
}

export function resolveVoiceChoice(rawText, pref = null) {
  const normPref = normalizeVoicePref(pref);
  let clean = String(rawText || "").trim();
  let explicitKey = null;

  if (/gyro[-_\s]*female|جیرو\s*زن/i.test(clean)) explicitKey = "gyro-female";
  else if (/\bmagnoliasis\b|ماگنولیا/i.test(clean)) explicitKey = "magnoliasis";
  else if (/\bamir\b|صدای\s*امیر/i.test(clean)) explicitKey = "amir";
  else if (/\bgyro\b|صدای\s*جیرو/i.test(clean)) explicitKey = "gyro";
  else if (/\bmana\b|صدای\s*مانا/i.test(clean)) explicitKey = "mana";
  else if (/\b(?:en[-_]?male|ryan)\b/i.test(clean)) explicitKey = "en-male";
  else if (/\blessac\b/i.test(clean)) explicitKey = "lessac";
  else if (/صدای\s*(?:مرد|پسرانه|آقا)|مردانه/.test(clean)) explicitKey = (normPref.voice === "amir" || normPref.voice === "en-male") ? normPref.voice : "gyro";
  else if (/صدای\s*(?:زن|دخترانه|خانم)|دخترانه|زنانه/.test(clean)) explicitKey = (normPref.voice === "magnoliasis" || normPref.voice === "gyro-female") ? normPref.voice : "mana";

  clean = clean
    .replace(/^با\s*صدای\s*(?:زن|مرد|دخترانه|مردانه|خانم|پسرانه|آقا|مانا|جیرو|امیر|ماگنولیا)\s*(?:بگو|بخون|بخوان)?\s*[:؛]?\s*/i, "")
    .replace(/صدای\s*(?:زن|مرد|دخترانه|مردانه|خانم|پسرانه|آقا|مانا|جیرو|امیر|ماگنولیا)\s*[:؛]?\s*/gi, "")
    .replace(/(^|[:؛]\s*)(?:دخترانه|مردانه|زنانه|خانم|پسرانه|gyro-female)\s*[:؛]?\s*/gi, "$1")
    .replace(/^(?:لطفاً|لطفا)?\s*(?:بگو|بگید|بخوانید|بگوید|بخون|بخوان)\s+/i, "")
    .trim();
  if (!clean) clean = String(rawText || "").trim();

  let chosenKey = explicitKey || normPref.voice || "mana";
  if (!explicitKey && !/[\u0600-\u06FF]/.test(clean) && /[A-Za-z]{2,}/.test(clean)) {
    const baseEntry = PIPER_VOICE_CATALOG[chosenKey];
    if (!baseEntry || baseEntry.language === "fa") {
      chosenKey = baseEntry?.gender === "male" ? "en-male" : "en";
    }
  }
  const entry = PIPER_VOICE_CATALOG[chosenKey] || PIPER_VOICE_CATALOG.mana;
  return {
    voiceKey: entry.key,
    piperVoice: entry.piperVoice,
    cloudVoice: entry.cloudVoice,
    isMale: entry.gender === "male",
    label: entry.label,
    speed: normPref.speed,
    cleanedText: clean,
  };
}

import { prepareFaSpeechText } from "./persian.js";

export function cleanTextForSpeech(text, maxChars = 2400) {
  let s = String(text || "");
  if (!s.trim()) return "";
  // Strip fenced code blocks and inline code backticks cleanly
  s = s.replace(/```[a-zA-Z0-9_-]*\n?[\s\S]*?```/g, " . ");
  s = s.replace(/<\/?(?:b|strong|i|em|u|s|strike|code|pre|a|blockquote|span|br)\b[^>]*>/gi, " ");
  s = s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  s = s.replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1");
  s = s.replace(/https?:\/\/\S+/g, " ");
  s = s.replace(/`([^`\n]{1,80})`/g, "$1");
  s = s.replace(/`[^`\n]+`/g, " ");
  s = s.replace(/^\s{0,3}(?:#{1,6}|>|[-•▪▫️])\s*/gm, "");
  s = s.replace(/[*_~]+/g, "");
  s = s.replace(/[━─═]{3,}/g, ". ");
  s = s.replace(/\s*\n+\s*/g, ". ");
  s = s.replace(/\s{2,}/g, " ").trim();
  // Cycle 77: Persian speech shaping — unify ی/ک and ZWNJ spacing,
  // spell digits out as words (دوازده، پنجاه درصد) so Piper/Google
  // voices pronounce natural numbers instead of reading digit strings.
  s = prepareFaSpeechText(s);
  if (s.length > maxChars) {
    const cut = Math.max(s.lastIndexOf(".", maxChars), s.lastIndexOf(" ", maxChars));
    s = s.slice(0, cut > 200 ? cut : maxChars).trim();
  }
  return s;
}

export function isOggAudioBytes(bytes) {
  const b = bytes || [];
  if (b.length < 4) return false;
  return b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53; // "OggS"
}

export function isWavAudioBytes(bytes) {
  const b = bytes || [];
  if (b.length < 12) return false;
  return (
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && // RIFF
    b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45   // WAVE
  );
}

export function isAudioPayloadBytes(bytes) {
  const b = bytes || [];
  if (b.length < 4) return null;
  if (isOggAudioBytes(b)) return "ogg";
  if (isWavAudioBytes(b)) return "wav";
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return "mp3";
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return "mp3";
  return null;
}

function id3v2TagSize(bytes) {
  if (!bytes || bytes.length < 10) return 0;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return 0;
  const size =
    ((bytes[6] & 0x7f) << 21) |
    ((bytes[7] & 0x7f) << 14) |
    ((bytes[8] & 0x7f) << 7) |
    (bytes[9] & 0x7f);
  const total = 10 + size;
  return total < bytes.length ? total : 0;
}

export function concatMp3Chunks(chunks) {
  const parts = [];
  let total = 0;
  for (let i = 0; i < (chunks || []).length; i++) {
    const chunk = chunks[i];
    if (!chunk || !chunk.length) continue;
    const slice = i === 0 ? chunk : chunk.subarray(id3v2TagSize(chunk));
    if (!slice.length) continue;
    parts.push(slice);
    total += slice.length;
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    merged.set(p, off);
    off += p.length;
  }
  return merged;
}

// Distinguish AI voice-answer requests ("با ویس جواب بده: چرا آسمان آبیه؟")
// from literal text-to-speech commands ("ویس بده: سلام دنیا").
export function detectVoiceReplyIntent(raw) {
  const text = String(raw || "").trim();
  if (!text || text.startsWith("/")) return null;
  const norm = text
    .replace(/[\u064a\u0649]/g, "\u06cc")
    .replace(/\u0643/g, "\u06a9")
    .replace(/\u0629/g, "\u0647")
    .replace(/[\u064b-\u0652\u0640\u200c\u200d]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const lower = norm.toLowerCase();

  // Explicit literal conversion markers belong to /tts unless paired with an answer verb
  const hasAnswerVerb =
    /(?:جواب(?:م|ش|مو)?|پاسخ(?:م|ش)?|توضیح|تحلیل|تعریف|خلاصه|راهنمایی|مقایسه)\s*(?:بده|بدید|بدین|کن|کنید|بفرست)|به\s*جای\s*متن/i.test(norm) ||
    /\b(?:answer|reply|respond|explain|summarize|describe|tell me)\b/i.test(lower);
  const hasVoiceCue =
    /(?:^|\s)(?:با\s*ویس|به\s*صورت\s*ویس|بصورت\s*ویس|به\s*شکل\s*ویس|در\s*قالب\s*ویس|ویسی|صوتی|با\s*صدا)(?=$|\s|[:؛،\-!?؟.])/i.test(norm) ||
    /\b(?:with\s+(?:a\s+)?voice|in\s+voice|as\s+(?:a\s+)?voice(?:\s*note)?|voice\s+reply|voice\s+answer|speak\s+your\s+answer)\b/i.test(lower);

  if (!hasAnswerVerb || !hasVoiceCue) return null;

  // Strip the leading/trailing voice-reply meta instruction so the LLM answers the real question
  let cleanPrompt = text
    .replace(/^(?:لطفاً|لطفا|میشه|می‌شه)?\s*(?:این\s*(?:سوال|پرسش|متن|موضوع)\s*(?:رو|را)\s*)?(?:با\s*(?:صدای\s*(?:زن|مرد)\s*)?ویس|به\s*صورت\s*ویس|بصورت\s*ویس|ویسی|صوتی)\s*(?:جواب(?:م|ش|مو)?\s*بده|پاسخ\s*بده|توضیح\s*بده|بفرست|بگو)?\s*[:؛،\-]?\s*/i, "")
    .replace(/^(?:جواب(?:م|ش|مو)?|پاسخ(?:م|ش)?|توضیح)\s*(?:رو|را)?\s*(?:با\s*ویس|به\s*صورت\s*ویس|بصورت\s*ویس|ویسی|صوتی)\s*(?:بده|بدید|بگو|بفرست)?\s*[:؛،\-]?\s*/i, "")
    .replace(/^(?:please\s+)?(?:answer|reply|respond|explain)(?:\s+to\s+this)?\s+(?:with|in|as)\s+(?:a\s+)?voice(?:\s*note)?\s*[:,\-]?\s*/i, "")
    .replace(/\s*[:،\-]?\s*(?:با\s*ویس|به\s*صورت\s*ویس|بصورت\s*ویس|ویسی|صوتی)\s*(?:جواب\s*بده|پاسخ\s*بده|توضیح\s*بده|بگو|بفرست)\s*[.!؟?]*$/i, "")
    .trim();
  if (cleanPrompt.length < 2) cleanPrompt = text;
  const voiceChoice = resolveVoiceChoice(text);
  return {
    wantsVoice: true,
    cleanPrompt,
    voiceHint: voiceChoice.voiceKey !== "mana" || /صدای\s*(?:زن|مرد)|مردانه|زنانه|gyro|mana|amir|magnoliasis/i.test(text) ? voiceChoice.voiceKey : null,
  };
}

export function extractLeakedTtsCommandEnhanced(text) {
  const raw = String(text || "");
  if (!raw.trim()) return null;
  const lines = raw.split(/\r?\n/);
  let hitIdx = -1;
  let spoken = "";
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*\/tts\s+(.+?)\s*$/);
    if (m && m[1].trim()) {
      hitIdx = i;
      spoken = m[1].trim().replace(/\s+/g, " ").slice(0, 1200);
      break;
    }
  }
  if (hitIdx < 0 || !spoken) return null;
  const kept = [...lines.slice(0, hitIdx), ...lines.slice(hitIdx + 1)];
  // Drop trailing --- separator immediately before the leaked /tts line
  if (hitIdx > 0 && /^\s*---\s*$/.test(kept[hitIdx - 1] || "")) {
    kept.splice(hitIdx - 1, 1);
  }
  const cleaned = kept.join("\n").trim();
  return { spoken, cleaned };
}

export function parseVoiceCommand(rawArgs, currentPref = null) {
  const pref = normalizeVoicePref(currentPref);
  const arg = String(rawArgs || "").trim();
  if (!arg || /^(?:status|وضعیت|info|راهنما|help)$/i.test(arg)) {
    return { action: "menu", pref };
  }
  if (/^(?:on|always|همیشه|روشن|فعال)$/i.test(arg)) {
    return { action: "set", pref: { ...pref, replyMode: "on" }, message: "🔊 پاسخ صوتی برای همهٔ پیام‌ها <b>روشن</b> شد (برای بازگشت به حالت خودکار: <code>/voice auto</code>)." };
  }
  if (/^(?:off|mute|خاموش|غیرفعال|فقط\s*متن)$/i.test(arg)) {
    return { action: "set", pref: { ...pref, replyMode: "off" }, message: "🔇 پاسخ صوتی خودکار <b>خاموش</b> شد (دستور <code>/tts</code> همچنان کار می‌کند)." };
  }
  if (/^(?:auto|خودکار)$/i.test(arg)) {
    return { action: "set", pref: { ...pref, replyMode: "auto" }, message: "🎙 حالت ویس روی <b>خودکار</b> تنظیم شد (وقتی ویس بفرستید با ویس پاسخ می‌گیرید)." };
  }
  const spdM = arg.match(/^(?:speed|سرعت)\s+([0-9]+(?:[.,][0-9]+)?)$/i);
  if (spdM) {
    const rawSpd = parseFloat(spdM[1].replace(",", "."));
    // Cycle 123 (UX review): validate against the same 0.70..1.50 range the
    // error message and normalizeVoicePref use. Before, 1.8 was accepted and
    // silently clamped to 1.5 while the message said "between 0.7 and 1.5".
    if (!Number.isFinite(rawSpd) || rawSpd < 0.7 || rawSpd > 1.5) {
      return { action: "error", message: "⚠️ سرعت باید بین <code>0.7</code> تا <code>1.5</code> باشد (مثال: <code>/voice speed 1.1</code>)." };
    }
    const clamped = Math.min(1.5, Math.max(0.7, Math.round(rawSpd * 100) / 100));
    return { action: "set", pref: { ...pref, speed: clamped }, message: `⚡ سرعت خواندن صدا روی <code>${clamped}x</code> تنظیم شد.` };
  }
  const dlM = arg.match(/^download(?:\s+(.*))?$/i);
  if (dlM) {
    return { action: "download", target: String(dlM[1] || "all").trim() };
  }
  const alias = normalizeVoiceAlias(arg);
  if (alias && PIPER_VOICE_CATALOG[alias]) {
    const meta = PIPER_VOICE_CATALOG[alias];
    return {
      action: "set",
      pref: { ...pref, voice: alias },
      message: `🗣 صدای پیش‌فرض روی <b>${meta.label}</b> تنظیم شد.`,
    };
  }
  return { action: "error", message: "⚠️ گزینهٔ ویس نامعتبر است. دستور <code>/voice</code> را بدون آرگومان بفرستید تا پنل و لیست صداها نمایش داده شود." };
}
