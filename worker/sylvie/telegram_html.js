// Balanced Telegram HTML formatter & entity/tag-safe 4096 splitter.
//
// Adapts MIT-licensed conversion and tag-balanced chunking patterns from
// ameforge/md2telehtml (vendor/md2telehtml) and extends them to preserve
// pre-built Telegram HTML tags used across Sylvie's own command handlers
// (<b>, <i>, <u>, <s>, <code>, <pre>, <a>, <blockquote>, <blockquote expandable>,
// <tg-spoiler>).

const MARK = "\uE000";
const MARKS_RE = /\uE000/g;
const KEPT_RE = /\uE000(\d+)\uE000/g;

export const TELEGRAM_MAX_HTML_CHARS = 4096;

const VOID_TAGS = new Set(["br"]);
const ALLOWED_TAGS = new Set([
  "b", "strong", "i", "em", "u", "ins", "s", "strike", "del",
  "code", "pre", "a", "blockquote", "tg-spoiler", "span", "sub", "sup",
]);

export function escapeHtml(str) {
  if (typeof str !== "string") return "";
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Strip Telegram formatting tags when falling back to plain text.
export function stripTelegramHtml(text) {
  return String(text ?? "").replace(
    /<\/?(b|strong|i|em|u|ins|s|strike|del|code|pre|a|blockquote|span|sub|sup|tg-spoiler)\b[^>]*>/gi,
    "",
  );
}

// Allow only safe external/Telegram link schemes inside <a href="...">.
export function sanitizeHrefUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return null;
  if (/^(https?:\/\/|tg:\/\/)/i.test(s) && !/[\s<>"'`]/.test(s)) {
    return s;
  }
  return null;
}

// Check that formatting tags inside a fragment are properly nested and closed.
export function isBalancedTelegramHtml(html) {
  const open = [];
  const tagRe = /<(\/?)([a-z][a-z0-9-]*)(?:\s[^<>]*)?>/gi;
  let m;
  while ((m = tagRe.exec(String(html || ""))) !== null) {
    const close = m[1] === "/";
    const name = m[2].toLowerCase();
    if (!ALLOWED_TAGS.has(name) || VOID_TAGS.has(name)) continue;
    if (!close) {
      open.push(name);
    } else {
      if (!open.length || open.pop() !== name) return false;
    }
  }
  return open.length === 0;
}

// Telegram has no table rendering: pipe tables arrive as raw "| --- |" noise
// (especially garbled in RTL). Convert each markdown table into titled lines.
export function convertMarkdownTables(text) {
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
  const lines = String(text || "").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (isPipeRow(lines[i]) && i + 1 < lines.length && isSeparator(lines[i + 1])) {
      i += 2;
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

function sanitizePreExistingHtmlTag(rawTag) {
  const m = /^<(\/?)([a-z][a-z0-9-]*)([\s\S]*?)>$/i.exec(rawTag);
  if (!m) return escapeHtml(rawTag);
  const close = m[1] === "/";
  const name = m[2].toLowerCase();
  const attrs = m[3] || "";
  if (!ALLOWED_TAGS.has(name)) return escapeHtml(rawTag);
  if (close) return `</${name}>`;
  if (name === "a") {
    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const rawHref = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? "") : "";
    const decodedHref = rawHref.replace(/&amp;/g, "&");
    const safe = sanitizeHrefUrl(decodedHref);
    if (!safe) return "<a>";
    return `<a href="${escapeHtml(safe).replace(/"/g, "&quot;")}">`;
  }
  if (name === "blockquote") {
    return /\bexpandable\b/i.test(attrs) ? "<blockquote expandable>" : "<blockquote>";
  }
  if (name === "code") {
    const cls = attrs.match(/\bclass\s*=\s*["'](language-[A-Za-z0-9_+#.-]+)["']/i);
    return cls ? `<code class="${cls[1]}">` : "<code>";
  }
  if (name === "span") {
    const cls = attrs.match(/\bclass\s*=\s*["'](tg-spoiler)["']/i);
    return cls ? `<span class="tg-spoiler">` : "<span>";
  }
  return `<${name}>`;
}

export function markdownToTelegramHtml(md) {
  if (typeof md !== "string") return "";

  let text = md.replace(/\r\n?/g, "\n").replace(MARKS_RE, "");

  // Step 1: Protect fenced code blocks and inline code spans first
  const codeBlocks = [];
  text = text.replace(/```([a-zA-Z0-9_+#.-]*)[ \t]*\n([\s\S]*?)```/g, (_m, lang, code) => {
    const placeholder = `@@@CODEBLOCK${codeBlocks.length}@@@`;
    const safeLang = lang ? ` class="language-${escapeHtml(lang)}"` : "";
    codeBlocks.push(`<pre><code${safeLang}>${escapeHtml(code)}</code></pre>`);
    return placeholder;
  });

  const inlineCodes = [];
  text = text.replace(/`([^`\n]+)`/g, (_m, code) => {
    const placeholder = `@@@INLINECODE${inlineCodes.length}@@@`;
    inlineCodes.push(`<code>${escapeHtml(code)}</code>`);
    return placeholder;
  });

  // Step 2: Protect pre-existing valid Telegram HTML tags (sanitizing attributes)
  const validHtmlTags = [];
  text = text.replace(
    /<\/?(?:b|strong|i|em|code|pre|a|blockquote|s|strike|del|u|ins|tg-spoiler|span|sub|sup)\b[^>]*>/gi,
    (tag) => {
      const placeholder = `@@@HTMLTAG${validHtmlTags.length}@@@`;
      validHtmlTags.push(sanitizePreExistingHtmlTag(tag));
      return placeholder;
    },
  );

  // Step 3: Escape raw HTML entities while preserving already-escaped basic entities
  text = text
    .replace(/&(?!(?:lt|gt|amp|quot);)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  // Step 3b: Markdown tables -> Telegram-friendly titled lines
  text = convertMarkdownTables(text);

  // Step 4: Protect & render Markdown links safely (supports balanced parens in URLs)
  const keptLinks = [];
  text = text.replace(
    /\[([^\]\n]+)\]\(((?:[^\s()<>]|\([^\s()<>]*\))+)\)/g,
    (_m, label, rawUrl) => {
      const safe = sanitizeHrefUrl(rawUrl.replace(/&amp;/g, "&"));
      if (!safe) {
        if (/^(?:javascript|vbscript|data):/i.test(rawUrl.trim())) return label;
        return `${label} (${rawUrl})`;
      }
      const idx = keptLinks.length;
      keptLinks.push(`<a href="${escapeHtml(safe).replace(/"/g, "&quot;")}">${label}</a>`);
      return `${MARK}${idx}${MARK}`;
    },
  );

  // Step 5: Headers, blockquotes (merge consecutive '>' lines cleanly;
  // note Step 3 already escaped '>' to '&gt;' at line starts;
  // collapse very long quotes via Telegram's <blockquote expandable>), bullet points
  text = text.replace(/^#{1,6}\s+(.+)$/gm, "<b>$1</b>");
  text = text.replace(/(?:^&gt;[ \t]?.*(?:\n|$))+/gm, (block) => {
    const inner = block
      .trimEnd()
      .split("\n")
      .map((l) => l.replace(/^&gt;[ \t]?/, ""))
      .join("\n");
    const lineCount = inner.split("\n").length;
    const tagOpen = (lineCount > 4 || inner.length > 350) ? "<blockquote expandable>" : "<blockquote>";
    const suffix = block.endsWith("\n") ? "\n" : "";
    return `${tagOpen}${inner}</blockquote>${suffix}`;
  });
  text = text.replace(/^[*-]\s+(.+)$/gm, "▫️ $1");

  // Step 6: Markdown bold, italic, strikethrough, spoiler
  // Protect kept links from underscore/asterisk rewriting while styling prose.
  let styled = text
    .replace(/\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*/g, "<b>$1</b>")
    .replace(/\|\|(?=\S)([^|\n]+?)(?<=\S)\|\|/g, "<tg-spoiler>$1</tg-spoiler>")
    .replace(/(^|[^*])\*([^\s*][^*\n]*?[^\s*]|[^\s*])\*(?!\*)/g, "$1<i>$2</i>")
    .replace(/(?<![A-Za-z0-9_])_([^\s_][^_\n]*?[^\s_]|[^\s_])_(?![A-Za-z0-9_])/g, "<i>$1</i>")
    .replace(/~~(?=\S)([^~\n]+?)(?<=\S)~~/g, "<s>$1</s>");

  // Restore Markdown links
  styled = styled.replace(KEPT_RE, (_, i) => keptLinks[Number(i)] ?? "");

  // Restore protected pre-existing HTML tags
  for (let idx = 0; idx < validHtmlTags.length; idx++) {
    styled = styled.replaceAll(`@@@HTMLTAG${idx}@@@`, validHtmlTags[idx]);
  }

  // Restore inline and fenced code blocks
  for (let idx = 0; idx < inlineCodes.length; idx++) {
    styled = styled.replaceAll(`@@@INLINECODE${idx}@@@`, inlineCodes[idx]);
  }
  for (let idx = 0; idx < codeBlocks.length; idx++) {
    styled = styled.replaceAll(`@@@CODEBLOCK${idx}@@@`, codeBlocks[idx]);
  }

  // If mixed markers produced mismatched tags (e.g. **a <i>b**</i>), rebuild cleanly
  // without inline markdown styling so Telegram never rejects with 400.
  if (!isBalancedTelegramHtml(styled)) {
    let safeText = text.replace(KEPT_RE, (_, i) => keptLinks[Number(i)] ?? "");
    for (let idx = 0; idx < validHtmlTags.length; idx++) {
      safeText = safeText.replaceAll(`@@@HTMLTAG${idx}@@@`, validHtmlTags[idx]);
    }
    for (let idx = 0; idx < inlineCodes.length; idx++) {
      safeText = safeText.replaceAll(`@@@INLINECODE${idx}@@@`, inlineCodes[idx]);
    }
    for (let idx = 0; idx < codeBlocks.length; idx++) {
      safeText = safeText.replaceAll(`@@@CODEBLOCK${idx}@@@`, codeBlocks[idx]);
    }
    if (isBalancedTelegramHtml(safeText)) return safeText;
    return stripTelegramHtml(safeText);
  }

  return styled;
}

// Compute the stack of open HTML tags at the end of a fragment, returning
// [{ name, openTag, closeTag }, ...] in opening order.
function scanOpenTagStack(html) {
  const stack = [];
  const tagRe = /<(\/?)([a-z][a-z0-9-]*)(\s[^<>]*)?>/gi;
  let m;
  while ((m = tagRe.exec(String(html || ""))) !== null) {
    const close = m[1] === "/";
    const name = m[2].toLowerCase();
    if (!ALLOWED_TAGS.has(name) || VOID_TAGS.has(name)) continue;
    if (!close) {
      stack.push({ name, openTag: m[0], closeTag: `</${name}>` });
    } else {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) {
          stack.splice(i, 1);
          break;
        }
      }
    }
  }
  return stack;
}

// Adjust a split index backwards so we never slice inside an HTML tag (<...>),
// an HTML entity (&amp;), or a UTF-16 surrogate pair (emoji).
function safeHtmlSplitIndex(str, targetEnd) {
  let idx = Math.min(Math.max(1, targetEnd), str.length);
  if (idx >= str.length) return str.length;

  // Prefer paragraph break, then line break, then whitespace
  const para = str.lastIndexOf("\n\n", idx);
  if (para >= Math.floor(idx * 0.45)) {
    idx = para + 2;
  } else {
    const nl = str.lastIndexOf("\n", idx);
    if (nl >= Math.floor(idx * 0.45)) {
      idx = nl + 1;
    } else {
      const ws = str.lastIndexOf(" ", idx);
      if (ws >= Math.floor(idx * 0.6)) idx = ws + 1;
    }
  }

  // Avoid cutting inside an HTML tag "<...>"
  const lastLt = str.lastIndexOf("<", idx - 1);
  const lastGt = str.lastIndexOf(">", idx - 1);
  if (lastLt > lastGt && lastLt > 0) {
    idx = lastLt;
  }

  // Avoid cutting inside an HTML entity "&...;"
  const lastAmp = str.lastIndexOf("&", idx - 1);
  const lastSemi = str.lastIndexOf(";", idx - 1);
  if (lastAmp > lastSemi && idx - lastAmp <= 10 && lastAmp > 0) {
    idx = lastAmp;
  }

  // Avoid splitting a UTF-16 surrogate pair
  if (idx > 0 && idx < str.length) {
    const code = str.charCodeAt(idx - 1);
    if (code >= 0xd800 && code <= 0xdbff) idx -= 1;
  }

  return Math.max(1, idx);
}

// Split an already-rendered Telegram HTML message into valid chunks <= limit,
// closing any open tags at chunk seams and reopening them in the next chunk.
// Cycle 122: Telegram's 4096 limit applies to the text AFTER entity parsing
// (Bot API sendMessage: "1-4096 characters after entities parsing"). Tags do
// not count and entities count as the one character they stand for. Splitting
// on raw HTML length (the old rule) split messages that Telegram would accept.
export function telegramVisibleLength(html) {
  const visible = String(html ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, "&");
  return visible.length;
}

export function splitTelegramHtml(html, limit = TELEGRAM_MAX_HTML_CHARS) {
  const src = String(html || "");
  if (!src) return [];
  const maxLen = Math.max(120, Math.min(TELEGRAM_MAX_HTML_CHARS, Number(limit) || TELEGRAM_MAX_HTML_CHARS));
  if (src.length <= maxLen) return [src];

  const chunks = [];
  let remaining = src;
  let reopenPrefix = "";
  let guard = 0;
  while (remaining.length > 0 && guard++ < 64) {
    const candidate = reopenPrefix + remaining;
    if (candidate.length <= maxLen) {
      chunks.push(candidate);
      break;
    }
    const prefixLen = reopenPrefix.length;
    const availForRemaining = Math.max(40, maxLen - prefixLen - 96);
    let cut = safeHtmlSplitIndex(remaining, availForRemaining);
    let piece = reopenPrefix + remaining.slice(0, cut);
    let stack = scanOpenTagStack(piece);
    const closingSuffix = [...stack].reverse().map((t) => t.closeTag).join("");
    if (piece.length + closingSuffix.length > maxLen) {
      const tighter = Math.max(24, maxLen - prefixLen - closingSuffix.length - 8);
      cut = safeHtmlSplitIndex(remaining, tighter);
      piece = reopenPrefix + remaining.slice(0, cut);
      stack = scanOpenTagStack(piece);
    }
    if (cut < 1) cut = 1;
    const finalClose = [...stack].reverse().map((t) => t.closeTag).join("");
    const nextReopen = stack.map((t) => t.openTag).join("");

    const trimmedPiece = piece.replace(/\s+$/, "");
    if (trimmedPiece || finalClose) {
      chunks.push((trimmedPiece + finalClose).slice(0, maxLen));
    }
    remaining = remaining.slice(cut).replace(/^\n+/, "");
    reopenPrefix = nextReopen;
  }

  return chunks.filter((c) => c.length > 0);
}
