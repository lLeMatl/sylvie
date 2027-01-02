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
  isExplicitDomainQuery,
  parsePasswordCheckQuery,
  maskEmailAddress,
  maskPhoneNumber,
  stripUnsafeCredentials,
  estimateTelegramIdEpoch,
  buildExposureAdvice,
  buildTelegramHardeningGuideHtml,
  runIdExposureInvestigation,
  __resetIdExposureStoresForTests,
} from "../worker/sylvie/id_exposure.js";
import {
  sha1Hex,
  sha256Hex,
  describePasswordShape,
  classifyEmailTraits,
  canonicalizeBreachName,
  dedupeBreachEntries,
  parseOpenPgpArmoredKey,
  extractPivotPlatformHandle,
  corroborateCrossPlatformProfiles,
  assessProfessionalExposureRisk,
  stripBreachNoise,
} from "../worker/sylvie/id_exposure_intel.js";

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
assert.strictEqual(TOOL_CATALOG.length, 84, "TOOL_CATALOG must remain at 84 (/readyconfig added Cycle 171) to preserve pipeline invariant");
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

// 9) Cycle 110 Pure Intelligence Helper Tests (crypto, password shape, email traits, breach dedupe, OpenPGP RFC9580, pivots, Noisy-OR, risk)
{
  __resetIdExposureStoresForTests();
  assert.strictEqual(await sha1Hex("password"), "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
  assert.strictEqual(await sha256Hex("hello"), "2CF24DBA5FB0A30E26E83B2AC5B9E29E1B161E5C1FA7425E73043362938B9824".toLowerCase());

  const weakShape = describePasswordShape("123456");
  const strongShape = describePasswordShape("X#9vL!2kQ$mP4zR8");
  assert.strictEqual(weakShape.weak, true);
  assert.strictEqual(strongShape.weak, false);
  assert.ok(!weakShape.label.includes("123456") && !strongShape.label.includes("X#9vL"), "describePasswordShape must NEVER retain raw passwords");

  const trGmail = classifyEmailTraits("Jane.Doe+tg2026@gmail.com");
  assert.strictEqual(trGmail.isFreeProvider, true);
  assert.strictEqual(trGmail.hasPlusAlias, true);
  assert.strictEqual(trGmail.baseEmail, "jane.doe@gmail.com");
  const trCorp = classifyEmailTraits("security@mycorp.io");
  assert.strictEqual(trCorp.isFreeProvider, false);
  assert.strictEqual(trCorp.isRoleAccount, true);
  const trDisp = classifyEmailTraits("tmp@mailinator.com");
  assert.strictEqual(trDisp.isDisposable, true);

  assert.strictEqual(canonicalizeBreachName("Adobe 2013").canonicalId, canonicalizeBreachName("adobe.com").canonicalId);
  const deduped = dedupeBreachEntries([
    { name: "Adobe 2013", date: "2013-10-04", source: "XposedOrNot", dataClasses: ["email"] },
    { name: "adobe.com", date: "2013-10-04", source: "HIBP", dataClasses: ["password"], passwordRisk: "EasyToCrack" },
    { name: "LinkedIn (2012)", date: "2012-06-05", source: "LeakCheck", dataClasses: ["email", "hash"] },
  ]);
  assert.strictEqual(deduped.length, 2);
  const adobeRow = deduped.find((b) => b.canonicalId === "adobe");
  assert.ok(adobeRow && adobeRow.corroborated && adobeRow.sources.includes("XposedOrNot") && adobeRow.sources.includes("HIBP"));

  // Build valid binary OpenPGP RFC 9580 tag-13 User ID packet inside ASCII armor
  const uidStr = "Alice Dev <alice.alt@example.org>";
  const uidBytes = new TextEncoder().encode(uidStr);
  const pkt = new Uint8Array([0xCD, uidBytes.length, ...uidBytes]); // new-format tag 13 (0xC0 | 13 = 0xCD)
  const armored = `-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n${Buffer.from(pkt).toString("base64")}\n=AAAA\n-----END PGP PUBLIC KEY BLOCK-----`;
  const pgpParsed = parseOpenPgpArmoredKey(armored, "alice@primary.io");
  assert.ok(pgpParsed && pgpParsed.names.includes("Alice Dev") && pgpParsed.secondaryEmails.includes("alice.alt@example.org"));

  assert.strictEqual(extractPivotPlatformHandle("https://github.com/octocat")?.handle, "octocat");
  assert.strictEqual(extractPivotPlatformHandle("https://github.com/settings"), null);
  assert.strictEqual(extractPivotPlatformHandle("https://dev.to/janedoe")?.platform, "devto");
  assert.strictEqual(extractPivotPlatformHandle("https://bsky.app/profile/alice.bsky.social")?.platform, "bluesky");
  assert.strictEqual(extractPivotPlatformHandle("https://www.npmjs.com/~pkgauthor")?.platform, "npm");

  const corr = corroborateCrossPlatformProfiles(
    [
      { key: "github_username", status: "hit", handle: "alicedev", displayName: "Alice Dev", outboundLinks: ["https://alicedev.io"], linkedFromPrimaryBio: true },
      { key: "keybase", status: "hit", verifiedByOAuthOrProof: false },
    ],
    { names: ["Alice Dev"], urls: ["https://alicedev.io"], handles: ["alicedev"] },
  );
  assert.ok(Array.isArray(corr) && corr.length === 2);
  assert.strictEqual(corr[0].corroborationTier, "confirmed");
  assert.ok(corr[0].corroborationScore >= 0.84);
  assert.strictEqual(corr[1].corroborationTier, "candidate");
  assert.ok(corr[1].corroborationScore < 0.5);

  const stealerRisk = assessProfessionalExposureRisk({
    hasInfostealer: true,
    stealerCount: 1,
    dedupedBreaches: [],
    checks: [{ category: "stealer", status: "hit" }, { category: "breach", status: "clean" }],
  });
  assert.ok(stealerRisk.riskScore >= 76 && stealerRisk.verdictTier === "critical");
}
console.log("✓ Cycle 110 pure OSINT intelligence helpers (SHA/PGP/dedupe/pivots/Noisy-OR/risk) verified!");

// 10) Cycle 110 k-Anonymity Password Check (pass: & sha1: prefix) + Group Gate
await withMockFetch(
  async (url, init) => {
    if (url.startsWith("https://api.pwnedpasswords.com/range/")) {
      const prefix = url.split("/").pop();
      assert.strictEqual(init?.headers?.["Add-Padding"], "true", "Pwned Passwords MUST send Add-Padding: true");
      if (prefix === "5BAA6") {
        // SHA1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
        return new Response("00000000000000000000000000000000000:0\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493\n", { status: 200 });
      }
      return new Response("FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:0\n", { status: 200 });
    }
    return jsonResp({}, 404);
  },
  async ({ externalUrls }) => {
    __resetIdExposureStoresForTests();
    assert.strictEqual(parsePasswordCheckQuery("pass:password")?.mode, "raw");
    assert.strictEqual(parsePasswordCheckQuery("sha1:5baa6")?.hex, "5BAA6");

    const env = makeEnv();
    const resPw = await runIdExposureInvestigation({
      env,
      token: env.TELEGRAM_BOT_TOKEN,
      identities: { users: [], chats: [], selfUser: { id: "111222333", name: "پدر" } },
      query: "pass:password",
      chatId: "111222333",
      isPrivate: true,
      isGroup: false,
      callerIsOwner: true,
    });
    assert.strictEqual(resPw.action, "completed");
    assert.ok(resPw.hitsCount >= 1 && resPw.riskScore >= 35, "Pwned password hit must be detected");
    assert.ok(resPw.html.includes("3,861,493") && !resPw.html.includes("5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8"));
    assert.ok(externalUrls.every((e) => !e.url.includes("password123") && e.url.endsWith("/range/5BAA6")), "k-anonymity only transmits 5-hex prefix");

    const resGrpBlock = await runIdExposureInvestigation({
      env,
      token: env.TELEGRAM_BOT_TOKEN,
      identities: { users: [], chats: [], selfUser: { id: "111222333", name: "پدر" } },
      query: "pass:secret123",
      chatId: "-100777",
      isPrivate: false,
      isGroup: true,
      callerIsOwner: true,
    });
    assert.strictEqual(resGrpBlock.action, "group_sensitive_blocked");
  },
);
console.log("✓ Cycle 110 k-Anonymity Pwned Passwords (Add-Padding: true) & group password block verified!");

// 11) Multi-Hop Bio Pivot + Gravatar v3 + OpenPGP VKS + GitHub 422 semantics + psbdmp + LeakCheck Guards + Domain & Phone modes
await withMockFetch(
  async (url) => {
    // Multi-hop bio pivot target @pivotuser -> links to https://github.com/realdev
    if (url === "https://t.me/pivotuser") {
      return htmlResp('<meta property="og:title" content="Pivot User"><meta property="og:description" content="My code: https://github.com/realdev">');
    }
    if (url === "https://t.me/s/pivotuser") return htmlResp("<html></html>", 200);
    if (url === "https://api.github.com/users/pivotuser") return jsonResp({ message: "Not Found" }, 404);
    if (url === "https://api.github.com/search/commits?q=author%3Apivotuser&per_page=30&sort=author-date") {
      return jsonResp({ message: "Validation Failed", errors: [{ message: "Search text is required" }] }, 422);
    }
    if (url === "https://api.github.com/users/realdev") {
      return jsonResp({ login: "realdev", name: "Real Dev", html_url: "https://github.com/realdev", bio: "tg: @pivotuser" });
    }
    if (url === "https://api.github.com/search/commits?q=author%3Arealdev&per_page=30&sort=author-date") {
      return jsonResp({ items: [{ commit: { author: { email: "leaked.dev@customcorp.io" } } }] });
    }
    if (url.startsWith("https://api.gravatar.com/v3/profiles/")) {
      return jsonResp({ display_name: "Real Dev", profile_url: "https://gravatar.com/realdev", verified_accounts: [{ service_label: "GitHub", url: "https://github.com/realdev" }] });
    }
    if (url.startsWith("https://keys.openpgp.org/vks/v1/by-email/")) {
      const uidBytes = new TextEncoder().encode("Real Dev <backup@customcorp.io>");
      const pkt = new Uint8Array([0xCD, uidBytes.length, ...uidBytes]);
      return new Response(`-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n${Buffer.from(pkt).toString("base64")}\n-----END PGP PUBLIC KEY BLOCK-----`, { status: 200 });
    }
    if (url.startsWith("https://psbdmp.ws/api/v3/search/")) {
      return jsonResp([{ id: "xyz123", time: "2026-05-01" }]);
    }
    if (url === "https://api.xposedornot.com/v1/breaches") {
      return jsonResp({ exposedBreaches: [{ breachID: "AcmeCorp", domain: "acmecorp.com", exposedData: ["Emails", "Passwords"] }] });
    }
    if (url.startsWith("https://api.xposedornot.com/v1/breach-analytics")) {
      return jsonResp({ ExposedBreaches: { breaches_details: [{ breach: "AcmeCorp", xposed_date: "2025-11", xposed_data: "Emails;Passwords", password_risk: "plaintext" }] }, PastesSummary: { cnt: 2 } });
    }
    // Domain & Phone probes
    if (url.includes("search-by-domain?domain=example.com")) {
      return jsonResp({ total: 3, data: { employees_urls: ["a", "b"], clients_urls: ["c"] } });
    }
    if (url.includes("search-by-username?username=%2B989121234567")) {
      return jsonResp({ total_results: 1, stealers: [{ malware_family: "Lumma", date_infected: "2026-04-02" }] });
    }
    if (url === "https://leaklens.org/api/mcp") {
      return jsonResp({ result: { content: [{ text: JSON.stringify({ isExposed: true, exposedCount: 1, results: [{ database: "PhoneIndex" }] }) }] } });
    }
    if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
      if (url.includes("type=MX")) return jsonResp({ Answer: [{ data: "10 mx.example.com" }] });
      return jsonResp({ Answer: [] }); // missing SPF & DMARC
    }
    if (url.startsWith("https://crt.sh/")) {
      return jsonResp([{ name_value: "vpn.example.com\nadmin@example.com" }]);
    }
    if (url.startsWith("https://api.certspotter.com/")) {
      return jsonResp([{ dns_names: ["api.example.com"] }]);
    }
    if (url.startsWith("https://leakcheck.io/api/public")) {
      if (url.includes("check=abcdef0123456789abcdef01")) throw new Error("LeakCheck must NEVER be called for 24-64 hex hash-like username!");
      return jsonResp({ success: false, error: "Not found" });
    }
    if (url.startsWith("https://api.proxynova.com/comb")) return jsonResp({ lines: [] });
    if (url.startsWith("https://cavalier.hudsonrock.com/")) return jsonResp({ total_results: 0, stealers: [] });
    if (url.startsWith("https://web.archive.org/cdx/")) return jsonResp([["timestamp", "original", "statuscode"]]);
    if (url.startsWith("https://api.github.com/search/commits?q=author-email")) return jsonResp({ items: [] });
    if (url.startsWith("https://registry.npmjs.org/")) return jsonResp({ objects: [] });
    return jsonResp({}, 404);
  },
  async () => {
    __resetIdExposureStoresForTests();
    const env = makeEnv();
    const pivotRes = await runIdExposureInvestigation({
      env,
      token: env.TELEGRAM_BOT_TOKEN,
      identities: { users: [], chats: [], selfUser: { id: "111222333", name: "پدر" } },
      query: "@pivotuser",
      chatId: "111222333",
      isPrivate: true,
      isGroup: false,
      callerIsOwner: true,
    });
    assert.strictEqual(pivotRes.action, "completed");
    assert.ok(pivotRes.checks.some((c) => c.key === "github_bio_pivot" && c.status === "hit"), "Must pivot from t.me bio link to github.com/realdev");
    assert.ok(pivotRes.checks.some((c) => c.key === "gravatar" && c.status === "hit"), "Must probe Gravatar SHA-256 on pivoted commit email");
    assert.ok(pivotRes.checks.some((c) => c.key === "openpgp" && c.status === "hit"), "Must parse OpenPGP VKS secondary email");
    assert.ok(pivotRes.checks.some((c) => c.key === "psbdmp" && c.status === "hit"), "Must probe psbdmp.ws on pivoted email");
    assert.ok(pivotRes.dedupedBreaches.some((b) => b.canonicalId === "acmecorp"), "Must detect XON breach on pivoted email");

    // GitHub 422 "Search text is required" must NOT mark github_username as unavailable when user 404 -> must be clean
    const ghPrimary = pivotRes.checks.find((c) => c.key === "github_username");
    assert.strictEqual(ghPrimary?.status, "clean");

    // Hex 24-char username LeakCheck guard test (valid TG username starting with letter, treated as hash by LeakCheck -> guarded)
    const hexURes = await runIdExposureInvestigation({
      env,
      token: env.TELEGRAM_BOT_TOKEN,
      identities: { users: [], chats: [], selfUser: { id: "111222333", name: "پدر" } },
      query: "@abcdef0123456789abcdef01",
      chatId: "111222333",
      isPrivate: true,
      isGroup: false,
      callerIsOwner: true,
    });
    const lcHexCheck = hexURes.checks.find((c) => c.key === "leakcheck_username");
    assert.strictEqual(lcHexCheck?.status, "unavailable");

    // Domain mode
    assert.strictEqual(isExplicitDomainQuery("example.com"), true);
    const domRes = await runIdExposureInvestigation({
      env,
      token: env.TELEGRAM_BOT_TOKEN,
      identities: { users: [], chats: [], selfUser: { id: "111222333", name: "پدر" } },
      query: "example.com",
      chatId: "111222333",
      isPrivate: true,
      isGroup: false,
      callerIsOwner: true,
    });
    assert.strictEqual(domRes.target.kind, "domain");
    assert.ok(domRes.checks.some((c) => c.key === "hudsonrock_domain" && c.status === "hit"));
    assert.ok(domRes.checks.some((c) => c.key === "domain_dns" && c.domainMissingDmarcOrSpf));
    assert.ok(domRes.checks.some((c) => c.key === "ct_logs" && c.status === "hit"));
    assert.ok(domRes.riskScore >= 76, "Domain with Hudson Rock infostealer must enforce floor >=76");

    // International phone mode in PV vs blocked in group
    assert.strictEqual(maskPhoneNumber("+989121234567"), "+989***567");
    const phoneRes = await runIdExposureInvestigation({
      env,
      token: env.TELEGRAM_BOT_TOKEN,
      identities: { users: [], chats: [], selfUser: { id: "111222333", name: "پدر" } },
      query: "+989121234567",
      chatId: "111222333",
      isPrivate: true,
      isGroup: false,
      callerIsOwner: true,
    });
    assert.strictEqual(phoneRes.target.kind, "phone");
    assert.ok(phoneRes.html.includes("+989***567") && !phoneRes.html.includes("9121234567"));
    assert.ok(phoneRes.checks.some((c) => c.key === "hudsonrock_phone" && c.status === "hit"));
    assert.ok(phoneRes.checks.some((c) => c.key === "leaklens_phone" && c.status === "hit"));
  },
);
console.log("✓ Cycle 110 multi-hop bio pivot, Gravatar v3, OpenPGP VKS, 422 clean, LeakCheck guard, domain & phone modes verified!");

// 12) Cache Hit, `refresh` Bypass, Cloudflare Challenge Guard & E2E Callbacks (`idcheck_ev_`, `idcheck_fresh_`, `idcheck_deep_`)
{
  let hrFetchCount = 0;
  let tmeFetchCount = 0;
  await withMockFetch(
    async (url) => {
      if (url === "https://t.me/cacheuser") {
        tmeFetchCount += 1;
        return htmlResp('<meta property="og:title" content="Cache User"><meta property="og:description" content="Just a bio">');
      }
      if (url.startsWith("https://lite.duckduckgo.com/")) {
        return htmlResp("<html><title>Attention Required! | Cloudflare</title><div>cf-browser-verification</div></html>", 200);
      }
      if (url.startsWith("https://www.bing.com/")) {
        return htmlResp("<html><div>Please complete the captcha</div></html>", 200);
      }
      if (url.startsWith("https://cavalier.hudsonrock.com/")) {
        hrFetchCount += 1;
        return jsonResp({ total_results: 0, stealers: [] });
      }
      if (url.startsWith("https://api.proxynova.com/comb")) return jsonResp({ lines: [] });
      if (url.startsWith("https://leakcheck.io/api/public")) return jsonResp({ success: false, error: "Not found" });
      if (url === "https://leaklens.org/api/mcp") return jsonResp({ result: { content: [{ text: JSON.stringify({ isExposed: false }) }] } });
      if (url.startsWith("https://web.archive.org/cdx/")) return jsonResp([["timestamp", "original", "statuscode"]]);
      if (url.startsWith("https://api.github.com/")) return jsonResp({ message: "Not Found" }, 404);
      return jsonResp({}, 404);
    },
    async ({ tgCalls }) => {
      __resetIdExposureStoresForTests();
      const env = makeEnv();
      const ctx = { _p: [], waitUntil(p) { this._p.push(Promise.resolve(p)); } };
      const sendWebhook = async (update) => {
        ctx._p = [];
        const req = new Request("https://sylvie.example.workers.dev/", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": "wh-sec-108" },
          body: JSON.stringify(update),
        });
        const res = await worker.fetch(req, env, ctx);
        await Promise.all(ctx._p);
        return res;
      };
      // Seed fresh VPS agent heartbeat so Deep Scan button & queue work
      await env.SYLVIE_KV.put("sylvie:agent:heartbeat", JSON.stringify({ ts: Date.now(), version: "1.41.0" }));

      const res1 = await runIdExposureInvestigation({
        env,
        token: env.TELEGRAM_BOT_TOKEN,
        identities: { users: [], chats: [], selfUser: { id: "111222333", name: "پدر" } },
        query: "@cacheuser",
        chatId: "111222333",
        isPrivate: true,
        callerIsOwner: true,
      });
      assert.strictEqual(hrFetchCount, 1);
      assert.strictEqual(tmeFetchCount, 2); // 1 resolveTargetIdentity + 1 inspectPublicTmeProfile
      // Cloudflare challenge page must be treated as unavailable, NOT fake clean
      const webSurf = res1.checks.find((c) => c.key === "web_username_surface");
      assert.strictEqual(webSurf?.status, "unavailable");

      // Second run must hit cache (0 new HudsonRock & 0 new inspectPublicTmeProfile calls)
      await runIdExposureInvestigation({
        env,
        token: env.TELEGRAM_BOT_TOKEN,
        identities: { users: [], chats: [], selfUser: { id: "111222333", name: "پدر" } },
        query: "@cacheuser",
        chatId: "111222333",
        isPrivate: true,
        callerIsOwner: true,
      });
      assert.strictEqual(hrFetchCount, 1, "Second lookup within TTL must use cache for Hudson Rock");
      assert.strictEqual(tmeFetchCount, 3, "inspectPublicTmeProfile must read t.me from cache on second run");

      // Third run with `refresh` flag must bypass cache
      await runIdExposureInvestigation({
        env,
        token: env.TELEGRAM_BOT_TOKEN,
        identities: { users: [], chats: [], selfUser: { id: "111222333", name: "پدر" } },
        query: "@cacheuser refresh",
        chatId: "111222333",
        isPrivate: true,
        callerIsOwner: true,
      });
      assert.strictEqual(hrFetchCount, 2, "`refresh` flag must bypass cache");
      assert.strictEqual(tmeFetchCount, 5, "`refresh` flag must bypass t.me cache too");

      // Interactive E2E webhooks: /idcheck @cacheuser -> idcheck_ev_ -> idcheck_deep_
      const s0 = tgCalls.length;
      await sendWebhook({
        update_id: 201,
        message: { message_id: 301, from: { id: 111222333, first_name: "پدر" }, chat: { id: 111222333, type: "private" }, text: "/idcheck @cacheuser" },
      });
      const edited = tgCalls.slice(s0).find((c) => c.method === "editMessageText");
      assert.ok(edited && edited.body.reply_markup?.inline_keyboard);
      const flatBtns = edited.body.reply_markup.inline_keyboard.flat();
      const evBtn = flatBtns.find((b) => String(b.callback_data || "").startsWith("idcheck_ev_"));
      const freshBtn = flatBtns.find((b) => String(b.callback_data || "").startsWith("idcheck_fresh_"));
      const deepBtn = flatBtns.find((b) => String(b.callback_data || "").startsWith("idcheck_deep_"));
      assert.ok(evBtn && freshBtn && deepBtn, "PV card with live VPS must expose evidence, fresh, and deep-scan buttons");

      const s1 = tgCalls.length;
      await sendWebhook({
        update_id: 202,
        callback_query: { id: "cb-ev", from: { id: 111222333, first_name: "پدر" }, message: { message_id: 302, chat: { id: 111222333, type: "private" } }, data: evBtn.callback_data },
      });
      assert.ok(tgCalls.slice(s1).some((c) => c.method === "sendMessage" && c.body.text.includes("ماتریس کامل شواهد")));

      const s2 = tgCalls.length;
      await sendWebhook({
        update_id: 203,
        callback_query: { id: "cb-deep", from: { id: 111222333, first_name: "پدر" }, message: { message_id: 302, chat: { id: 111222333, type: "private" } }, data: deepBtn.callback_data },
      });
      assert.ok(tgCalls.slice(s2).some((c) => c.method === "sendMessage" && c.body.text.includes("اسکن عمیق VPS در صف قرار گرفت")));
      const qAfter = JSON.parse(await env.SYLVIE_KV.get("sylvie:agent:queue") || "[]");
      assert.ok(qAfter.some((j) => j.kind === "idcheck_deep" && j.username === "cacheuser"));

      // Natural domain intent
      const natDom = detectNaturalCommandIntent("ببین دامنه example.com لو رفته؟");
      assert.strictEqual(natDom?.command, "/idcheck");
      assert.strictEqual(natDom?.args, "example.com");
      assert.strictEqual(detectNaturalCommandIntent("دامنه چیه؟"), null);
    },
  );
}
console.log("✓ Cycle 110 cache, anti-bot challenge detection, `refresh`, interactive evidence/deep callbacks & natural domain intent verified!");
// Cycle 120 (ReDoS triage): a long run of separators must not be quadratic,
// and normal breach-name cleanup must be unchanged.
{
  const t0 = Date.now();
  const out = stripBreachNoise("-".repeat(32000) + "x");
  const ms = Date.now() - t0;
  if (ms > 250) throw new Error("stripBreachNoise too slow on adversarial input: " + ms + "ms");
  if (typeof out !== "string") throw new Error("stripBreachNoise must return a string");
  if (stripBreachNoise("Adobe (2013)") !== "Adobe") throw new Error("year suffix stripping regressed: " + stripBreachNoise("Adobe (2013)"));
  console.log("✓ breach-name regex bounded (32 KB in " + ms + "ms) and year stripping unchanged!");
}
console.log("🎉 ALL MULTI-SOURCE /idcheck TESTS PASSED!");
