/**
 * Responsive Telegram keyboard layout & width measurement engine.
 *
 * Prevents horizontal bubble overflow and label/emoji truncation across mobile
 * private chats, narrower group bubbles (avatar gutter), inline results, and
 * reply keyboards.
 *
 * Design patterns adapted from MIT open-source projects:
 *  - sindresorhus/string-width (Intl.Segmenter grapheme & emoji ZWJ clustering)
 *  - adambisek/string-pixel-width (proportional per-glyph visual width model)
 *  - EdJoPaTo/grammy-inline-menu (column/row grid packing & pagination)
 *  - hlibsuslov/telegram-bot-ui (Bot API 10.x button rules & mobile row caps)
 */

const UTF8_ENCODER = new TextEncoder();

const GRAPHEME_SEGMENTER =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

const EMOJI_CLUSTER_RE =
  /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{1,2}|[0-9#*]\uFE0F?\u20E3)/u;
const ZERO_WIDTH_ONLY_RE =
  /^[\p{Control}\p{Nonspacing_Mark}\p{Enclosing_Mark}\u200B\u200D\u200E\u200F\u202A-\u202E\u2066-\u2069\uFE0E\uFE0F]+$/u;
const NARROW_RTL_CHARS = new Set([
  "ا", "آ", "أ", "إ", "ٱ", "د", "ذ", "ر", "ز", "ژ", "و", "ؤ", "ئ", "ل", "ء", "۱", "I",
]);
const WIDE_RTL_CHARS = new Set(["س", "ش", "ص", "ض", "ط", "ظ", "م", "غ", "ع"]);
const NARROW_ASCII_RE = /^[ilI1.,:;!|/()\[\]{}'"`\-]$/;
const WIDE_ASCII_RE = /^[WMmw@%#&]$/;
const CJK_FULLWIDTH_RE = /[\u3000-\u9FFF\uAC00-\uD7AF\uFF01-\uFF60]/u;
const RTL_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/u;
const BIDI_ISOLATE_STRIP_RE = /[\u2066-\u2069]/g;
// Isolate LTR tokens vulnerable to RTL visual scrambling (-100123 -> 100123-, @user, /cmd)
const BIDI_SENSITIVE_LTR_RE = /(^|[\s:«(])((?:-\d+|@[A-Za-z0-9_]{2,}|\/[A-Za-z][A-Za-z0-9_]*))(?=($|[\s:»).,!?]))/g;
const VALID_BUTTON_STYLES = new Set(["primary", "success", "danger"]);

export function stripBidiIsolates(text) {
  return String(text ?? "").replace(BIDI_ISOLATE_STRIP_RE, "");
}

export function isolateBidiForButton(text) {
  const clean = stripBidiIsolates(text);
  if (!clean || !RTL_SCRIPT_RE.test(clean)) return clean;
  return clean.replace(BIDI_SENSITIVE_LTR_RE, (_, lead, tok) => `${lead}\u2068${tok}\u2069`);
}

export const SURFACE_LIMITS = Object.freeze({
  private: Object.freeze({
    totalRowUnits: 28.5,
    gapUnits: 1.6,
    maxCols: Object.freeze({ 1: 27.5, 2: 13.1, 3: 8.5, 4: 5.8 }),
  }),
  group: Object.freeze({
    // Group bubbles share screen width with the sender avatar (~46dp),
    // so equal-width button rows overflow/clip noticeably earlier.
    totalRowUnits: 25.0,
    gapUnits: 1.6,
    maxCols: Object.freeze({ 1: 24.5, 2: 11.4, 3: 7.4, 4: 5.0 }),
  }),
  inline: Object.freeze({
    totalRowUnits: 26.5,
    gapUnits: 1.6,
    maxCols: Object.freeze({ 1: 26.0, 2: 12.2, 3: 8.0, 4: 5.4 }),
  }),
  reply: Object.freeze({
    totalRowUnits: 30.5,
    gapUnits: 1.5,
    maxCols: Object.freeze({ 1: 29.5, 2: 14.0, 3: 9.0, 4: 6.2 }),
  }),
});

export function splitGraphemes(text) {
  const s = String(text ?? "");
  if (!s) return [];
  if (GRAPHEME_SEGMENTER) {
    return Array.from(GRAPHEME_SEGMENTER.segment(s), (seg) => seg.segment);
  }
  return Array.from(s);
}

/**
 * Measure approximate proportional visual width of a Telegram button label
 * in "average character units" (~1 unit ≈ 1 average Latin/Persian glyph).
 * Emoji clusters take ~2.25 units regardless of UTF-16 length.
 */
export function measureVisualWidth(text) {
  const clusters = splitGraphemes(text);
  let width = 0;
  for (const cluster of clusters) {
    if (!cluster) continue;
    if (cluster === "\u200C") {
      width += 0.15;
      continue;
    }
    if (ZERO_WIDTH_ONLY_RE.test(cluster)) {
      continue;
    }
    if (cluster === " " || cluster === "\u00A0" || cluster === "\t") {
      width += 0.55;
      continue;
    }
    // VS15 text-presentation emoji (e.g. ◀︎ ▶︎) is slightly narrower than color emoji
    if (cluster.includes("\uFE0E") && !cluster.includes("\uFE0F")) {
      width += 1.25;
      continue;
    }
    if (EMOJI_CLUSTER_RE.test(cluster) || cluster.includes("\u200D") || cluster.includes("\uFE0F")) {
      width += 2.25;
      continue;
    }
    if (/^[◀▶⏮⏭←→⬆⬇✓✔✕✖•·]+$/u.test(cluster)) {
      width += 1.15;
      continue;
    }
    const base = cluster[0];
    if (CJK_FULLWIDTH_RE.test(base)) {
      width += 1.85;
    } else if (NARROW_RTL_CHARS.has(base)) {
      width += 0.68;
    } else if (WIDE_RTL_CHARS.has(base)) {
      width += 1.12;
    } else if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/u.test(base)) {
      width += 0.94;
    } else if (/^[0-9\u06F0-\u06F9]$/.test(base)) {
      width += 0.65;
    } else if (NARROW_ASCII_RE.test(base)) {
      width += 0.48;
    } else if (WIDE_ASCII_RE.test(base)) {
      width += 1.22;
    } else if (/^[\x21-\x7E]$/.test(base)) {
      width += 0.82;
    } else {
      width += 1.05;
    }
  }
  return Math.round(width * 100) / 100;
}

/**
 * Safely shorten a button label to fit within `maxUnits` without splitting
 * surrogate pairs, ZWJ emoji sequences, or leaving ugly trailing spaces.
 */
export function fitButtonLabel(text, maxUnits = 26) {
  const str = stripBidiIsolates(text).replace(/\s+/g, " ").trim();
  if (!str) return "";
  if (measureVisualWidth(str) <= maxUnits) return isolateBidiForButton(str);
  const budget = Math.max(3, maxUnits - 0.9); // reserve room for ellipsis "…"
  const clusters = splitGraphemes(str);
  let acc = "";
  let w = 0;
  for (const cl of clusters) {
    const cw = measureVisualWidth(cl);
    if (w + cw > budget) break;
    acc += cl;
    w += cw;
  }
  // Cycle 123 (UI review): do not cut a word in half ("پا…" for "پاسخ‌ها").
  // Back up to the last space when that keeps at least half of the budget,
  // so one long first word still gets a hard cut instead of a tiny label.
  if (acc.length < str.length && !/\s/.test(str.charAt(acc.length)) && /\s/.test(acc)) {
    const cut = acc.lastIndexOf(" ");
    if (measureVisualWidth(acc.slice(0, cut)) >= budget / 2) acc = acc.slice(0, cut);
  }
  acc = acc.replace(/[\s\-_.:،,/|(\[]+$/u, "").trim();
  if (!acc) {
    // Edge case: first cluster itself exceeds tiny budget
    return isolateBidiForButton(clusters.slice(0, 2).join(""));
  }
  return isolateBidiForButton(`${acc}…`);
}

/**
 * Fit `<prefix><label>` strictly into a specific multi-column cap (e.g. 2-col
 * skill grid) so uniform grids render cleanly without falling back to long
 * single-button columns on mobile screens.
 */
export function fitLabelToColumn(prefix, label, {
  surface = "private",
  maxCols = 2,
  margin = 0.25,
} = {}) {
  const limits = resolveSurfaceLimits(surface);
  const cap = Math.max(4, getColumnCap(limits, maxCols) - margin);
  return fitButtonLabel(`${String(prefix ?? "")}${String(label ?? "")}`, cap);
}

export function resolveSurfaceLimits(surface = "private") {
  return SURFACE_LIMITS[surface] || SURFACE_LIMITS.private;
}

export function surfaceFromChatId(chatId) {
  const n = Number(chatId);
  if (Number.isFinite(n) && n < 0) return "group";
  return "private";
}

function getColumnCap(limits, cols) {
  if (limits.maxCols[cols]) return limits.maxCols[cols];
  if (cols <= 1) return limits.maxCols[1];
  const computed = (limits.totalRowUnits - (cols - 1) * limits.gapUnits) / cols;
  return Math.max(3.5, Math.round(computed * 100) / 100);
}

function normalizeButtonClone(btn) {
  if (typeof btn === "string") return { text: isolateBidiForButton(btn.replace(/\s+/g, " ").trim()) };
  if (!btn || typeof btn !== "object") return null;
  const copy = { ...btn };
  if (typeof copy.text === "string") {
    copy.text = isolateBidiForButton(copy.text.replace(/\s+/g, " ").trim());
  }
  return copy;
}

function withFittedText(btn, maxUnits) {
  const raw = typeof btn === "string" ? btn : String(btn?.text ?? "");
  const fitted = fitButtonLabel(raw, maxUnits);
  if (typeof btn === "string") return fitted;
  if (fitted === raw) return btn;
  return { ...btn, text: fitted };
}

/**
 * Ensure a single keyboard row fits within mobile bubble limits without
 * horizontal overflow or label clipping.
 *
 * Telegram gives every button in an N-button row equal width (rowWidth / N).
 * If any button exceeds the column budget for N columns, this splits the row
 * cleanly while preserving semantic button order.
 */
export function fitRowResponsive(row, {
  surface = "private",
  preserveColumns = false,
} = {}) {
  if (!Array.isArray(row) || !row.length) return [];
  const limits = resolveSurfaceLimits(surface);
  const cleaned = row.map(normalizeButtonClone).filter((b) => b && b.text);
  if (!cleaned.length) return [];

  const singleCap = getColumnCap(limits, 1);

  if (cleaned.length === 1) {
    return [[withFittedText(cleaned[0], singleCap)]];
  }

  // Check if all buttons fit at the current column count
  const currentCap = getColumnCap(limits, cleaned.length);
  const widths = cleaned.map((b) => measureVisualWidth(b.text));
  const maxWidth = Math.max(...widths);
  if (maxWidth <= currentCap) {
    return [cleaned];
  }

  if (preserveColumns) {
    return [cleaned.map((b) => withFittedText(b, currentCap))];
  }

  // Re-pack into responsive sub-rows (prefer 2 per row when both fit colCap(2), else 1)
  const out = [];
  let idx = 0;
  while (idx < cleaned.length) {
    const remaining = cleaned.length - idx;
    // Try 3-col if >=3 remain and all 3 fit colCap(3)
    if (remaining >= 3) {
      const cap3 = getColumnCap(limits, 3);
      if (widths[idx] <= cap3 && widths[idx + 1] <= cap3 && widths[idx + 2] <= cap3) {
        out.push([cleaned[idx], cleaned[idx + 1], cleaned[idx + 2]]);
        idx += 3;
        continue;
      }
    }
    // Try 2-col if >=2 remain and both fit colCap(2)
    if (remaining >= 2) {
      const cap2 = getColumnCap(limits, 2);
      if (widths[idx] <= cap2 && widths[idx + 1] <= cap2) {
        out.push([cleaned[idx], cleaned[idx + 1]]);
        idx += 2;
        continue;
      }
    }
    // Fall back to a dedicated full-width single button row
    out.push([withFittedText(cleaned[idx], singleCap)]);
    idx += 1;
  }
  return out;
}

/**
 * Pack a flat list of buttons into responsive rows up to `maxCols` per row.
 * Short buttons pair cleanly; wide buttons automatically get their own full row
 * so neither labels nor adjacent buttons get clipped on narrow phones.
 */
export function packResponsiveRows(buttons = [], {
  surface = "private",
  maxCols = 2,
  trimToSingleCap = true,
} = {}) {
  const limits = resolveSurfaceLimits(surface);
  const singleCap = getColumnCap(limits, 1);
  const cap2 = getColumnCap(limits, 2);
  const cap3 = getColumnCap(limits, 3);

  const items = (buttons || [])
    .map(normalizeButtonClone)
    .filter((b) => b && b.text)
    .map((b) => (trimToSingleCap ? withFittedText(b, singleCap) : b));

  const rows = [];
  let i = 0;
  while (i < items.length) {
    const left = items.length - i;
    if (maxCols >= 3 && left >= 3) {
      if (
        measureVisualWidth(items[i].text) <= cap3 &&
        measureVisualWidth(items[i + 1].text) <= cap3 &&
        measureVisualWidth(items[i + 2].text) <= cap3
      ) {
        rows.push([items[i], items[i + 1], items[i + 2]]);
        i += 3;
        continue;
      }
    }
    if (maxCols >= 2 && left >= 2) {
      if (
        measureVisualWidth(items[i].text) <= cap2 &&
        measureVisualWidth(items[i + 1].text) <= cap2
      ) {
        rows.push([items[i], items[i + 1]]);
        i += 2;
        continue;
      }
    }
    rows.push([items[i]]);
    i += 1;
  }
  return rows;
}

/**
 * Build mobile-safe pagination rows without cramming 4 medium labels onto one
 * narrow phone row.
 * Primary row: [ ◀ قبلی ] [ بعدی ▶ ]
 * Optional jump row (when pages > 2): [ ⏮ صفحه ۱ ] [ صفحه آخر ⏭ ]
 */
export function buildResponsivePager(page, totalPages, makeCallback, {
  includeFirstLast = true,
  firstLabel = "⏮ اول",
  lastLabel = "⏭ آخر",
  prevLabel = "◀ قبلی",
  nextLabel = "بعدی ▶",
} = {}) {
  const pages = Math.max(1, totalPages | 0);
  if (pages <= 1) return [];
  const p = Math.min(Math.max(0, page | 0), pages - 1);
  const rows = [];

  const prevNext = [];
  if (p > 0) prevNext.push({ text: prevLabel, callback_data: makeCallback(p - 1) });
  if (p < pages - 1) prevNext.push({ text: nextLabel, callback_data: makeCallback(p + 1) });
  if (prevNext.length) rows.push(prevNext);

  if (includeFirstLast && pages > 2) {
    const jumps = [];
    if (p > 1) jumps.push({ text: firstLabel, callback_data: makeCallback(0) });
    if (p < pages - 2) jumps.push({ text: lastLabel, callback_data: makeCallback(pages - 1) });
    if (jumps.length) rows.push(jumps);
  }
  return rows;
}

/**
 * Enforce Telegram Bot API structural constraints on an inline button
 * (<= 64 bytes callback_data, <= 256 chars copy_text.text).
 */
export function sanitizeInlineButton(btn) {
  if (!btn || typeof btn !== "object") return null;
  const b = { ...btn };
  if (typeof b.callback_data === "string" && UTF8_ENCODER.encode(b.callback_data).length > 64) {
    return null;
  }
  if (b.copy_text && typeof b.copy_text.text === "string" && b.copy_text.text.length > 256) {
    b.copy_text = { ...b.copy_text, text: b.copy_text.text.slice(0, 256) };
  }
  if (b.style !== undefined) {
    if (typeof b.style === "string" && VALID_BUTTON_STYLES.has(b.style)) {
      // valid Bot API 9.4+ semantic style: primary | success | danger
    } else {
      delete b.style;
    }
  }
  return b;
}

/**
 * Apply responsive row splitting + label fitting to any Telegram reply_markup
 * (`inline_keyboard` or `keyboard`) without altering `remove_keyboard` or
 * `force_reply` objects. Idempotent.
 */
export function applyResponsiveKeyboardLayout(markup, opts = {}) {
  if (!markup || typeof markup !== "object") return markup;

  if (Array.isArray(markup.inline_keyboard)) {
    const surface = opts.surface || "private";
    const rows = [];
    for (const row of markup.inline_keyboard) {
      if (!Array.isArray(row) || !row.length) continue;
      const cleanRow = row.map(sanitizeInlineButton).filter(Boolean);
      if (!cleanRow.length) continue;
      for (const outRow of fitRowResponsive(cleanRow, { surface })) {
        rows.push(outRow);
      }
    }
    if (!rows.length) return null;
    // Telegram caps inline keyboards at 100 buttons total
    let totalButtons = 0;
    const boundedRows = [];
    for (const r of rows) {
      if (totalButtons + r.length > 100) break;
      boundedRows.push(r);
      totalButtons += r.length;
    }
    return { ...markup, inline_keyboard: boundedRows };
  }

  if (Array.isArray(markup.keyboard)) {
    const rows = [];
    for (const row of markup.keyboard) {
      if (!Array.isArray(row) || !row.length) continue;
      for (const outRow of fitRowResponsive(row, { surface: "reply" })) {
        rows.push(outRow);
      }
    }
    if (!rows.length) return markup;
    return {
      resize_keyboard: true,
      ...markup,
      keyboard: rows,
    };
  }

  return markup;
}

/**
 * Lightweight JS audit inspired by `validate_keyboard.py` for automated tests
 * and regression guards. Checks API limits and mobile responsiveness widths.
 */
export function auditKeyboardResponsive(markup, { surface = "private" } = {}) {
  const errors = [];
  const warnings = [];
  if (!markup || typeof markup !== "object") {
    errors.push("markup must be an object");
    return { errors, warnings, ok: false };
  }

  const isInline = Array.isArray(markup.inline_keyboard);
  const isReply = Array.isArray(markup.keyboard);
  if (!isInline && !isReply) {
    return { errors, warnings, ok: true };
  }

  const rows = isInline ? markup.inline_keyboard : markup.keyboard;
  const limits = resolveSurfaceLimits(isReply ? "reply" : surface);
  const seenLabels = new Map();
  let primaryCount = 0;
  const ACTION_KEYS = [
    "url", "callback_data", "web_app", "login_url",
    "switch_inline_query", "switch_inline_query_current_chat",
    "switch_inline_query_chosen_chat", "copy_text", "callback_game",
    "pay", "disabled",
  ];

  rows.forEach((row, rIdx) => {
    if (!Array.isArray(row) || !row.length) {
      errors.push(`row ${rIdx + 1}: empty row`);
      return;
    }
    const cap = getColumnCap(limits, row.length);
    row.forEach((btn, cIdx) => {
      const label = typeof btn === "string" ? btn : String(btn?.text ?? "");
      if (!label.trim()) {
        errors.push(`row ${rIdx + 1}, col ${cIdx + 1}: empty button label`);
        return;
      }
      if (typeof btn === "object" && btn.style !== undefined) {
        if (!VALID_BUTTON_STYLES.has(btn.style)) {
          errors.push(`row ${rIdx + 1}, col ${cIdx + 1} ('${label}'): invalid button style '${btn.style}'`);
        } else if (btn.style === "primary") {
          primaryCount += 1;
        }
      }
      if (isInline && typeof btn === "object") {
        const present = ACTION_KEYS.filter((k) => btn[k] !== undefined && btn[k] !== null && btn[k] !== false);
        if (present.length !== 1) {
          errors.push(`row ${rIdx + 1}, col ${cIdx + 1} ('${label}'): expected 1 action field, got ${present.length}`);
        }
        if (typeof btn.callback_data === "string") {
          const bytes = UTF8_ENCODER.encode(btn.callback_data).length;
          if (bytes < 1 || bytes > 64) {
            errors.push(`row ${rIdx + 1}, col ${cIdx + 1}: callback_data ${bytes} bytes out of range 1..64`);
          }
        }
        if (btn.copy_text && (typeof btn.copy_text.text !== "string" || btn.copy_text.text.length < 1 || btn.copy_text.text.length > 256)) {
          errors.push(`row ${rIdx + 1}, col ${cIdx + 1}: copy_text.text out of range 1..256`);
        }
      }
      const w = measureVisualWidth(label);
      if (w > cap) {
        errors.push(`row ${rIdx + 1}, col ${cIdx + 1} ('${label}'): visual width ${w} exceeds ${surface} ${row.length}-col cap ${cap}`);
      }
      const norm = label.trim();
      seenLabels.set(norm, (seenLabels.get(norm) || 0) + 1);
    });
  });

  if (primaryCount > 1) {
    warnings.push(`keyboard has ${primaryCount} 'primary' buttons (max 1 recommended)`);
  }
  for (const [lbl, count] of seenLabels) {
    if (count > 1) warnings.push(`duplicate button label: '${lbl}' (${count}x)`);
  }

  return { errors, warnings, ok: errors.length === 0 };
}
