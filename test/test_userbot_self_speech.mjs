// Cycle 129 regression: Sylvie must never answer her own speech on the
// userbot surface. Bot replies and the userbot account's own messages arrive
// as NON-outgoing group events; the outgoing-only guard let them through.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isUserbotSelfSpeech } from "../worker/sylvie/userbot_guard.js";

const BOT = "7000000001";
const USERBOT = "7000000002";
const selfIds = [BOT, USERBOT, "", undefined, null];

assert.equal(isUserbotSelfSpeech({ fromId: BOT }, selfIds), true, "bot-account message is self-speech");
assert.equal(isUserbotSelfSpeech({ fromId: USERBOT }, selfIds), true, "userbot-account message is self-speech");
assert.equal(isUserbotSelfSpeech({ fromId: "8888888888" }, selfIds), false, "a human is not self-speech");
assert.equal(isUserbotSelfSpeech({ fromId: "" }, selfIds), false, "missing sender id is never self");
assert.equal(isUserbotSelfSpeech({}, selfIds), false, "event without fromId is never self");
assert.equal(isUserbotSelfSpeech({ fromId: "abc" }, selfIds), false, "non-numeric sender never matches");
assert.equal(isUserbotSelfSpeech({ fromId: "" }, ["", undefined]), false, "empty own ids never match an empty sender");
assert.equal(isUserbotSelfSpeech({ fromId: BOT }, []), false, "no known own ids means no match");
assert.equal(isUserbotSelfSpeech({ fromId: BOT }, "not-an-array"), false, "bad selfIds input is safe");
console.log("✓ self-speech predicate: bot/userbot ids match, humans and empty ids do not!");

// Wiring: the handler must call the guard for non-private chats, before any answer path.
const src = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
assert.ok(src.includes('import { isUserbotSelfSpeech } from "./sylvie/userbot_guard.js";'), "guard module must be imported");
const callAt = src.indexOf("if (isUserbotSelfSpeech(ev, selfIds129)) return __done113(false, \"self-speech\");");
const echoAt = src.indexOf('if (ev.outgoing && text.trim() && ubIsEcho80(chatId, text)) return __done113(false, "echo");');
assert.ok(callAt > 0, "handler must call the self-speech guard");
assert.ok(echoAt > 0 && callAt < echoAt, "self-speech guard must run before the echo check");
assert.ok(src.slice(callAt - 400, callAt).includes('if (chatType !== "private") {'), "guard must skip private self-chat");
console.log("✓ handler wiring: guard runs before answer paths, private self-chat exempt!");
process.exit(0);
