// Cycle 108 — Comprehensive Unit, Security & E2E Tests for Multi-Source /idcheck Exposure Audit.
// Zero real network calls: mocks globalThis.fetch for all 12 OSINT/surface-web/optional lanes + Telegram Bot API.

import assert from "node:assert";
import worker from "../worker/index.js";
import { detectNaturalCommandIntent, buildHelpText, buildBotCommands, TOOL_CATALOG } from "../worker/skills.js";
import { buildIdActionKeyboard, __resetIdentityStoresForTests } from "../worker/sylvie/identity.js";
import {
  parseIdCheckCommandQuery,
  isExplicitEmailQuery,
  isExplicitPhoneQuery,
  maskEmailAddress,
  stripUnsafeCredentials,
  estimateTelegramIdEpoch,
  buildExposureAdvice,
  buildTelegramHardeningGuideHtml,
  runIdExposureInvestigation,
} from "../worker/sylvie/id_exposure.js";

console.log("--- Running Multi-Source /idcheck Exposure Audit Tests ---");

function makeKv(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    async get(k) { return map.has(k) ? map.get(k) : null; },
    async put(k, v) { map.set(k, String(v)); },
    async delete(k) { map.delete(k); },
    _map: map,
  };
}

function makeEnv(extra = {}) {
  return {
    TELEGRAM_BOT_TOKEN: "test-bot-token",
    TELEGRAM_WEBHOOK_SECRET: "wh-sec-108",
    SYLVIE_OWNER_CHAT_ID: "111222333",
    SYLVIE_MOTHER_USER_ID: "444555666",
    SYLVIE_KV: makeKv({ "sylvie:agent:queue": "[]" }),
    ...extra,
  };
}

function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function htmlResp(html, status = 200) {
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

// Track Telegram Bot API payloads cleanly while letting OSINT mocks respond per URL
function withMockFetch(osintResponder, fn) {
  const origFetch = globalThis.fetch;
  const tgCalls = [];
  const externalUrls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url || "");
    if (u.startsWith("https://api.telegram.org/bot")) {
      const method = u.split("/").pop();
      const body = init.body ? JSON.parse(init.body) : {};
      tgCalls.push({ method, body });
      if (method === "getChat") {
        const cid = String(body.chat_id || "");
        if (cid === "111222333") {
          return jsonResp({ ok: true, result: { id: 111222333, type: "private", first_name: "پدر", username: "father_dev" } });
        }
        if (cid === "999888777") {
          return jsonResp({ ok: true, result: { id: 999888777, type: "private", first_name: "امیر زارعی", username: "amir_zarei" } });
        }
        return jsonResp({ ok: false, error_code: 400, description: "Bad Request: chat not found" }, 400);
      }
      if (method === "getChatMember") {
        const uid = String(body.user_id || "");
        if (uid === "111222333") {
          return jsonResp({ ok: true, result: { status: "creator", user: { id: 111222333, first_name: "پدر" } } });
        }
        return jsonResp({ ok: true, result: { status: "member", user: { id: Number(uid) || 777001, first_name: "کاربر" } } });
      }
      if (method === "sendMessage") {
        return jsonResp({ ok: true, result: { message_id: 900 + tgCalls.length, chat: { id: body.chat_id } } });
      }
      return jsonResp({ ok: true, result: true });
    }
    externalUrls.push({ url: u, method: init.method || "GET", headers: init.headers || {}, body: init.body });
    return osintResponder(u, init);
  };
  return Promise.resolve()
    .then(() => fn({ tgCalls, externalUrls }))
    .finally(() => {
      globalThis.fetch = origFetch;
    });
}

// 1. Command Parsing, Catalog Invariants & Help Limits
assert.strictEqual(TOOL_CATALOG.length, 82, "TOOL_CATALOG must remain at 82 to preserve pipeline invariant");
const cmdsFa = buildBotCommands("fa");
assert.ok(cmdsFa.some((c) => c.command === "idcheck"), "RUNTIME_BOT_COMMANDS must include /idcheck");
assert.ok(cmdsFa.length <= 100, `Bot commands count (${cmdsFa.length}) must stay <= 100`);
const helpTxt = buildHelpText();
assert.ok(helpTxt.includes("/idcheck"), "buildHelpText() must mention /idcheck");
assert.ok(helpTxt.length <= 4096, `buildHelpText() must stay <= 4096 (got ${helpTxt.length})`);

assert.deepStrictEqual(parseIdCheckCommandQuery("/idcheck @amir_zarei"), { isCommand: true, cmd: "idcheck", query: "@amir_zarei" });
assert.deepStrictEqual(parseIdCheckCommandQuery("/exposure@SylvieBot 123456789"), { isCommand: true, cmd: "exposure", query: "123456789" });
assert.deepStrictEqual(parseIdCheckCommandQuery("/oshield"), { isCommand: true, cmd: "oshield", query: "" });
assert.strictEqual(parseIdCheckCommandQuery("/id @ali").isCommand, false);
console.log("✓ Command parsing, catalog parity (82), BotCommands (<=100), and help (<4096) verified!");

// 2. Natural-Language Intent Routing (True Positives + False-Positive Guards)
const natTp = [
  ["ببین آیدی من لو رفته یا نه؟", "/idcheck"],
  ["سیلوی بررسی کن آیدی @amir_zarei افشا شده؟", "/idcheck"],
  ["آیا آیدی عددی 999888777 در سطح اینترنت پخش شده؟", "/idcheck"],
  ["چک کن ایمیل ali@example.com لو رفته یا نه", "/idcheck"],
  ["check telegram id exposure @reza_dev", "/idcheck"],
  ["is my telegram id leaked?", "/idcheck"],
  ["آیدی من چنده؟", "/id"],
  ["مشخصات کامل @amir_zarei", "/info"],
];
for (const [phrase, expectedCmd] of natTp) {
  const hit = detectNaturalCommandIntent(phrase);
  assert.strictEqual(hit?.command, expectedCmd, `Expected ${expectedCmd} for "${phrase}", got ${hit?.command}`);
}

const natTn = [
  "افشای آیدی یعنی چی؟",
  "چرا آیدی تلگرام عوض نمیشه؟",
  "این کد یه memory leak داره روی user id",
  "چطور امنیت سایتم رو بالا ببرم؟",
];
for (const phrase of natTn) {
  const hit = detectNaturalCommandIntent(phrase);
  assert.notStrictEqual(hit?.command, "/idcheck", `Conceptual/unrelated phrase must NOT route to /idcheck: "${phrase}"`);
}
console.log("✓ Natural-language /idcheck intent detector (with false-positive & /id separation guards) verified!");

// 3. Masking, Credential Stripping, Epoch Estimation & /id Button Backwards Compatibility
assert.strictEqual(maskEmailAddress("gholam.askari@gmail.com"), "gh***i@gmail.com");
assert.strictEqual(maskEmailAddress("gholam.askari@gmail.com", { strictMaskDomain: true }), "gh***i@g***l.com");
assert.strictEqual(isExplicitEmailQuery("user@domain.org"), true);
assert.strictEqual(isExplicitPhoneQuery("+989123456789"), true);
assert.strictEqual(isExplicitPhoneQuery("999888777"), false);

const scrubbed = stripUnsafeCredentials("user: ali@mail.com:Hunter2Pass! IP: 185.20.11.55 password=SuperSecret123");
assert.ok(!scrubbed.includes("Hunter2Pass"), "Raw password after colon must be stripped");
assert.ok(!scrubbed.includes("SuperSecret123"), "Explicit password= token must be stripped");

const sysEp = estimateTelegramIdEpoch("777000");
assert.strictEqual(sysEp.isSystem, true);
const oldEp = estimateTelegramIdEpoch("42000000");
assert.ok(oldEp.era.includes("۲۰۱۳–۲۰۱۵"));
const shortEp = estimateTelegramIdEpoch("12345");
assert.strictEqual(shortEp.shortIdRisk, true);

// Keyboard backwards compatibility: without exposureTarget row [2] stays id_detail_self
const legacyKb = buildIdActionKeyboard([{ id: "111222333", name: "پدر" }], {
  detailed: false,
  detailTarget: "self",
  includePicker: true,
});
assert.strictEqual(legacyKb.inline_keyboard.length, 2, "Wait: 1 copy row + 1 nav row without exposureTarget");
const withExpKb = buildIdActionKeyboard(
  [{ id: "111222333", name: "پدر" }, { id: "999888777", name: "امیر" }, { id: "555444333", name: "مینا" }],
  { detailed: false, detailTarget: "self", includePicker: true, exposureTarget: "id:111222333" },
);
assert.ok(withExpKb.inline_keyboard[2].some((b) => b.callback_data === "id_detail_self"), "Existing row[2] id_detail_self invariant preserved!");
assert.strictEqual(withExpKb.inline_keyboard[3][0].callback_data, "idcheck_run_id:111222333", "Exposure button appended safely at bottom row");
console.log("✓ Email masking, credential scrubbing, epoch estimation & keyboard invariants verified!");

// 4. Privacy Mode Gate (SYLVIE_PRIVACY_MODE=1 -> zero external network calls, honest unavailable status)
await withMockFetch(
  async () => { throw new Error("Must not fetch external URLs in privacy mode!"); },
  async ({ externalUrls }) => {
    const res = await runIdExposureInvestigation({
      env: makeEnv({ SYLVIE_PRIVACY_MODE: "1" }),
      token: "test-bot-token",
      identities: { sender: { id: "999888777", name: "امیر زارعی", username: "amir_zarei", kind: "user" } },
      query: "@amir_zarei",
      chatId: "111222333",
      isPrivate: true,
      callerIsOwner: true,
    });
    assert.strictEqual(externalUrls.length, 0, "Zero external OSINT requests allowed under SYLVIE_PRIVACY_MODE=1");
    assert.strictEqual(res.verdictTier, "incomplete", "Privacy mode must never falsely report 'clean'");
    assert.ok(res.html.includes("SYLVIE_PRIVACY_MODE=1"));
  },
);
console.log("✓ SYLVIE_PRIVACY_MODE=1 zero-egress + honest incomplete verdict verified!");

// 5. Exposed Target Scenario (Hudson Rock + ProxyNova COMB raw pass drop + LeakCheck + GitHub email + t.me bio + DuckDuckGo)
await withMockFetch(
  async (url) => {
    if (url.startsWith("https://t.me/amir_zarei")) {
      return htmlResp(`
        <html><head>
          <meta property="og:title" content="Amir Zarei">
          <meta property="og:description" content="Security & Ops | Contact: amir.zarei@corp-example.io | https://github.com/amir-zarei">
        </head><body><div class="tgme_page_extra">@amir_zarei</div></body></html>
      `);
    }
    if (url.startsWith("https://lite.duckduckgo.com/lite/")) {
      return htmlResp(`
        <form class="result-form"></form>
        <table><tr>
          <td><a rel="nofollow" href="https://pastebin.com/raw/abc123" class="result-link">Telegram dump list 999888777</a></td>
          <td class="result-snippet">user_id 999888777 @amir_zarei leaked telegram combo list</td>
        </tr><tr>
          <td><a rel="nofollow" href="https://example.org/unrelated" class="result-link">Phone 9998887770001</a></td>
          <td class="result-snippet">unrelated larger number</td>
        </tr></table>
      `);
    }
    if (url.startsWith("https://web.archive.org/cdx/search/cdx")) {
      return jsonResp([["timestamp", "original", "statuscode"], ["20230501120000", "https://t.me/amir_zarei", "200"]]);
    }
    if (url.includes("cavalier.hudsonrock.com")) {
      return jsonResp({
        total_results: 1,
        stealers: [{
          date_infected: "2025-11-18T10:00:00Z",
          malware_family: "LummaC2",
          computer_name: "SECRET-DESKTOP-AMIR-99",
          ip: "203.0.113.77",
        }],
      });
    }
    if (url.includes("api.proxynova.com/comb")) {
      return jsonResp({
        lines: [
          "amir_zarei@gmail.com:TopSecretPassword2025!",
          "other_amir_zarei_clone@gmail.com:IgnoredNonExact",
        ],
      });
    }
    if (url.includes("leakcheck.io/api/public")) {
      return jsonResp({
        success: true,
        found: 2,
        fields: ["email", "password"],
        sources: [{ name: "Collection #1", date: "2019-01" }, { name: "ForumLeak", date: "2024-06" }],
      });
    }
    if (url.includes("leaklens.org/api/mcp")) {
      return jsonResp({
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text: JSON.stringify({ isExposed: false, degraded: true }) }] },
      });
    }
    if (url.includes("api.xposedornot.com")) {
      return jsonResp({
        ExposedBreaches: { breaches_details: [{ breach: "Dropbox2016", xposed_data: "Email addresses;Passwords" }] },
        BreachMetrics: { passwords_strength: [{ PlainText: 1 }] },
      });
    }
    if (url.includes("api.github.com/search/issues")) {
      return jsonResp({ items: [{ html_url: "https://github.com/org/bot/issues/12", title: "User 999888777 issue", body: "telegram id 999888777" }] });
    }
    if (url.includes("api.github.com/users/amir_zarei")) {
      return jsonResp({ message: "Not Found" }, 404);
    }
    if (url.includes("keybase.io")) {
      return jsonResp({ status: { code: 205 } });
    }
    if (url.includes("hacker-news.firebaseio.com")) {
      return jsonResp(null);
    }
    if (url.includes("public.api.bsky.app")) {
      return jsonResp({ error: "Profile not found" }, 400);
    }
    return jsonResp({}, 404);
  },
  async () => {
    // Check in GROUP context via reply-to-message to verify numericId + username surface checks,
    // exact-token matching, email masking, victim computer stripping, and password stripping
    const res = await runIdExposureInvestigation({
      env: makeEnv(),
      token: "test-bot-token",
      identities: {
        sender: { id: "111222333", name: "پدر", kind: "user" },
        reply: { sender: { id: "999888777", name: "امیر زارعی", username: "amir_zarei", kind: "user" } },
      },
      query: "",
      chatId: "-100555666",
      isPrivate: false,
      isGroup: true,
      callerIsOwner: true,
    });
    assert.strictEqual(res.action, "completed");
    assert.strictEqual(res.verdictTier, "critical");
    assert.ok(res.riskScore >= 70, `Expected high/critical risk score, got ${res.riskScore}`);
    assert.ok(!res.html.includes("TopSecretPassword2025"), "Raw ProxyNova password must NEVER appear in report");
    assert.ok(!res.html.includes("SECRET-DESKTOP-AMIR-99"), "Victim machine name from Hudson Rock must NEVER appear");
    assert.ok(!res.html.includes("203.0.113.77"), "Victim IP from Hudson Rock must NEVER appear");
    assert.ok(!res.html.includes("amir.zarei@corp-example.io"), "Discovered bio email must be masked in group report");
    assert.ok(!res.html.includes("amir_zarei@gmail.com"), "COMB email must be masked in group report");
    assert.ok(res.html.includes("LummaC2"), "Malware family should be surfaced cleanly");
    assert.ok(res.html.includes("اول دستگاه را پاکسازی کنید"), "Infostealer-aware remediation order must prioritize device cleanup first");
    // LeakLens degraded=true + isExposed=false MUST be marked unavailable, NOT clean!
    const llCheck = res.checks.find((c) => c.key === "leaklens");
    assert.strictEqual(llCheck?.status, "unavailable", "Degraded LeakLens with isExposed=false must be unavailable, never clean");
    // Short/non-exact number 9998887770001 must NOT trigger false positive
    const webIdCheck = res.checks.find((c) => c.key === "web_id_surface");
    assert.strictEqual(webIdCheck?.evidence?.length, 1, "Exact-token regex must accept 999888777 and reject 9998887770001");
    assert.ok(res.html.length <= 4096, "Telegram HTML output must fit <= 4096 chars");
  },
);
console.log("✓ Multi-source exposed target (Hudson Rock + COMB + LeakCheck + XON + LeakLens degraded + group masking) verified!");

// 6. Clean Target + Tailored Anti-OSINT Hardening Guidance + All-Unavailable Incomplete Safety
await withMockFetch(
  async (url) => {
    if (url.startsWith("https://t.me/")) return htmlResp(`<html><head><meta name="robots" content="noindex"></head><body><div class="tgme_page_icon_user"></div></body></html>`);
    if (url.startsWith("https://lite.duckduckgo.com/lite/")) return htmlResp(`<html><body><form class="result-form"></form>No results found.</body></html>`);
    if (url.startsWith("https://web.archive.org/cdx/")) return jsonResp([]);
    if (url.includes("cavalier.hudsonrock.com")) return jsonResp({ total_results: 0, stealers: [] });
    if (url.includes("api.proxynova.com/comb")) return jsonResp({ count: 0, lines: [] });
    if (url.includes("leakcheck.io/api/public")) return jsonResp({ success: false, error: "Not found" });
    if (url.includes("leaklens.org/api/mcp")) return jsonResp({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ isExposed: false, degraded: false }) }] } });
    if (url.includes("api.github.com/search/issues")) return jsonResp({ items: [] });
    if (url.includes("api.github.com/search/commits")) return jsonResp({ message: "Search text is required" }, 422);
    if (url.includes("api.github.com/users/")) return jsonResp({ message: "Not Found" }, 404);
    if (url.includes("keybase.io")) return jsonResp({ status: { code: 205 } });
    if (url.includes("hacker-news.firebaseio.com")) return jsonResp(null);
    if (url.includes("public.api.bsky.app")) return jsonResp({ error: "NotFound" }, 404);
    return jsonResp({}, 404);
  },
  async () => {
    const cleanRes = await runIdExposureInvestigation({
      env: makeEnv(),
      token: "test-bot-token",
      identities: { sender: { id: "111222333", name: "پدر", username: "fatherdev", kind: "user" } },
      query: "",
      chatId: "111222333",
      isPrivate: true,
      callerIsOwner: true,
    });
    assert.strictEqual(cleanRes.verdictTier, "clean");
    assert.strictEqual(cleanRes.riskScore, 0);
    assert.ok(cleanRes.cleanCount >= 7, `Expected >=7 verified clean lanes, got ${cleanRes.cleanCount}`);
    assert.ok(cleanRes.html.includes("چطور امنیت این حساب را بیشتر کنیم"), "Clean report must include tailored security hardening checklist");
    assert.ok(cleanRes.html.includes("Who can find me by my number"), "Must advise locking Telegram phone-number discovery");
    assert.ok(cleanRes.inlineKeyboard?.inline_keyboard?.some((r) => r.some((b) => b.callback_data === "idcheck_hardening")));
  },
);

// All external fetches fail -> must report 'incomplete', never 'clean'
await withMockFetch(
  async () => new Response("Service Unavailable", { status: 503 }),
  async () => {
    const outRes = await runIdExposureInvestigation({
      env: makeEnv(),
      token: "test-bot-token",
      identities: { sender: { id: "888777666", name: "کاربر تست", kind: "user" } },
      query: "888777666",
      chatId: "111222333",
      isPrivate: true,
      callerIsOwner: true,
    });
    assert.strictEqual(outRes.verdictTier, "incomplete", "When all upstreams fail (503), verdict MUST be 'incomplete', never 'clean'");
    assert.strictEqual(outRes.cleanCount, 0);
  },
);
console.log("✓ Clean target hardening checklist + all-unavailable epistemic honesty verified!");

// 7. Group Direct Email/Phone Blocking + SSRF Guard on BREACH_API_URL + Keyed Optional Sources
await withMockFetch(
  async (url, init) => {
    if (url.startsWith("https://haveibeenpwned.com/")) {
      assert.strictEqual(init.headers["hibp-api-key"], "hibp-test-key");
      return jsonResp([{ Name: "Adobe", Title: "Adobe" }]);
    }
    if (url.startsWith("https://leakcheck.io/api/v2/query/")) {
      assert.strictEqual(init.headers["X-API-Key"], "lc-v2-key");
      return jsonResp({ success: true, found: 1, result: [{ source: { name: "Canva" } }] });
    }
    if (url.includes("api.xposedornot.com")) return jsonResp({}, 404);
    if (url.includes("cavalier.hudsonrock.com")) return jsonResp({ total_results: 0, stealers: [] });
    if (url.includes("api.proxynova.com")) return jsonResp({ lines: [] });
    if (url.includes("leakcheck.io/api/public")) return jsonResp({ success: false, error: "Not found" });
    return jsonResp({}, 404);
  },
  async ({ externalUrls }) => {
    const grpEmailBlocked = await runIdExposureInvestigation({
      env: makeEnv(),
      token: "test-bot-token",
      identities: { sender: { id: "111222333", name: "پدر", kind: "user" } },
      query: "secret.user@company.com",
      chatId: "-100555666",
      isPrivate: false,
      isGroup: true,
      callerIsOwner: true,
    });
    assert.strictEqual(grpEmailBlocked.action, "group_sensitive_blocked");

    const ssrfEnv = makeEnv({
      HIBP_API_KEY: "hibp-test-key",
      LEAKCHECK_API_KEY: "lc-v2-key",
      BREACH_API_URL: "http://127.0.0.1:9000/internal-admin",
    });
    const pvKeyed = await runIdExposureInvestigation({
      env: ssrfEnv,
      token: "test-bot-token",
      identities: { sender: { id: "111222333", name: "پدر", kind: "user" } },
      query: "owner@example.com",
      chatId: "111222333",
      isPrivate: true,
      callerIsOwner: true,
    });
    assert.ok(!externalUrls.some((e) => e.url.includes("127.0.0.1")), "SSRF guard must block loopback BREACH_API_URL");
    assert.ok(pvKeyed.checks.some((c) => c.key === "hibp" && c.status === "hit"), "Optional HIBP v3 key must activate when set");
    assert.ok(pvKeyed.checks.some((c) => c.key === "leakcheck_v2" && c.status === "hit"), "Optional LEAKCHECK_API_KEY v2 must activate when set");
    assert.strictEqual(pvKeyed.checks.find((c) => c.key === "custom_breach")?.status, "unavailable");
  },
);
console.log("✓ Group email/phone gate, SSRF guard on BREACH_API_URL & optional HIBP/LeakCheck-v2 keys verified!");

// 8. End-to-End Webhook + Callback + Group Policy + Userbot Integration
__resetIdentityStoresForTests();
await withMockFetch(
  async (url) => {
    if (url.startsWith("https://t.me/")) return htmlResp(`<html><head><meta name="robots" content="noindex"></head><body><div class="tgme_page_icon_user"></div></body></html>`);
    if (url.startsWith("https://lite.duckduckgo.com/lite/")) return htmlResp(`<html><body><form class="result-form"></form>No results found.</body></html>`);
    if (url.startsWith("https://web.archive.org/cdx/")) return jsonResp([]);
    if (url.includes("cavalier.hudsonrock.com")) return jsonResp({ total_results: 0, stealers: [] });
    if (url.includes("api.proxynova.com/comb")) return jsonResp({ lines: [] });
    if (url.includes("leakcheck.io/api/public")) return jsonResp({ success: false, error: "Not found" });
    if (url.includes("leaklens.org")) return jsonResp({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ isExposed: false, degraded: false }) }] } });
    if (url.includes("api.github.com")) return jsonResp({ items: [] }, 200);
    if (url.includes("keybase.io")) return jsonResp({ status: { code: 205 } });
    if (url.includes("hacker-news")) return jsonResp(null);
    if (url.includes("bsky.app")) return jsonResp({ error: "NotFound" }, 404);
    return jsonResp({}, 404);
  },
  async ({ tgCalls }) => {
    const env = makeEnv();
    const ctx = {
      _p: [],
      waitUntil(p) { this._p.push(Promise.resolve(p)); },
    };
    const sendWebhook = async (update) => {
      ctx._p = [];
      const req = new Request("https://sylvie.example.workers.dev/", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": "wh-sec-108",
        },
        body: JSON.stringify(update),
      });
      const res = await worker.fetch(req, env, ctx);
      await Promise.all(ctx._p);
      return res;
    };

    // 8a) Stranger in private chat -> blocked before any OSINT call
    const beforeCalls = tgCalls.length;
    await sendWebhook({
      update_id: 1,
      message: {
        message_id: 10,
        from: { id: 777000999, first_name: "Stranger" },
        chat: { id: 777000999, type: "private" },
        text: "/idcheck",
      },
    });
    const strangerMsgs = tgCalls.slice(beforeCalls).filter((c) => c.method === "sendMessage");
    assert.ok(strangerMsgs.some((m) => /دسترسی|پدر|مادر|مالک/.test(m.body.text || "")), "Stranger PV /idcheck must be gated by access.js");
    assert.ok(!strangerMsgs.some((m) => (m.body.text || "").includes("ممیزی امنیتی")), "Stranger must never receive exposure audit report");

    // 8b) Owner PV /idcheck -> sends progress message then edits into final report
    const pvStart = tgCalls.length;
    await sendWebhook({
      update_id: 2,
      message: {
        message_id: 11,
        from: { id: 111222333, first_name: "پدر", username: "father_dev" },
        chat: { id: 111222333, type: "private" },
        text: "/idcheck",
      },
    });
    const pvCalls = tgCalls.slice(pvStart);
    assert.ok(pvCalls.some((c) => c.method === "sendMessage" && (c.body.text || "").includes("در حال تحقیق")), "Bot API should post progress status first");
    const editedReport = pvCalls.find((c) => c.method === "editMessageText");
    assert.ok(editedReport && editedReport.body.text.includes("ممیزی امنیتی و بررسی افشای آیدی"), "Progress message must be edited into full audit report");
    assert.ok(editedReport.body.reply_markup?.inline_keyboard?.some((r) => r.some((b) => b.callback_data === "idcheck_hardening")));

    // 8c) Callback: idcheck_hardening
    const cbStart = tgCalls.length;
    await sendWebhook({
      update_id: 3,
      callback_query: {
        id: "cbq-1",
        from: { id: 111222333, first_name: "پدر" },
        message: { message_id: 902, chat: { id: 111222333, type: "private" }, text: "ممیزی امنیتی..." },
        data: "idcheck_hardening",
      },
    });
    const cbCalls = tgCalls.slice(cbStart);
    assert.ok(cbCalls.some((c) => c.method === "sendMessage" && c.body.text.includes("راهنمای فوری قفل‌کردن حریم خصوصی")), "idcheck_hardening callback must send Telegram hardening guide");

    // 8d) Callback: idcheck_run_id:999888777 tapped from /id card -> sends new reply message (preserves /id card)
    const runStart = tgCalls.length;
    await sendWebhook({
      update_id: 4,
      callback_query: {
        id: "cbq-2",
        from: { id: 111222333, first_name: "پدر" },
        message: { message_id: 77, chat: { id: 111222333, type: "private" }, text: "🆔 مشخصات تلگرام" },
        data: "idcheck_run_id:999888777",
      },
    });
    const runCalls = tgCalls.slice(runStart);
    assert.ok(runCalls.some((c) => c.method === "editMessageText" && c.body.text.includes("999888777")));

    // 8e) Check hardening guide text is strictly valid & <= 4096
    const guide = buildTelegramHardeningGuideHtml();
    assert.ok(guide.length <= 4096 && guide.includes("Forwarded Messages"));

    // 8f) Group Bot API with father present + reply-to guest -> masks & drops inline keyboard check + natural Persian trigger
    const grpStart = tgCalls.length;
    await sendWebhook({
      update_id: 5,
      message: {
        message_id: 21,
        from: { id: 111222333, first_name: "پدر", username: "father_dev" },
        chat: { id: -100777888, type: "supergroup", title: "گروه تست" },
        text: "سیلوی ببین آیدی 999888777 لو رفته یا نه؟",
      },
    });
    const grpCalls = tgCalls.slice(grpStart);
    assert.ok(grpCalls.some((c) => c.method === "editMessageText" && c.body.text.includes("999888777")), "Natural Persian intent in group must trigger /idcheck report");

    // 8g) Group direct email attempt -> blocked politely without leaking email in public group
    const grpEmailStart = tgCalls.length;
    await sendWebhook({
      update_id: 6,
      message: {
        message_id: 22,
        from: { id: 111222333, first_name: "پدر" },
        chat: { id: -100777888, type: "supergroup" },
        text: "/idcheck private@mail.com",
      },
    });
    const grpEmailCalls = tgCalls.slice(grpEmailStart);
    assert.ok(grpEmailCalls.some((c) => c.method === "editMessageText" && c.body.text.includes("بررسی مستقیم ایمیل یا شماره تلفن در گروه مجاز نیست")));

    // 8h) Userbot group path (via /agent/poll -> ubDispatch / executeIdExposureReply without inline markup)
    const ubEnv = makeEnv({ SYLVIE_AGENT_TOKEN: "ag-tok", SYLVIE_USERBOT_ENABLE: "1" });
    const ubReq = new Request("https://sylvie.example.workers.dev/agent/poll", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer ag-tok",
      },
      body: JSON.stringify({
        agentVersion: "1.40.0",
        userbotEvents: [{
          chatId: "-100999111",
          chatType: "supergroup",
          chatTitle: "گروه تست",
          msgId: 401,
          fromId: 111222333,
          fromName: "پدر",
          username: "father_dev",
          text: "/idcheck @amir_zarei",
        }],
      }),
    });
    ctx._p = [];
    const ubRes = await worker.fetch(ubReq, ubEnv, ctx);
    await Promise.all(ctx._p);
    assert.strictEqual(ubRes.status, 200);
    const queuedRaw = await ubEnv.SYLVIE_KV.get("sylvie:agent:queue");
    const queuedJobs = JSON.parse(queuedRaw || "[]");
    assert.ok(queuedJobs.some((j) => j.kind === "userbot_send" && String(j.text || "").includes("ممیزی امنیتی")), "Userbot group /idcheck must enqueue plain/HTML report cleanly");
  },
);
console.log("✓ End-to-end Webhook, Access Policy, Group Natural Intent, Userbot & Callback UX verified!");
console.log("🎉 ALL MULTI-SOURCE /idcheck TESTS PASSED!");
