import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import worker from "../worker/index.js";
import {
  measureVisualWidth,
  fitButtonLabel,
  fitLabelToColumn,
  fitRowResponsive,
  packResponsiveRows,
  buildResponsivePager,
  applyResponsiveKeyboardLayout,
  auditKeyboardResponsive,
  isolateBidiForButton,
  stripBidiIsolates,
  sanitizeInlineButton,
  surfaceFromChatId,
  SURFACE_LIMITS,
} from "../worker/sylvie/keyboard.js";
import { buildIdActionKeyboard, buildNativePickerReplyKeyboard, buildPickerInlineTrigger } from "../worker/sylvie/identity.js";
import { buildIdExposureKeyboard } from "../worker/sylvie/id_exposure.js";
import { getSkillButtons } from "../worker/skills.js";

console.log("--- Running Responsive Telegram Keyboard Suite ---");

// 1. Visual width measurement & grapheme/ZWJ emoji clustering
{
  assert.ok(measureVisualWidth("ا") < measureVisualWidth("ش"), "narrow Persian 'ا' must weigh less than wide 'ش'");
  assert.ok(measureVisualWidth("i") < measureVisualWidth("W"), "narrow Latin 'i' must weigh less than wide 'W'");
  assert.ok(measureVisualWidth("123456789") < measureVisualWidth("WWWWWWWWW"), "digits must weigh less than wide uppercase M/W");
  const zwjWidth = measureVisualWidth("👨‍💻");
  const singleEmojiWidth = measureVisualWidth("🛡");
  assert.ok(Math.abs(zwjWidth - singleEmojiWidth) < 0.1, `ZWJ emoji cluster (${zwjWidth}) must measure as 1 icon (${singleEmojiWidth})`);
  assert.strictEqual(measureVisualWidth("\u200C"), 0.15, "Persian ZWNJ must be minimal width");
  console.log("✓ Visual width & ZWJ emoji clustering verified!");
}

// 2. fitButtonLabel never corrupts ZWJ emojis or surrogate pairs
{
  const longText = "👨‍💻 document-to-action-items-comprehensive-extra-long-name";
  const fitted = fitButtonLabel(longText, 18);
  assert.ok(fitted.endsWith("…"), "overlong label must cleanly ellipsize");
  assert.ok(measureVisualWidth(fitted) <= 18.5, `fitted label width (${measureVisualWidth(fitted)}) must respect budget`);
  assert.ok(!/[\uD800-\uDBFF]$/.test(fitted.slice(0, -1)), "must never leave dangling high surrogate");
  assert.strictEqual(fitButtonLabel("🔄 اسکن مجدد", 14), "🔄 اسکن مجدد", "fitting short text must be no-op");

  // Bidi isolation for negative IDs / @usernames inside RTL Persian buttons
  const negGroup = isolateBidiForButton("📋 گروه: -100123456789");
  assert.ok(negGroup.includes("\u2068-100123456789\u2069"), "negative group ID must be wrapped in FSI/PDI bidi isolates");
  assert.strictEqual(measureVisualWidth(negGroup), measureVisualWidth("📋 گروه: -100123456789"), "bidi isolates must add 0 visual width");
  const fittedBidi = fitButtonLabel("🔄 بررسی @very_long_telegram_username_example در گروه", 20);
  const fsiCount = (fittedBidi.match(/\u2068/g) || []).length;
  const pdiCount = (fittedBidi.match(/\u2069/g) || []).length;
  assert.strictEqual(fsiCount, pdiCount, "truncated bidi text must never leave an unclosed FSI isolate");
  assert.strictEqual(stripBidiIsolates(negGroup), "📋 گروه: -100123456789");

  // Bot API 9.4/10.5 semantic button style preservation & sanitization
  assert.strictEqual(sanitizeInlineButton({ text: "x", callback_data: "a", style: "danger" })?.style, "danger");
  assert.strictEqual(sanitizeInlineButton({ text: "x", callback_data: "a", style: "bogus" })?.style, undefined);
  assert.strictEqual(fitLabelToColumn("🧩 ", "very-long-skill-name-exceeding-mobile-column", { surface: "group", maxCols: 2 }).length > 4, true);
  console.log("✓ Grapheme-safe label fitting, bidi isolation & semantic styles verified!");
}

// 3. Screenshot regressions: /start and /idcheck must NOT overflow or clip in PV or Group
{
  // Screenshot 1 regression: /idcheck in a group bubble
  const expGroupKb = buildIdExposureKeyboard({
    cbTarget: "id:999888777",
    numericId: "999888777",
    isPrivate: false,
    summaryForCopy: "Test summary",
    surface: "group",
  });
  const groupAudit = auditKeyboardResponsive(expGroupKb, { surface: "group" });
  assert.ok(groupAudit.ok, `group /idcheck keyboard must pass width audit: ${groupAudit.errors.join("; ")}`);
  const expTextAll = expGroupKb.inline_keyboard.flat().map((b) => b.text);
  assert.ok(!expTextAll.some((t) => t.includes("قفل حریم خصوصی تلگرام")), "overwide button label must be replaced by mobile-safe wording");
  assert.ok(!expTextAll.some((t) => t.includes("(/info)")), "RTL-mangling parenthetical (/info) removed from button");

  // Even if someone passes a legacy wide row into applyResponsiveKeyboardLayout, it splits cleanly
  const forcedWide = applyResponsiveKeyboardLayout({
    inline_keyboard: [[
      { text: "🔄 اسکن مجدد", callback_data: "a" },
      { text: "🛡 قفل بسیار طولانی حریم خصوصی تلگرام", callback_data: "b" },
    ]],
  }, { surface: "group" });
  assert.strictEqual(forcedWide.inline_keyboard.length, 2, "overwide 2-col row must split into 2 single-col rows in groups");
  assert.ok(auditKeyboardResponsive(forcedWide, { surface: "group" }).ok);

  // Idempotency
  const twice = applyResponsiveKeyboardLayout(forcedWide, { surface: "group" });
  assert.deepStrictEqual(twice, forcedWide, "applyResponsiveKeyboardLayout must be idempotent");
  console.log("✓ Screenshot 1 (/idcheck group) & overwide row splitting verified!");
}

// 4. Skill buttons never stack two emojis (e.g. "🔘 ⚡️ ...") and fit columns
{
  for (const skId of ["general", "qa", "code", "research", "security", "translator", "godmode", "writer"]) {
    const btns = getSkillButtons(skId);
    const active = btns.find((b) => b.callback_data === `skill_${skId}`);
    assert.ok(active && active.text.startsWith("🔘 "), `active skill ${skId} must carry single 🔘 marker`);
    const packedPv = packResponsiveRows(btns, { surface: "private", maxCols: 2 });
    assert.ok(auditKeyboardResponsive({ inline_keyboard: packedPv }, { surface: "private" }).ok);
    const packedGrp = packResponsiveRows(btns, { surface: "group", maxCols: 2 });
    assert.ok(auditKeyboardResponsive({ inline_keyboard: packedGrp }, { surface: "group" }).ok);
  }
  console.log("✓ Skill preset labels & responsive packing verified across PV and Group!");
}

// 5. Dynamic long ID/name copy buttons & ReplyKeyboard picker
{
  const longIdKb = buildIdActionKeyboard([
    { id: "-100123456789012", name: "گروه بسیار طولانی توسعه‌دهندگان ایران" },
    { id: "999888777666", name: "محمدحسین کاظم‌زاده نیا" },
  ], { detailed: false, detailTarget: "self", includePicker: false, exposureTarget: "id:999888777666", surface: "group" });
  assert.ok(auditKeyboardResponsive(longIdKb, { surface: "group" }).ok, "long-name group /id keyboard must stay within group caps");

  const pickerReply = buildNativePickerReplyKeyboard();
  assert.ok(auditKeyboardResponsive(pickerReply, { surface: "reply" }).ok, "ReplyKeyboard picker must fit mobile widths");
  assert.ok(auditKeyboardResponsive(buildPickerInlineTrigger(), { surface: "private" }).ok);
  console.log("✓ Long-ID /id action & ReplyKeyboard picker verified!");
}

// 6. Pager never squeezes 4 medium text buttons onto 1 row
{
  const pager = buildResponsivePager(3, 14, (p) => `reg_page_${p}`);
  assert.ok(pager.length === 2, "middle page uses 2 clean 2-button rows (prev/next + first/last)");
  assert.ok(pager.every((r) => r.length <= 2), "no 4-button cramped pager row");
  assert.ok(auditKeyboardResponsive({ inline_keyboard: pager }, { surface: "group" }).ok);
  assert.strictEqual(buildResponsivePager(0, 1, (p) => `x_${p}`).length, 0, "single page emits no pager");
  console.log("✓ Responsive 2-col pagination verified!");
}

// 7. End-to-end Worker Keyboard Capture across ALL major screens (PV + Group + Callback + Inline)
//    Validated by BOTH auditKeyboardResponsive() AND vendored `validate_keyboard.py` (Bot API 10.5)!
{
  const OWNER_ID = "777001";
  const GROUP_ID = -100777888999;
  const capturedMarkups = [];
  const origFetch = globalThis.fetch;

  const kvMap = new Map([["sylvie:agent:queue", "[]"]]);
  const env = {
    TELEGRAM_BOT_TOKEN: "test-bot-tok",
    SYLVIE_OWNER_CHAT_ID: OWNER_ID,
    SYLVIE_KV: {
      get: async (k) => kvMap.get(k) ?? null,
      put: async (k, v) => { kvMap.set(k, String(v)); },
      delete: async (k) => { kvMap.delete(k); },
      list: async ({ prefix = "" } = {}) => ({
        keys: [...kvMap.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
        list_complete: true,
      }),
    },
  };

  let nextUpdId = 1001;
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(Promise.resolve(p).catch(() => {})); } };

  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.telegram.org/bot")) {
      const method = u.split("/").pop();
      if (method === "getChatMember") {
        return new Response(JSON.stringify({ ok: true, result: { status: "creator", user: { id: Number(OWNER_ID), first_name: "پدر" } } }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "sendMessage" || method === "editMessageText" || method === "answerInlineQuery") {
        const body = JSON.parse(String(init.body || "{}"));
        if (method === "answerInlineQuery" && Array.isArray(body.results)) {
          for (const r of body.results) {
            if (r.reply_markup) capturedMarkups.push({ label: `inline:${r.id}`, surface: "inline", markup: r.reply_markup });
          }
        } else if (body.reply_markup) {
          capturedMarkups.push({
            label: `${method}:${body.chat_id}:${String(body.text || "").slice(0, 28).replace(/\s+/g, " ")}`,
            surface: surfaceFromChatId(body.chat_id),
            markup: body.reply_markup,
          });
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: nextUpdId + 5000 } }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true, result: {} }), { headers: { "Content-Type": "application/json" } });
    }
    return new Response("<html><title>ok</title></html>", { status: 200, headers: { "Content-Type": "text/html" } });
  };

  try {
    const sendUpd = async (payload) => {
      const id = nextUpdId++;
      const req = new Request("http://worker.local/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ update_id: id, ...payload }),
      });
      const res = await worker.fetch(req, env, ctx);
      assert.strictEqual(res.status, 200);
      await Promise.allSettled(pending.splice(0));
    };

    const pvMsg = (text, fromId = Number(OWNER_ID)) => sendUpd({
      message: { message_id: nextUpdId + 100, chat: { id: Number(OWNER_ID), type: "private" }, from: { id: fromId, first_name: "پدر" }, text },
    });
    const grpMsg = (text, fromId = Number(OWNER_ID)) => sendUpd({
      message: { message_id: nextUpdId + 100, chat: { id: GROUP_ID, type: "supergroup", title: "TestGroup" }, from: { id: fromId, first_name: fromId === Number(OWNER_ID) ? "پدر" : "مهمان" }, text },
    });
    const cbTap = (data, chatId = Number(OWNER_ID), fromId = Number(OWNER_ID)) => sendUpd({
      callback_query: {
        id: `cb_${nextUpdId}`,
        from: { id: fromId, first_name: "پدر" },
        message: { message_id: 9001, chat: { id: chatId, type: chatId < 0 ? "supergroup" : "private" } },
        data,
      },
    });

    // Private screens
    await pvMsg("/start");
    await pvMsg("/help");
    await pvMsg("/voice");
    await pvMsg("/free");
    await pvMsg("/vpsstatus");
    await pvMsg("/id");
    await pvMsg("/info");
    await pvMsg("/forget");
    await pvMsg("/forgetknowledge");
    await pvMsg("/memoryreset");
    await pvMsg("/selfrule پاسخ کوتاه بده");
    await pvMsg("/clearselfrules");
    await cbTap("cmd_tools_menu");
    await cbTap("cmd_skills_menu");
    await cbTap("skillall_page_1");
    await cbTap("reg_page_2");
    await cbTap("reginfo_0");
    await cbTap("id_open_picker");
    await cbTap("cmd_draw_help");
    await cbTap("cmd_tts_help");
    await cbTap("tool_security_help");
    await cbTap("set_mode_strict");
    await cbTap("set_mode_uncensored");
    await cbTap("set_mode_auto");

    // Group screens (owner & guest)
    await grpMsg("/start");
    await grpMsg("/start", 999333); // guest
    await grpMsg("/id");
    await grpMsg("/idcheck 999888777");
    await cbTap("cmd_tools_menu", GROUP_ID);
    await cbTap("cmd_skills_menu", GROUP_ID);
    await cbTap("reg_page_1", GROUP_ID);
    await cbTap("voice_menu", GROUP_ID);

    // Inline query
    await sendUpd({
      inline_query: { id: "iq_1", from: { id: Number(OWNER_ID), first_name: "پدر" }, query: "id" },
    });

    assert.ok(capturedMarkups.length >= 25, `expected 25+ captured keyboards across bot, got ${capturedMarkups.length}`);

    // Confirm paginated grids stay compact 2-column layouts (no 17-row single columns!)
    const regPageMarkup = capturedMarkups.find((m) => m.label.includes("همهٔ اسکیل‌ها"))?.markup;
    assert.ok(regPageMarkup && regPageMarkup.inline_keyboard.length <= 12,
      `registry page must stay compact 2-col grid (<= 12 rows), got ${regPageMarkup?.inline_keyboard?.length}`);
    const forgetMarkup = capturedMarkups.find((m) => m.label.includes("حافظهٔ بلندمدت"))?.markup;
    const forgetFlat = forgetMarkup?.inline_keyboard?.flat() || [];
    assert.ok(forgetFlat[0]?.callback_data === "mem_forget_no" && forgetFlat[1]?.style === "danger" && forgetMarkup?.inline_keyboard?.length === 2,
      "destructive confirmation button must sit on its own dedicated row with Bot API style='danger'");

    let pyValidated = 0;
    const allWarnings = [];
    for (const item of capturedMarkups) {
      const rep = auditKeyboardResponsive(item.markup, { surface: item.surface });
      assert.ok(rep.ok, `[${item.label}] failed responsive audit (${item.surface}): ${rep.errors.join("; ")}`);

      const pyValidator = new URL("../vendor/telegram-bot-ui/skills/telegram-bot-ui/scripts/validate_keyboard.py", import.meta.url);
      const pyOut = execFileSync(
        "python3",
        [pyValidator.pathname, "--context", item.surface === "group" ? "group" : "private"],
        { input: JSON.stringify(item.markup), encoding: "utf8" },
      );
      pyValidated++;
      for (const ln of pyOut.split("\n")) {
        if (ln.startsWith("WARN:")) allWarnings.push(`[${item.label}] ${ln}`);
      }
    }
    console.log(`✓ All ${capturedMarkups.length} live Worker keyboards passed responsive width audit & ${pyValidated} passed Bot API 10.5 validate_keyboard.py!`);
    if (allWarnings.length) {
      console.log(`ℹ Design heuristics observations from validate_keyboard.py (${allWarnings.length}):`);
      for (const w of allWarnings.slice(0, 12)) console.log("  " + w);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
}

console.log("🎉 ALL RESPONSIVE KEYBOARD TESTS PASSED!");
