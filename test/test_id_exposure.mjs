import assert from "assert";
import worker from "../worker/index.js";
import {
  buildBotCommands,
  buildHelpText,
  detectNaturalCommandIntent,
  TOOL_CATALOG,
} from "../worker/skills.js";
import {
  buildIdActionKeyboard,
  parseIdCommandQuery,
  __resetIdentityStoresForTests,
} from "../worker/sylvie/identity.js";
import {
  analyzeIdExposure,
  estimateTelegramAccountAge,
  maskEmail,
  maskPhone,
  parseAndVerifyWebMentions,
  redactSensitiveText,
  __resetIdExposureCacheForTests,
} from "../worker/sylvie/id_exposure.js";

console.log("--- Running Telegram ID Exposure & Security Advisor Tests ---");

function assertBalancedTelegramHtml(html, contextLabel) {
  for (const tag of ["blockquote", "b", "i", "code"]) {
    const opens = (String(html).match(new RegExp(`<${tag}(?:\\s+[^>]*)?>`, "g")) || []).length;
    const closes = (String(html).match(new RegExp(`</${tag}>`, "g")) || []).length;
    assert.strictEqual(opens, closes, `${contextLabel}: unbalanced <${tag}> tags (${opens} open vs ${closes} close)`);
  }
}

// 1. Catalog / Help / BotCommands parity preserved
assert.strictEqual(TOOL_CATALOG.length, 82, "TOOL_CATALOG must remain strictly 82 entries");
const helpHtml = buildHelpText();
assert.ok(helpHtml.includes("/idcheck"), "/help includes /idcheck");
assert.ok(helpHtml.length <= 4096, `/help length (${helpHtml.length}) fits Telegram 4096 limit`);
const cmdsFa = buildBotCommands("fa");
assert.ok(cmdsFa.some((c) => c.command === "idcheck"), "native bot menu includes idcheck");
assert.ok(cmdsFa.length <= 100, `bot commands (${cmdsFa.length}) fits Telegram 100 cap`);
console.log("✓ Catalog parity (82), /help (<4096), and bot commands (<=100) verified!");

// 2. Account creation era estimation (56-point interpolation + scraper window)
{
  const early = estimateTelegramAccountAge("2768409");
  assert.strictEqual(early.valid, true);
  assert.strictEqual(early.estimatedYm, "2013-11");
  assert.strictEqual(early.scraperEraRisk, true);
  assert.strictEqual(early.legacyShortId, true);

  const mid = estimateTelegramAccountAge("805158066");
  assert.strictEqual(mid.estimatedYm, "2019-07");
  assert.strictEqual(mid.scraperEraRisk, true);

  const modern = estimateTelegramAccountAge("7095000000");
  assert.strictEqual(modern.estimatedYm, "2024-05");
  assert.strictEqual(modern.scraperEraRisk, false);
  assert.strictEqual(modern.legacyShortId, false);
  assert.ok(modern.estimatedPersian.length > 0);

  const chan = estimateTelegramAccountAge("-1001987654321");
  assert.strictEqual(chan.valid, true);
  assert.strictEqual(chan.isGroupOrChannel, true);

  assert.strictEqual(estimateTelegramAccountAge("not_an_id").valid, false);
  assert.strictEqual(estimateTelegramAccountAge("0").valid, false);
}
console.log("✓ Creation-era interpolation, Persian solar format & 2013-2021 scraper window verified!");

// 3. PII masking & untrusted snippet sanitization
{
  assert.strictEqual(maskPhone("+989123456789"), "+9891******89");
  assert.strictEqual(maskEmail("ali.rezaei@example.com"), "a***i@e***.com");
  const clean = redactSensitiveText(
    "<script>alert(1)</script> contact ali@corp.org tel +989123334455 ip 198.51.100.77 password=MySecretValue api_key=XYZ987",
    300,
  );
  assert.ok(!clean.includes("<script>"), "HTML tags stripped");
  assert.ok(!clean.includes("ali@corp.org"), "raw email masked");
  assert.ok(!clean.includes("9123334455"), "raw phone masked");
  assert.ok(!clean.includes("198.51.100.77"), "IP redacted");
  assert.ok(!clean.includes("MySecretValue"), "password redacted");
  assert.ok(!clean.includes("XYZ987"), "api_key query param scrubbed");
}
console.log("✓ PII masking & untrusted text sanitization verified!");

// 4. Web mention parser across DDG Lite, Bing HTML & Markdown + false-positive rejection
{
  // True positives across all 3 real formats
  const ddgMd = "• Telegram Dump List — user_id 88881111 exposed in paste (https://paste.example.org/item1)";
  const bingMd = "Telegram Leak Index — t.me channel dump user 88881111\nhttps://osint.example.net/tg-leak";
  const mdLink = "[Exposed Telegram User 88881111](https://breach.example.org/p/1) — telegram breach list";
  const chanBing = "Exposed Channel — t.me/c/9876543210 archived database\nhttps://archive.example.org/ch";

  assert.strictEqual(parseAndVerifyWebMentions(ddgMd, "88881111").length, 1);
  assert.strictEqual(parseAndVerifyWebMentions(bingMd, "88881111").length, 1);
  assert.strictEqual(parseAndVerifyWebMentions(mdLink, "88881111").length, 1);
  assert.strictEqual(parseAndVerifyWebMentions(chanBing, "-1009876543210").length, 1);

  // False positives MUST be rejected
  const partialDigits = "• Random Order — Invoice #99888811110 paid on telegram (https://shop.example.com/1)";
  const noContext = "• Math Number — Prime analysis of 88881111 (https://math.example.edu/88881111)";
  const officialDocs = "• Bot API Docs — Telegram user id 88881111 example (https://core.telegram.org/bots/api)";
  assert.strictEqual(parseAndVerifyWebMentions(partialDigits, "88881111").length, 0, "substring ID match rejected");
  assert.strictEqual(parseAndVerifyWebMentions(noContext, "88881111").length, 0, "non-Telegram/leak context rejected");
  assert.strictEqual(parseAndVerifyWebMentions(officialDocs, "88881111").length, 0, "official Telegram docs noise rejected");
}
console.log("✓ Multi-format Web/OSINT parser + strict false-positive rejection verified!");

// 5. Privacy mode blocks ALL outbound fetches cleanly
{
  __resetIdExposureCacheForTests();
  const prevFetch = globalThis.fetch;
  let outboundCalls = 0;
  globalThis.fetch = async () => {
    outboundCalls += 1;
    return new Response("unexpected", { status: 500 });
  };
  try {
    const res = await analyzeIdExposure({
      env: { SYLVIE_PRIVACY_MODE: "1" },
      targetId: "805158066",
      username: "test_user",
      isPrivate: true,
      callerIsOwner: true,
      searchWebFn: async () => {
        outboundCalls += 1;
        return null;
      },
    });
    assert.strictEqual(outboundCalls, 0, "SYLVIE_PRIVACY_MODE=1 must trigger ZERO outbound fetches");
    assert.strictEqual(res.action, "privacy_offline");
    assert.ok(res.html.includes("2019-07"));
    assert.ok(res.html.includes("۲۰۱۳–۲۰۲۱") || res.html.includes("۲۰۱۳"));
    assertBalancedTelegramHtml(res.html, "privacy_offline");
  } finally {
    globalThis.fetch = prevFetch;
  }
}
console.log("✓ SYLVIE_PRIVACY_MODE=1 offline audit + zero outbound requests verified!");

// 6. Full multi-lane exposure match, PII redaction, Infostealer triage, & group/owner isolation
{
  __resetIdExposureCacheForTests();
  const prevFetch = globalThis.fetch;
  const fetchedUrls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    fetchedUrls.push({ url: u, headers: init.headers || {}, body: init.body || "" });
    if (u.startsWith("https://api.cas.chat/check")) {
      return new Response(JSON.stringify({ ok: true, result: { offenses: 2, time_added: "2024-03-11T10:00:00Z" } }), { status: 200 });
    }
    if (u.startsWith("https://api.lols.bot/account")) {
      return new Response(JSON.stringify({ ok: true, banned: false, scammer: true, offenses: 1 }), { status: 200 });
    }
    if (u.startsWith("https://cavalier.hudsonrock.com/")) {
      return new Response(JSON.stringify({
        total_results: 1,
        stealers: [{ malware_family: "LummaC2", date_infected: "2025-01-12", computer_name: "VICTIM-PC-SECRET" }],
      }), { status: 200 });
    }
    if (u === "https://leaklens.org/api/mcp") {
      return new Response(JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [{
            type: "text",
            text: JSON.stringify({ isExposed: false, degraded: true }),
          }],
        },
      }), { status: 200 });
    }
    if (u.startsWith("https://api.proxynova.com/comb")) {
      return new Response(JSON.stringify({
        count: 2,
        lines: ["alice_sec@example.org:SuperSecretPass999!", "otheruser:ignored"],
      }), { status: 200 });
    }
    if (u.startsWith("https://keybase.io/")) {
      return new Response(JSON.stringify({
        status: { code: 0 },
        them: { proofs_summary: { all: [{ state: 1, proof_type: "github", nametag: "alice-dev" }] } },
      }), { status: 200 });
    }
    if (u === "https://leakosintapi.com/") {
      return new Response(JSON.stringify({
        List: {
          "Telegram_Iran_Dump": {
            Data: [{ id: "805158066", phone: "+989121112233", email: "secret.user@domain.ir", password: "RawPasswordLeaked" }],
          },
        },
      }), { status: 200 });
    }
    if (u.startsWith("https://breach-proxy.example.net/check")) {
      return new Response(JSON.stringify({
        found: true,
        sources: ["ExampleDump 2023"],
        fields: ["phone", "telegram_id"],
      }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };

  try {
    // 6a. Owner PV full scan (including deep owner-only lanes + bio PII check)
    const ownerRes = await analyzeIdExposure({
      env: {
        LEAKOSINT_API_KEY: "owner-leakosint-secret",
        BREACH_API_URL: "https://breach-proxy.example.net/check",
        BREACH_API_KEY: "header-only-breach-key",
      },
      targetId: "805158066",
      username: "alice_sec",
      targetName: "Alice",
      profile: { bio: "Call +989129998877 or email bio.leak@test.org", dcId: 4 },
      isPrivate: true,
      callerIsOwner: true,
      searchWebFn: async () => "• Telegram Leak — user_id 805158066 dump (https://paste.example.org/x)",
    });

    assert.strictEqual(ownerRes.action, "exposed");
    assert.ok(ownerRes.hitsCount >= 7, `expected >=7 hits across CAS, LOLS, web, HudsonRock, ProxyNova, Keybase, LeakOSINT, BreachAPI, Profile; got ${ownerRes.hitsCount}`);
    // LeakLens degraded=true & isExposed=false MUST be "unavailable", never counted in assessedCount!
    const leakLensLane = ownerRes.lanes.find((l) => l.key === "leaklens");
    assert.strictEqual(leakLensLane?.status, "unavailable", "LeakLens degraded=true must stay unavailable, never clean");
    // Raw leaked secrets/passwords/phones/emails/hostnames MUST NEVER appear!
    for (const leakedSecret of ["SuperSecretPass999!", "RawPasswordLeaked", "VICTIM-PC-SECRET", "989121112233", "secret.user@domain.ir", "989129998877", "bio.leak@test.org", "header-only-breach-key"]) {
      assert.ok(!ownerRes.html.includes(leakedSecret), `rendered HTML MUST redact raw secret/PII: ${leakedSecret}`);
    }
    assert.ok(ownerRes.html.includes("اسکن ضدبدافزار") && ownerRes.html.includes("Terminate All Other Sessions"), "infostealer hit must recommend malware scan BEFORE session/password reset");
    assert.ok(ownerRes.html.includes("حذف شماره/ایمیل از Bio"), "bio PII exposure must trigger removal guidance");
    assert.ok(ownerRes.html.includes("DC 4"), "infrastructure DC shown when available");
    assertBalancedTelegramHtml(ownerRes.html, "owner_pv_full");

    // Verify header-based auth on BREACH_API_URL (never API key in URL query!)
    const breachCall = fetchedUrls.find((c) => c.url.startsWith("https://breach-proxy.example.net/check"));
    assert.ok(breachCall, "BREACH_API_URL was queried");
    assert.ok(!breachCall.url.includes("header-only-breach-key"), "API key MUST NOT appear in URL");
    assert.strictEqual(breachCall.headers["X-API-Key"], "header-only-breach-key", "API key sent via header");

    // 6b. Group guest call MUST NOT invoke HudsonRock, LeakLens, ProxyNova, Keybase, or owner deep APIs!
    __resetIdExposureCacheForTests();
    fetchedUrls.length = 0;
    const grpRes = await analyzeIdExposure({
      env: {
        LEAKOSINT_API_KEY: "owner-leakosint-secret",
        BREACH_API_URL: "https://breach-proxy.example.net/check",
        BREACH_API_KEY: "header-only-breach-key",
      },
      targetId: "805158066",
      username: "alice_sec",
      isPrivate: false,
      callerIsOwner: false,
      searchWebFn: async () => null,
    });
    assert.ok(!fetchedUrls.some((c) => /hudsonrock|leaklens|proxynova|keybase|leakosint|breach-proxy/.test(c.url)), "group guest MUST NOT call username-pivot or owner deep breach APIs");
    assert.strictEqual(grpRes.lanes.some((l) => l.key === "cas"), true);
    assert.strictEqual(grpRes.lanes.some((l) => l.key === "lols"), true);

    // 6c. SSRF guard blocks loopback / metadata BREACH_API_URL cleanly
    __resetIdExposureCacheForTests();
    fetchedUrls.length = 0;
    const ssrfRes = await analyzeIdExposure({
      env: { BREACH_API_URL: "https://127.0.0.1/steal", BREACH_API_KEY: "k" },
      targetId: "805158066",
      isPrivate: true,
      callerIsOwner: true,
      searchWebFn: async () => null,
    });
    assert.ok(!fetchedUrls.some((c) => c.url.includes("127.0.0.1")), "SSRF guard must block loopback BREACH_API_URL");
    assert.strictEqual(ssrfRes.lanes.find((l) => l.key === "breach_api")?.status, "unavailable");

    // 6d. Username-only audit mode in Private Chat when Bot API cannot map @personal_user -> ID
    __resetIdExposureCacheForTests();
    const unameOnly = await analyzeIdExposure({
      env: {},
      targetId: null,
      username: "alice_sec",
      isPrivate: true,
      callerIsOwner: true,
      searchWebFn: async () => null,
    });
    assert.strictEqual(unameOnly.ok, true);
    assert.strictEqual(unameOnly.usernameOnlyMode, true);
    assert.strictEqual(unameOnly.action, "exposed");
    assert.ok(unameOnly.inlineKeyboard.inline_keyboard[0].some((b) => b.callback_data === "id_leak_user:alice_sec"));
    assertBalancedTelegramHtml(unameOnly.html, "username_only");

    // 6e. Malformed BREACH_API_KEY_HEADER falls back cleanly to X-API-Key & LeakLens SSE parses cleanly
    __resetIdExposureCacheForTests();
    fetchedUrls.length = 0;
    const prevLeakLens = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      if (String(url) === "https://leaklens.org/api/mcp") {
        const sse = `event: message\ndata: ${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { content: [{ type: "text", text: JSON.stringify({ isExposed: true, degraded: false, results: [{ breach: "SSEBreach2024", date: "2024-05" }] }) }] },
        })}\n\n`;
        return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      return prevLeakLens(url, init);
    };
    const sseAndHdrRes = await analyzeIdExposure({
      env: {
        BREACH_API_URL: "https://breach-proxy.example.net/check",
        BREACH_API_KEY: "header-only-breach-key",
        BREACH_API_KEY_HEADER: "Bad\r\nHeader: x",
      },
      targetId: "805158066",
      username: "alice_sec",
      isPrivate: true,
      callerIsOwner: true,
      searchWebFn: async () => null,
    });
    assert.strictEqual(sseAndHdrRes.lanes.find((l) => l.key === "leaklens")?.status, "hit", "LeakLens SSE event stream must parse cleanly");
    const safeHdrCall = fetchedUrls.find((c) => c.url.startsWith("https://breach-proxy.example.net/check"));
    assert.strictEqual(safeHdrCall?.headers?.["X-API-Key"], "header-only-breach-key", "invalid header name falls back safely to X-API-Key");

    // 6f. Public t.me Bio probe + GitHub commit email + Wayback + Auto-pivot to XposedOrNot/LeakCheck + GitHub Repo fallback + Direct Email mode
    __resetIdExposureCacheForTests();
    fetchedUrls.length = 0;
    const prev6f = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      fetchedUrls.push({ url: u, headers: { ...(init.headers || {}) } });
      if (u === "https://t.me/alicedev") {
        return new Response('<html><head><meta property="og:description" content="Reach me at +989120001122 or dev@alicedev.example"></head><body></body></html>', { status: 200 });
      }
      if (u.startsWith("https://api.github.com/search/commits")) {
        return new Response(JSON.stringify({
          total_count: 2,
          items: [
            { commit: { author: { email: "alicedev@users.noreply.github.com" } }, repository: { full_name: "alicedev/safe" } },
            { commit: { author: { email: "leak.commit@alicedev.example" } }, repository: { full_name: "alicedev/demo" } },
          ],
        }), { status: 200 });
      }
      if (u.startsWith("https://api.github.com/search/repositories")) {
        return new Response(JSON.stringify({
          total_count: 1,
          items: [{ full_name: "osint-list/alicedev-notes", description: "mention alicedev telegram" }],
        }), { status: 200 });
      }
      if (u.startsWith("https://web.archive.org/cdx/search/cdx")) {
        return new Response(JSON.stringify([
          ["timestamp", "statuscode"],
          ["20210415120000", "200"],
          ["20230901083000", "200"],
        ]), { status: 200 });
      }
      if (u.startsWith("https://api.xposedornot.com/v1/breach-analytics")) {
        return new Response(JSON.stringify({
          BreachesSummary: { site: "Adobe;LinkedIn" },
          ExposedBreaches: {
            breaches_details: [
              { breach: "Adobe", xposed_date: "2013-10-04", xposed_records: 153000000 },
              { breach: "LinkedIn", xposed_date: "2012-05-05", xposed_records: 164000000 },
            ],
          },
          BreachMetrics: {
            passwords_strength: [{ PlainText: 1, EasyToCrack: 0 }],
            risk: [{ risk_label: "High", risk_score: 85 }],
          },
        }), { status: 200 });
      }
      if (u.startsWith("https://leakcheck.io/api/public")) {
        return new Response(JSON.stringify({
          success: true,
          found: 2,
          fields: ["email", "password"],
          sources: [{ name: "Collection #1", date: "2019-01" }],
        }), { status: 200 });
      }
      if (u.startsWith("https://leakcheck.io/api/v2/query/")) {
        return new Response(JSON.stringify({
          success: true,
          found: 1,
          result: [{ source: { name: "BreachV2", breach_date: "2024-02" }, fields: ["email", "password"] }],
        }), { status: 200 });
      }
      if (u.startsWith("https://haveibeenpwned.com/api/v3/breachedaccount/")) {
        return new Response(JSON.stringify([
          { Name: "HibpSample", BreachDate: "2022-03-01", DataClasses: ["Email addresses", "Passwords"] },
        ]), { status: 200 });
      }
      return prev6f(url, init);
    };
    const pivotRes = await analyzeIdExposure({
      env: { SYLVIE_GITHUB_OSINT_TOKEN: "ghp_osint_test_tok" },
      targetId: null,
      username: "alicedev",
      isPrivate: true,
      callerIsOwner: false,
      searchWebFn: async () => null,
    });
    assert.strictEqual(pivotRes.action, "exposed");
    assert.ok(pivotRes.lanes.some((l) => l.key === "profile_signals" && l.status === "hit"), "t.me HTML Bio probe must catch PII");
    assert.ok(pivotRes.lanes.some((l) => l.key === "github_commits" && l.status === "hit"), "GitHub commit email probe must catch non-noreply email");
    assert.ok(pivotRes.lanes.some((l) => l.key === "wayback_tme" && l.status === "hit"), "Wayback CDX probe must report t.me archive snapshots");
    assert.ok(pivotRes.lanes.some((l) => l.key === "web_index" && l.status === "hit"), "GitHub Repo fallback must catch mention when searchWeb returns null");
    assert.ok(pivotRes.lanes.some((l) => l.key === "xposedornot" && l.status === "hit"), "Auto-pivoted bio/commit email must trigger XposedOrNot");
    assert.ok(pivotRes.lanes.some((l) => l.key === "leakcheck" && l.status === "hit"), "Auto-pivoted bio/commit email must trigger LeakCheck Public");
    assert.ok(!pivotRes.html.includes("dev@alicedev.example") && !pivotRes.html.includes("leak.commit@alicedev.example") && !pivotRes.html.includes("989120001122"), "Discovered emails/phones must ALWAYS be masked in HTML");
    assert.ok(!fetchedUrls.some((c) => c.url.includes("haveibeenpwned.com")), "Non-owner guest must NOT call HIBP even if key existed");

    // Owner direct email audit uses HIBP + LeakCheck v2 header + XposedOrNot
    __resetIdExposureCacheForTests();
    fetchedUrls.length = 0;
    const ownerEmailRes = await analyzeIdExposure({
      env: { LEAKCHECK_API_KEY: "lc-v2-secret", HIBP_API_KEY: "hibp-v3-secret" },
      targetEmail: "Direct.User@Example.org",
      isPrivate: true,
      callerIsOwner: true,
    });
    assert.strictEqual(ownerEmailRes.emailOnlyMode, true);
    assert.strictEqual(ownerEmailRes.action, "exposed");
    assert.ok(ownerEmailRes.lanes.some((l) => l.key === "hibp" && l.status === "hit"), "Owner PV email mode queries HIBP");
    assert.ok(ownerEmailRes.lanes.some((l) => l.key === "leakcheck" && l.status === "hit"), "Owner PV email mode queries LeakCheck v2");
    assert.ok(!ownerEmailRes.html.includes("direct.user@example.org"), "Raw target email must never leak unmasked in HTML");
    const hibpCall = fetchedUrls.find((c) => c.url.includes("haveibeenpwned.com"));
    const lcV2Call = fetchedUrls.find((c) => c.url.includes("leakcheck.io/api/v2/"));
    assert.strictEqual(hibpCall?.headers?.["hibp-api-key"], "hibp-v3-secret");
    assert.strictEqual(lcV2Call?.headers?.["X-API-Key"], "lc-v2-secret");

    // Group email check MUST refuse cleanly without calling external APIs
    __resetIdExposureCacheForTests();
    fetchedUrls.length = 0;
    const grpEmailRes = await analyzeIdExposure({
      env: { LEAKCHECK_API_KEY: "lc-v2-secret", HIBP_API_KEY: "hibp-v3-secret" },
      targetEmail: "Direct.User@Example.org",
      isPrivate: false,
      callerIsOwner: true,
    });
    assert.strictEqual(grpEmailRes.ok, false);
    assert.strictEqual(grpEmailRes.action, "pv_required");
    assert.strictEqual(fetchedUrls.length, 0, "Group email audit must never make outbound requests");
  } finally {
    globalThis.fetch = prevFetch;
  }
}
console.log("✓ Multi-lane exposure audit, LeakLens honesty, secret redaction, SSRF & group isolation verified!");

// 7. Natural-language intent routing & false-positive isolation
{
  const tp1 = detectNaturalCommandIntent("ببین آیدی عددی 805158066 تو دیتا های افشا شده و لو رفته اینترنت تطابق داره؟");
  assert.strictEqual(tp1?.command, "/idcheck");
  assert.strictEqual(tp1?.args, "805158066");

  const tp2 = detectNaturalCommandIntent("بررسی کن ببین آیدی عددی من لو رفته یا نشت داشته؟");
  assert.strictEqual(tp2?.command, "/idcheck");
  assert.strictEqual(tp2?.args, "");

  const tp3 = detectNaturalCommandIntent("چک کن اکانت تلگرام @ali_dev نشت کرده یا نه");
  assert.strictEqual(tp3?.command, "/idcheck");
  assert.strictEqual(tp3?.args, "@ali_dev");

  const tp4 = detectNaturalCommandIntent("ببین ایمیل alice.sec@gmail.com لو رفته یا نشت داشته؟");
  assert.strictEqual(tp4?.command, "/idcheck");
  assert.strictEqual(tp4?.args, "alice.sec@gmail.com");

  const tp5 = detectNaturalCommandIntent("بررسی امنیت آیدی 805158066 رو انجام بده");
  assert.strictEqual(tp5?.command, "/idcheck");
  assert.strictEqual(tp5?.args, "805158066");

  // Regressions MUST stay strictly untouched:
  const codeScan = detectNaturalCommandIntent("این کد رو اسکن کن رمز لورفته توش هست؟\n```js\nconst k='x'\n```");
  assert.strictEqual(codeScan?.command, "/secretscan");
  const instaNeg = detectNaturalCommandIntent("آیا آیدی اینستاگرام من لو رفته؟");
  assert.notStrictEqual(instaNeg?.command, "/idcheck");
  const urlNeg = detectNaturalCommandIntent("آیا سایت https://example.com نشت داده دارد؟");
  assert.notStrictEqual(urlNeg?.command, "/idcheck");

  const p1 = parseIdCommandQuery("/idcheck 805158066");
  assert.deepStrictEqual(p1, { isCommand: true, cmd: "idcheck", query: "805158066" });
  const p2 = parseIdCommandQuery("/leakcheck@mybot @alice_sec");
  assert.deepStrictEqual(p2, { isCommand: true, cmd: "leakcheck", query: "@alice_sec" });

  const kbWithLeak = buildIdActionKeyboard([{ id: "805158066", name: "Alice", kind: "user" }], {
    detailed: false,
    detailTarget: "self",
    leakTarget: "self",
  });
  assert.ok(kbWithLeak.inline_keyboard.some((row) => row.some((b) => b.callback_data === "id_leak_self")));
}
console.log("✓ Natural-language /idcheck routing, non-regression guards & action buttons verified!");

// 8. End-to-end Worker webhook, callback (id_leak_self / id_leak_user), caption, & group access gating
{
  __resetIdentityStoresForTests();
  __resetIdExposureCacheForTests();
  const prevFetch = globalThis.fetch;
  const tgCalls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.telegram.org/bot")) {
      const method = u.split("/").pop().split("?")[0];
      let body = {};
      try { body = init.body ? JSON.parse(String(init.body)) : {}; } catch {}
      tgCalls.push({ method, body });
      if (method === "getChatMember") {
        if (String(body.user_id) === "777001") {
          return new Response(JSON.stringify({
            ok: true,
            result: { status: "administrator", user: { id: 777001, first_name: "پدر", username: "father_sec" } },
          }), { headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify({ ok: false, description: "Bad Request: user not found" }), { status: 400, headers: { "Content-Type": "application/json" } });
      }
      if (method === "getChat") {
        if (String(body.chat_id) === "777001") {
          return new Response(JSON.stringify({
            ok: true,
            result: { id: 777001, type: "private", first_name: "پدر", username: "father_sec" },
          }), { headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify({ ok: false, description: "Bad Request: chat not found" }), { status: 400 });
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 4000 + tgCalls.length } }), { headers: { "Content-Type": "application/json" } });
    }
    if (u.startsWith("https://api.cas.chat/check")) {
      return new Response(JSON.stringify({ ok: false }), { status: 200 });
    }
    if (u.startsWith("https://api.lols.bot/account")) {
      return new Response(JSON.stringify({ ok: true, banned: false, scammer: false, offenses: 0 }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };

  try {
    const backing = new Map();
    const kv = {
      async get(k) { return backing.has(k) ? backing.get(k) : null; },
      async put(k, v) { backing.set(k, String(v)); },
      async delete(k) { backing.delete(k); },
    };
    const env = {
      TELEGRAM_BOT_TOKEN: "tok-idcheck",
      SYLVIE_OWNER_CHAT_ID: "777001",
      SYLVIE_KV: kv,
      SYLVIE_PRIVACY_MODE: "0",
    };
    const pending = [];
    const ctx = { waitUntil(p) { pending.push(Promise.resolve(p).catch(() => {})); } };
    let upd = 900;
    const post = async (payload) => {
      upd += 1;
      const before = pending.length;
      const res = await worker.fetch(new Request("http://worker.local/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ update_id: upd, ...payload }),
      }), env, ctx);
      assert.strictEqual(res.status, 200);
      await Promise.allSettled(pending.splice(before));
    };

    // 8a. /id response carries leak-check inline button
    tgCalls.length = 0;
    await post({
      message: {
        message_id: 10,
        chat: { id: 777001, type: "private" },
        from: { id: 777001, first_name: "پدر", username: "father_sec" },
        text: "/id",
      },
    });
    const idCard = tgCalls.find((c) => c.method === "sendMessage");
    assert.ok(idCard.body.reply_markup?.inline_keyboard?.some((r) => r.some((b) => b.callback_data === "id_leak_self")), "/id card must expose leak-check inline button");

    // 8b. Tapping id_leak_self callback replies with full exposure & security checklist
    tgCalls.length = 0;
    await post({
      callback_query: {
        id: "cb-leak-1",
        from: { id: 777001, first_name: "پدر", username: "father_sec" },
        data: "id_leak_self",
        message: { message_id: 11, chat: { id: 777001, type: "private" } },
      },
    });
    const cbAnswer = tgCalls.find((c) => c.method === "answerCallbackQuery");
    assert.ok(!cbAnswer?.body?.text?.includes("دیگر در دسترس نیست"), "id_leak_self must be a known handled callback");
    const leakReply = tgCalls.find((c) => c.method === "sendMessage");
    assert.ok(leakReply.body.text.includes("777001") && leakReply.body.text.includes("چک‌لیست ضدنشت"), "callback must send structured exposure & hardening report");
    assert.strictEqual(leakReply.body.reply_to_message_id, 11, "callback reply threads onto the /id card");

    // 8c. Stranger PV MUST still be blocked even for /idcheck!
    tgCalls.length = 0;
    await post({
      message: {
        message_id: 12,
        chat: { id: 666555, type: "private" },
        from: { id: 666555, first_name: "Stranger" },
        text: "/idcheck 777001",
      },
    });
    const strangerOut = tgCalls.find((c) => c.method === "sendMessage");
    assert.ok(strangerOut && !strangerOut.body.text.includes("777001"), "stranger PV must never execute /idcheck");

    // 8d. Natural Persian ask in group ("سیلوی ببین آیدی عددی 805158066 تو دیتای افشاشده هست؟")
    tgCalls.length = 0;
    await post({
      message: {
        message_id: 13,
        chat: { id: -100777888, type: "supergroup", title: "TestGrp" },
        from: { id: 777001, first_name: "پدر" },
        text: "سیلوی ببین آیدی عددی 805158066 تو دیتای افشاشده هست؟",
      },
    });
    const grpNatOut = tgCalls.find((c) => c.method === "sendMessage");
    assert.ok(grpNatOut && grpNatOut.body.text.includes("805158066") && grpNatOut.body.text.includes("چک‌لیست ضدنشت"), "natural group /idcheck routes cleanly with mention");

    // 8e. Forwarded message with Hidden Sender (hidden_user) MUST NOT audit caller's self ID
    tgCalls.length = 0;
    await post({
      message: {
        message_id: 14,
        chat: { id: 777001, type: "private" },
        from: { id: 777001, first_name: "پدر", username: "father_sec" },
        forward_origin: { type: "hidden_user", sender_user_name: "Hidden Target", date: 1700000000 },
        caption: "/idcheck",
      },
    });
    const hiddenOut = tgCalls.find((c) => c.method === "sendMessage");
    assert.ok(hiddenOut && hiddenOut.body.text.includes("Hidden Sender") && !hiddenOut.body.text.includes("777001"), "hidden_user forward must explain forward privacy & never audit caller self ID");

    // 8f. Direct PV email /idcheck works cleanly, while group email /idcheck refuses safely
    tgCalls.length = 0;
    await post({
      message: {
        message_id: 15,
        chat: { id: 777001, type: "private" },
        from: { id: 777001, first_name: "پدر", username: "father_sec" },
        text: "/idcheck victim.mail@example.org",
      },
    });
    const pvEmailOut = tgCalls.find((c) => c.method === "sendMessage");
    assert.ok(pvEmailOut && pvEmailOut.body.text.includes("ممیزی نشت و امنیت ایمیل") && !pvEmailOut.body.text.includes("victim.mail@example.org"), "PV email /idcheck audits safely with masked address");

    tgCalls.length = 0;
    await post({
      message: {
        message_id: 16,
        chat: { id: -100777888, type: "supergroup", title: "TestGrp" },
        from: { id: 777001, first_name: "پدر" },
        text: "/idcheck victim.mail@example.org",
      },
    });
    const grpEmailOut = tgCalls.find((c) => c.method === "sendMessage");
    assert.ok(grpEmailOut && grpEmailOut.body.text.includes("پی‌وی") && !grpEmailOut.body.text.includes("victim.mail@example.org"), "group email /idcheck must block in public chat");

    // 8g. Cloudflare Workers compatibility (no globalThis.Buffer): username-only analyzeIdExposure must succeed
    const SavedBufExp = globalThis.Buffer;
    try {
      globalThis.Buffer = undefined;
      const noBufExp = await analyzeIdExposure({
        env,
        targetId: null,
        username: "nobuf_user",
        isPrivate: true,
        callerIsOwner: true,
      });
      assert.ok(noBufExp.html.includes("nobuf_user") && noBufExp.inlineKeyboard?.inline_keyboard?.length >= 1, "analyzeIdExposure must work without globalThis.Buffer");
    } finally {
      globalThis.Buffer = SavedBufExp;
    }
  } finally {
    globalThis.fetch = prevFetch;
  }
}
console.log("✓ End-to-end Webhook, Callbacks, Natural Group Intent & Stranger Fail-Closed tests verified!");
console.log("🎉 ALL TELEGRAM ID EXPOSURE & HARDENING TESTS PASSED!");
