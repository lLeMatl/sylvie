import assert from "assert";

// Cycle 124: bot-self numeric ID must come from Bot API getMe only.
// Regression source: the LLM fabricated Sylvie's own id in chat.
// A fabricated-looking constant below is a TEST FIXTURE, not a real id.
import {
  isBotSelfIdQuery,
  resolveBotSelfIdentity,
  resolveTargetIdentity,
  buildIdentityGroundingLines,
  BOT_SELF_QUERY_SENTINEL,
  __resetIdentityStoresForTests,
} from "../worker/sylvie/identity.js";
import { detectNaturalCommandIntent } from "../worker/skills.js";

console.log("--- Running bot-self ID (getMe) tests ---");

const FAKE_BOT_ID = "4242424242";
const FAKE_TOKEN = "4242424242:TESTFIXTURETOKEN-not-a-real-token";
let getMeCalls = 0;
let getMeShouldFail = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("/getMe")) {
    getMeCalls++;
    if (getMeShouldFail) {
      return new Response(JSON.stringify({ ok: false, description: "unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({
      ok: true,
      result: { id: Number(FAKE_BOT_ID), is_bot: true, first_name: "Sylvie Test", username: "sylvie_test_bot" },
    }), { headers: { "Content-Type": "application/json" } });
  }
  return new Response(JSON.stringify({ ok: true, result: {} }), { headers: { "Content-Type": "application/json" } });
};

try {
  __resetIdentityStoresForTests();

  // 1. Bot-self query classification: positive and negative cases.
  for (const q of ["آیدی سیلوی", "آیدی عددی سیلوی رو اسکن کن", "آیدی ربات چنده؟", "آیدی خودت", "what is your numeric id?", "bot", BOT_SELF_QUERY_SENTINEL]) {
    assert.strictEqual(isBotSelfIdQuery(q), true, `bot-self query expected: ${q}`);
  }
  for (const q of ["آیدی من چنده", "آیدی خودم", "آیدی عددی چیه؟", "آیدی @ali", "@sylvie_bot", "", "مشخصات کامل @public_ch چیه؟"]) {
    assert.strictEqual(isBotSelfIdQuery(q), false, `NOT a bot-self query: ${q}`);
  }

  // 2. getMe resolution + per-isolate caching (one HTTP call for two resolves).
  const self1 = await resolveBotSelfIdentity(FAKE_TOKEN);
  const self2 = await resolveBotSelfIdentity(FAKE_TOKEN);
  assert(self1 && self1.id === FAKE_BOT_ID && self1.isBot === true, "getMe resolves the bot record");
  assert.strictEqual(self1.username, "sylvie_test_bot");
  assert.strictEqual(getMeCalls, 1, "second resolve must hit the cache");

  // 3. /id bot-self branch prints the getMe id, labelled as the bot itself.
  for (const q of ["آیدی سیلوی", "bot", BOT_SELF_QUERY_SENTINEL]) {
    const r = await resolveTargetIdentity({
      env: {}, token: FAKE_TOKEN, identities: null, query: q,
      chatId: "-1001", isPrivate: false, isGroup: true, callerIsOwner: false,
    });
    assert.strictEqual(r.action, "resolved", `/id ${q} resolved`);
    assert(r.html.includes(FAKE_BOT_ID), `html carries the grounded bot id for "${q}"`);
    assert(r.html.includes("خود سیلوی"), "labelled as the bot itself");
  }

  // 4. Without getMe: honest not_found, and NO invented number anywhere.
  const rNone = await resolveTargetIdentity({
    env: {}, token: "", identities: null, query: "آیدی سیلوی",
    chatId: "-1001", isPrivate: false, isGroup: true, callerIsOwner: false,
  });
  assert.strictEqual(rNone.action, "not_found");
  assert(!/<code>‏?\d{5,}<\/code>/.test(rNone.html), "no fabricated numeric id when getMe is unavailable");
  assert(rNone.html.includes("حدس نمی‌زنم"), "honest refusal wording present");

  // 5. Bare /id gains a clearly-labelled bot section (distinct from speaker).
  const bare = await resolveTargetIdentity({
    env: {}, token: FAKE_TOKEN,
    identities: { sender: { id: "111222333", name: "Speaker", kind: "user" }, chat: { id: "-1001", kind: "supergroup", name: "Room" } },
    query: "", chatId: "-1001", isPrivate: false, isGroup: true, callerIsOwner: false,
  });
  assert(bare.html.includes("شناسهٔ شما") && bare.html.includes("111222333"), "speaker section intact");
  assert(bare.html.includes("خود سیلوی") && bare.html.includes(FAKE_BOT_ID), "bot section present in bare /id");

  // 6. AI grounding lines carry the bot id from getMe.
  const grounding = await buildIdentityGroundingLines({
    env: {}, chatId: "-1001", identities: null, turnText: "آیدی سیلوی چنده؟", isPrivate: false, token: FAKE_TOKEN,
  });
  assert(grounding.some((l) => l.includes(FAKE_BOT_ID) && l.includes("getMe")), "grounding line carries getMe bot id");

  // 7. Natural-language intent routes bot-self asks to /id with the sentinel,
  //    while speaker asks stay untouched.
  const hitBot = detectNaturalCommandIntent("سیلوی آیدی عددیش رو اسکن کن");
  assert(hitBot && hitBot.command === "/id", `bot-self phrase routes to /id, got ${JSON.stringify(hitBot)}`);
  assert.strictEqual(hitBot.args, BOT_SELF_QUERY_SENTINEL);
  const hitMe = detectNaturalCommandIntent("آیدی من چنده؟");
  assert(hitMe && hitMe.command === "/id" && hitMe.args === "", "speaker ask keeps empty-arg self branch");
  const hitConcept = detectNaturalCommandIntent("آیدی عددی چیه؟");
  assert(!hitConcept || hitConcept.command !== "/id", "conceptual question not routed");

  // 8. getMe failure resolves to null (never a guessed record).
  __resetIdentityStoresForTests();
  getMeShouldFail = true;
  assert.strictEqual(await resolveBotSelfIdentity(FAKE_TOKEN), null, "failed getMe -> null");
  getMeShouldFail = false;

  // 9. Fly-brain turns are grounded with verified numbers + Sylvie's own
  //    cognitive layer (Cycle 124) — source-level lock, since the block
  //    builder is internal to index.js.
  const { readFileSync } = await import("node:fs");
  const workerSrc = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
  assert(workerSrc.includes("۱۳۹٬۲۵۵"), "verified FlyWire neuron count grounded");
  assert(workerSrc.includes("۵۴٫۵ میلیون"), "verified FlyWire synapse count grounded");
  assert(workerSrc.includes("worker/sylvie/cognitive/neural-core.js"), "own cognitive layer referenced");
  assert(workerSrc.includes("resolveBotSelfIdentity(token)"), "AI pipeline resolves bot id via getMe");
  assert(workerSrc.includes("turnText,\n      botSelf: botSelf102") || workerSrc.includes("botSelf: botSelf102"), "bot id injected into grounding block");

  console.log("✅ bot-self ID (getMe) tests passed");
} finally {
  globalThis.fetch = realFetch;
  __resetIdentityStoresForTests();
}
