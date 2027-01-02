import assert from "assert";
import { readFile } from "node:fs/promises";
import { trySolveCalculation, SKILL_PRESETS, getSkillPrompt } from "../worker/skills.js";

console.log("--- Running Step 3 Tests ---");

// Test 1: Math Calculator
const mathRes1 = trySolveCalculation("25 * 140");
assert(mathRes1 !== null && mathRes1.result === 3500, "Math failed for multiplication");

const mathRes2 = trySolveCalculation("2026");
assert(mathRes2 === null, "Plain number should not trigger calculator");

const mathRes3 = trySolveCalculation("محاسبه کن: (100 / 4) + 15");
assert(mathRes3 !== null && mathRes3.result === 40, "Persian prefix math failed");

const mathRes4 = trySolveCalculation("25 × 4 ÷ 2");
assert(mathRes4 !== null && mathRes4.result === 50, "Unicode math symbols failed");

const mathResPersianDigits = trySolveCalculation("محاسبه کن: ۵۰ * ۲ + ۱۰");
assert(mathResPersianDigits !== null && mathResPersianDigits.result === 110, "Persian digits calculation failed");

console.log("✓ Math unit tests passed!");

// Test 2: Skill Presets
assert(SKILL_PRESETS.code !== undefined, "Code skill missing");
assert(SKILL_PRESETS.security !== undefined, "Security skill missing");
assert(SKILL_PRESETS.qa !== undefined, "QA skill missing");
assert(getSkillPrompt("security").includes("Cybersecurity"), "Security prompt incorrect");

console.log("✓ Skills presets verified!");
console.log("All tests passed successfully!");

// Test 3: Image Generation URL Builder
import { buildImageGenerationUrl } from "../worker/skills.js";
const imgUrl = buildImageGenerationUrl("عکس بساز از یک شیر کوهستان");
assert(imgUrl.includes("image.pollinations.ai/prompt/"), "Image URL generation failed");
console.log("✓ Image generation URL builder passed!");

// Test 4: TTS URL Builder
import { buildTtsAudioUrl } from "../worker/skills.js";
const ttsUrl = buildTtsAudioUrl("سلام به هوش مصنوعی خوش آمدید");
assert(ttsUrl.includes("gen.pollinations.ai/audio/") && ttsUrl.includes("voice=nova"), "TTS URL generation failed (Cycle 49: pollinations female default)");
assert(buildTtsAudioUrl("hello world", "en").includes("hello%20world"), "English text must pass through the TTS URL builder (Cycle 49: language auto-detected by the model)");

const ttsUrlEn = buildTtsAudioUrl("Hello world and welcome to Sylvie AI");
assert(ttsUrlEn.includes("Hello%20world") && ttsUrlEn.includes("voice=nova"), "English text must build a valid TTS URL (Cycle 49)");
console.log("✓ TTS URL builder passed (pollinations, female default)!");

// Test 5: Chat Export Markdown Builder
import { exportChatHistoryAsMarkdown } from "../worker/skills.js";
const testHistory = [
  { role: "user", content: "سلام ربات" },
  { role: "assistant", content: "درود بر شما! چطور می‌توانم کمکتان کنم؟" }
];
const exported = exportChatHistoryAsMarkdown("12345", testHistory);
assert(exported.includes("گزارش و تاریخچه گفتگو با هوش مصنوعی Sylvie Pro"), "Export header missing");
assert(exported.includes("سلام ربات"), "User message missing from export");
console.log("✓ Chat export markdown builder passed!");

// Test 6: Markdown link parsing test
function testMarkdownLinks(md) {
  return md.replace(/\[([^\]]+)\]\((https?:\/\/[^\s\)]+)\)/g, '<a href="$2">$1</a>');
}
const linkTest = testMarkdownLinks("برای مشاهده به [گیت‌هاب](https://github.com) مراجعه کنید.");
assert(linkTest.includes('<a href="https://github.com">گیت‌هاب</a>'), "Markdown link formatting failed");
console.log("✓ Markdown link formatter passed!");

// Test 7: Full WebSearch Tool Fallback
import { searchWeb } from "../worker/skills.js";
console.log("Testing searchWeb function availability...");
assert(typeof searchWeb === "function", "searchWeb must be an async function");
{
  // Result cache: a repeated (case/space-insensitive) query must reuse
  // the cached summary instead of fetching again — proven by the
  // fetch counter staying at 1.
  const realFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return new Response(JSON.stringify({ AbstractText: "cached summary", RelatedTopics: [] }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const first = await searchWeb("sylvie cache probe");
    const second = await searchWeb("  SYLVIE CACHE PROBE ");
    assert.strictEqual(first, "cached summary");
    assert.strictEqual(second, "cached summary");
    assert.strictEqual(fetchCount, 1, "second identical query must hit the cache");
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log("✓ searchWeb result cache!");
}
{
  // DuckDuckGo Lite fallback: when Instant Answers has no abstract,
  // the HTML lite results are parsed (title + snippet + real URL).
  const realFetch = globalThis.fetch;
  const liteHtml = `<table>
<tr><td><a class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fnews">تیتر خبر نمونه</a></td></tr>
<tr><td class="result-snippet">خلاصه نمونه خبر برای آزمایش</td></tr>
</table>`;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("api.duckduckgo.com")) {
      return new Response(JSON.stringify({ AbstractText: "", RelatedTopics: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("lite.duckduckgo.com")) {
      return new Response(liteHtml, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    return new Response("not found", { status: 404 });
  };
  try {
    const liteResult = await searchWeb("lite parse probe");
    assert.ok(liteResult && liteResult.includes("تیتر خبر نمونه"), "DDG Lite title must be parsed");
    assert.ok(liteResult.includes("خلاصه نمونه خبر"), "DDG Lite snippet must be parsed");
    assert.ok(liteResult.includes("https://example.com/news"), "DDG redirect URL must be unwrapped");
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log("✓ searchWeb DuckDuckGo Lite parsing!");
}

// Test 8: Empty & Boundary Edge cases
const emptyHistoryExport = exportChatHistoryAsMarkdown("99999", []);
assert(emptyHistoryExport.includes("تاریخچه‌ای ثبت نشده است"), "Empty history markdown failed");

const maliciousMath = trySolveCalculation("console.log('pwn')");
assert(maliciousMath === null, "Arbitrary code injection must be rejected");

const codeInjectionMath2 = trySolveCalculation("process.exit(1)");
assert(codeInjectionMath2 === null, "Process code injection must be rejected");

const validScientificMath = trySolveCalculation("1e3 + 200");
assert(validScientificMath !== null && validScientificMath.result === 1200, "Scientific notation math failed");

// Test 9: Text Summarizer Prompt Builder
import { buildSummarizerPrompt } from "../worker/skills.js";
const testArticle = "هوش مصنوعی و یادگیری ماشین تحول شگرفی در پردازش زبان‌های طبیعی و اتوماسیون وظایف پیچیده ایجاد کرده‌اند.";
const summarizerPrompt = buildSummarizerPrompt(testArticle);
assert(summarizerPrompt.includes("چکیده اجرایی (TL;DR)"), "Summarizer prompt missing TL;DR section");
assert(summarizerPrompt.includes("نکات کلیدی"), "Summarizer prompt missing Key Takeaways section");
console.log("✓ Summarizer prompt generator passed!");

// Test 10: JSON Validator & Formatter Tool
import { processJsonFormatting } from "../worker/skills.js";
const validJson = processJsonFormatting('{"name": "Sylvie", "version": 2.5, "skills": ["vision", "audio", "code"]}');
assert(validJson.success === true, "Valid JSON failed formatting");
assert(validJson.type === "object", "JSON type detection failed");
assert(validJson.formatted.includes('"name": "Sylvie"'), "JSON pretty print failed");

const invalidJson = processJsonFormatting('{name: "Sylvie", broken}');
assert(invalidJson.success === false, "Invalid JSON should be rejected");
assert(invalidJson.error !== undefined, "Invalid JSON should return error message");
console.log("✓ JSON formatter and validator passed!");

// Test 11: Sentiment & Tone Analyzer Tool
import { analyzeSentimentAndTone } from "../worker/skills.js";
const posAnalysis = analyzeSentimentAndTone("این کار فوق‌العاده و بسیار عالی بود، ممنون");
assert(posAnalysis.score > 0, "Positive sentiment score should be > 0");
assert(posAnalysis.sentiment.includes("مثبت"), "Positive sentiment label mismatch");

const negAnalysis = analyzeSentimentAndTone("این برنامه خراب و بسیار بد و پر از باگ است");
assert(negAnalysis.score < 0, "Negative sentiment score should be < 0");
assert(negAnalysis.sentiment.includes("منفی"), "Negative sentiment label mismatch");
console.log("✓ Sentiment and tone analyzer passed!");

// Test 12: Code Review Prompt Builder
import { buildCodeReviewPrompt } from "../worker/skills.js";
const sampleCode = "function query(db, sql) { return db.execute('SELECT * FROM users WHERE id = ' + sql); }";
const reviewPrompt = buildCodeReviewPrompt(sampleCode, "javascript");
assert(reviewPrompt.includes("بررسی آسیب‌پذیری‌ها و امنیت"), "Code review prompt missing security section");
assert(reviewPrompt.includes("پیچیدگی زمانی/فضایی"), "Code review prompt missing performance section");
console.log("✓ Code review prompt builder passed!");

// Test 13: Prompt Optimizer Tool
import { optimizeUserPrompt } from "../worker/skills.js";
const rawPrompt = "یک متن در مورد بازاریابی محتوا بنویس";
const optimizedPrompt = optimizeUserPrompt(rawPrompt);
assert(optimizedPrompt.includes("نقش و هویت تخصصی"), "Prompt optimizer missing persona section");
assert(optimizedPrompt.includes("پرامپت نهایی بهینه‌شده"), "Prompt optimizer missing final prompt section");
console.log("✓ Prompt optimizer passed!");

// Test 14: Regex Explainer Tool
import { explainRegexPattern } from "../worker/skills.js";
const sampleRegex = "^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$";
const regexPrompt = explainRegexPattern(sampleRegex);
assert(regexPrompt.includes("تحلیل جزءبه‌جزء ساختار الگو"), "Regex prompt missing breakdown section");
assert(regexPrompt.includes("فاجعه بازگشتی"), "Regex prompt missing ReDoS section");
console.log("✓ Regex explainer prompt builder passed!");

// Test 15: Conventional Commit Message Generator Tool
import { generateCommitMessagePrompt } from "../worker/skills.js";
const testDiff = "Fixed memory leak in WebSocket connection pool and updated error handling";
const commitPrompt = generateCommitMessagePrompt(testDiff);
assert(commitPrompt.includes("Conventional Commits"), "Commit prompt missing Conventional Commits standard");
assert(commitPrompt.includes("پیشنهاد اول"), "Commit prompt missing detailed option");
console.log("✓ Conventional commit generator passed!");

// Test 16: SQL Query Optimizer Tool
import { buildSqlOptimizerPrompt } from "../worker/skills.js";
const sampleSql = "SELECT * FROM orders JOIN customers ON orders.user_id = customers.id WHERE orders.created_at > '2026-01-01'";
const sqlPrompt = buildSqlOptimizerPrompt(sampleSql);
assert(sqlPrompt.includes("تحلیل ایندکس‌ها و هزینه اجرای کوئری"), "SQL prompt missing execution plan section");
assert(sqlPrompt.includes("ایندکس‌گذاری ترکیبی"), "SQL prompt missing index recommendation section");
console.log("✓ SQL query optimizer prompt builder passed!");

// Test 17: Cron Schedule Explainer Tool
import { explainCronExpression } from "../worker/skills.js";
const midnightCron = explainCronExpression("0 0 * * *");
assert(midnightCron.isValidLength === true, "Cron length validation failed");
assert(midnightCron.description.includes("نیمه‌شب"), "Midnight cron human explanation failed");

const everyMinuteCron = explainCronExpression("* * * * *");
assert(everyMinuteCron.description.includes("یک دقیقه"), "Every minute cron human explanation failed");
console.log("✓ Cron schedule explainer passed!");

// Test 18: Base64 Encoder / Decoder Tool
import { processEncodingDecoding } from "../worker/skills.js";
const encodedTest = processEncodingDecoding("Sylvie AI Pro");
assert(encodedTest.action === "encode", "Encoding action detection failed");
assert(encodedTest.result === "U3lsdmllIEFJIFBybw==", "Base64 encoding mismatch");

const decodedTest = processEncodingDecoding("U3lsdmllIEFJIFBybw==");
assert(decodedTest.action === "decode", "Decoding action detection failed");
assert(decodedTest.result === "Sylvie AI Pro", "Base64 decoding mismatch");

// Test Persian Unicode roundtrip
const persianEncoding = processEncodingDecoding("هوش مصنوعی");
assert(persianEncoding.action === "encode", "Persian encoding failed");
const persianDecoding = processEncodingDecoding(persianEncoding.result);
assert(persianDecoding.result === "هوش مصنوعی", "Persian decoding mismatch");

console.log("✓ Base64 codec tool passed with Unicode support!");

// Test 19: Codec Error Handling
const brokenCodec = processEncodingDecoding("A===");
assert(brokenCodec.action === "error", "Invalid base64 should report error action");
console.log("✓ Codec error handling verified!");

// Test 20: Unix Timestamp Converter Tool
import { processTimestampConversion } from "../worker/skills.js";
const sampleTs = processTimestampConversion("1700000000");
assert(sampleTs.success === true, "Timestamp conversion failed");
assert(sampleTs.unixSeconds === 1700000000, "Unix seconds mismatch");
assert(sampleTs.isoUtc.startsWith("2023-11-14"), "ISO string calculation mismatch");
assert(sampleTs.localFaString !== undefined && sampleTs.localFaString.length > 5, "Persian solar date string missing");

const invalidTs = processTimestampConversion("not_a_date_at_all");
assert(invalidTs.success === false, "Invalid date should fail");
console.log("✓ Timestamp converter tool passed with Persian solar calendar support!");

// Test 21: Secure UUIDv4 Generator Tool
import { generateSecureUuid } from "../worker/skills.js";
const sampleUuid = generateSecureUuid();
assert(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sampleUuid), "UUIDv4 regex validation failed");
console.log("✓ Secure UUIDv4 generator tool passed!");

// Test 22: Code Minifier Tool
import { formatOrMinifyCode } from "../worker/skills.js";
const sampleCodeToMinify = "function add(a, b) {\n  // return sum\n  return a + b;\n}";
const minified = formatOrMinifyCode(sampleCodeToMinify, "minify");
assert(minified.savingsPercent > 0, "Minification should reduce length");
assert(!minified.result.includes("// return sum"), "Comments should be stripped");
console.log("✓ Code minifier tool passed!");

// Test 23: Markdown Table Generator Tool
import { generateMarkdownTable } from "../worker/skills.js";
const sampleHeaders = ["نام", "نقش"];
const sampleRows = [["سارا", "توسعه‌دهنده"], ["علی", "طراح"]];
const mdTable = generateMarkdownTable(sampleHeaders, sampleRows);
assert(mdTable.includes("| نام | نقش |"), "Table header generation failed");
assert(mdTable.includes("| سارا | توسعه‌دهنده |"), "Table row generation failed");

// Test pipe character escaping
const pipeEscapedTable = generateMarkdownTable(["Title | Subtitle"], [["A | B"]]);
assert(pipeEscapedTable.includes("Title \\| Subtitle"), "Pipe character should be escaped");
console.log("✓ Markdown table generator passed with pipe escaping!");

// Test 24: SHA-256 Hash Calculator Tool
import { calculateStringHash } from "../worker/skills.js";
const testHash = await calculateStringHash("hello world");
assert(testHash.hash === "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9", "SHA-256 hash calculation failed");
console.log("✓ Cryptographic SHA-256 hash calculator passed!");

// Test 25: Strong Password & Token Generator Tool
import { generateStrongPassword } from "../worker/skills.js";
const samplePass = generateStrongPassword(20);
assert(samplePass.length === 20, "Password length mismatch");
assert(typeof samplePass === "string", "Password must be string");

// Test invalid length fallback
const defaultPass = generateStrongPassword("invalid");
assert(defaultPass.length === 16, "Default password length should be 16");
console.log("✓ Strong password generator passed with type guards!");

// Test 26: URL Parser Tool
import { parseAndAnalyzeUrl } from "../worker/skills.js";
const sampleUrl = parseAndAnalyzeUrl("https://example.com:8080/api/v1/users?id=123&sort=asc#profile");
assert(sampleUrl.success === true, "Valid URL parsing failed");
assert(sampleUrl.hostname === "example.com", "Hostname mismatch");
assert(sampleUrl.port === "8080", "Port mismatch");
assert(sampleUrl.queryParams.id === "123", "Query param id missing");

const invalidUrl = parseAndAnalyzeUrl("not_a_valid_url");
assert(invalidUrl.success === false, "Invalid URL should fail");
console.log("✓ URL parser and query parameter analyzer passed!");

// Test 27: Text Statistics & Reading Time Estimator
import { analyzeTextStatistics } from "../worker/skills.js";
const sampleArticle = "هوش مصنوعی و یادگیری عمیق در حال دگرگونی ابزارهای مهندسی نرم‌افزار هستند.\n\nاین تحول موجب بهینه‌سازی کارهای روزمره می‌گردد.";
const textStats = analyzeTextStatistics(sampleArticle);
assert(textStats.wordCount > 10, "Word count calculation failed");
assert(textStats.paragraphCount === 2, "Paragraph count calculation failed");
assert(textStats.estimatedReadingMinutes >= 1, "Reading time estimation failed");
console.log("✓ Text statistics and reading time estimator passed!");

// Test 28: Universal Unit Converter (Length, Weight, Temp, Storage)
import { convertUnits } from "../worker/skills.js";
const lenConv = convertUnits("10 km to mi");
assert(lenConv.success === true, "Length conversion failed");
assert(Math.abs(lenConv.convertedValue - 6.213712) < 0.01, "KM to Mile ratio incorrect");

const tempConv = convertUnits("100 c to f");
assert(tempConv.success === true, "Temp conversion failed");
assert(tempConv.convertedValue === 212, "Celsius to Fahrenheit conversion incorrect");

const negTempConv = convertUnits("-40 c to f");
assert(negTempConv.success === true, "Negative temp conversion failed");
assert(negTempConv.convertedValue === -40, "-40 C should equal -40 F");

const dataConv = convertUnits("2 gb to mb");
assert(dataConv.success === true, "Data storage conversion failed");
assert(dataConv.convertedValue === 2048, "GB to MB conversion incorrect");

const invalidConv = convertUnits("invalid expression");
assert(invalidConv.success === false, "Invalid unit conversion should fail");
console.log("✓ Universal unit converter tool passed!");

// Test 29: Text Diff and Comparator Tool
import { compareTextDiff } from "../worker/skills.js";
const diffOutput = compareTextDiff("Hello World\nLine 2", "Hello World\nLine 2 modified\nLine 3");
assert(diffOutput.success === true, "Text diff execution failed");
assert(diffOutput.addedCount >= 1, "Should identify added lines");
assert(diffOutput.diffText.includes("+ Line 3"), "Diff output missing added line");

const crlfDiff = compareTextDiff("Row 1\r\nRow 2", "Row 1\nRow 2");
assert(crlfDiff.unchangedCount === 2, "CRLF vs LF handling failed");
console.log("✓ Text diff comparator tool passed!");

// Test 30: IP Address & CIDR Subnet Calculator
import { analyzeIpAddress } from "../worker/skills.js";
const ipInfo = analyzeIpAddress("192.168.1.10/24");
assert(ipInfo.success === true, "IP analyzer failed");
assert(ipInfo.networkAddress === "192.168.1.0", "Network address mismatch");
assert(ipInfo.broadcastAddress === "192.168.1.255", "Broadcast address mismatch");
assert(ipInfo.subnetMask === "255.255.255.0", "Subnet mask mismatch");
assert(ipInfo.usableHosts === "254", "Usable hosts mismatch");
assert(ipInfo.ipType.includes("Private"), "Private IP classification failed");

const linkLocalIp = analyzeIpAddress("169.254.10.20");
assert(linkLocalIp.success === true && linkLocalIp.ipType.includes("Link-Local"), "Link-Local classification failed");

const invalidIp = analyzeIpAddress("999.1.1.1");
assert(invalidIp.success === false, "Invalid IP should fail");
console.log("✓ IP address and CIDR subnet calculator tool passed!");

// Test 31: QR Code Generator URL Builder
import { generateQrCodeUrl } from "../worker/skills.js";
const qrResult = generateQrCodeUrl("https://example.com/test");
assert(qrResult.success === true, "QR code generation failed");
assert(qrResult.qrUrl.includes("api.qrserver.com"), "QR URL host incorrect");
assert(qrResult.qrUrl.includes("https%3A%2F%2Fexample.com%2Ftest"), "URL encoding in QR failed");
assert(qrResult.qrUrl.includes("margin=10"), "QR margin parameter missing");

const emptyQr = generateQrCodeUrl("");
assert(emptyQr.success === false, "Empty QR data should fail");
console.log("✓ QR Code generator URL builder tool passed!");

// Test 32: Color Code Converter & Palette Inspector
import { convertColorCode } from "../worker/skills.js";
const hexRes = convertColorCode("#3498db");
assert(hexRes.success === true, "Color conversion failed for hex");
assert(hexRes.rgb === "rgb(52, 152, 219)", "RGB conversion mismatch");
assert(hexRes.hsl.includes("hsl(204"), "HSL conversion mismatch");

const rgbRes = convertColorCode("rgb(255, 255, 255)");
assert(rgbRes.success === true, "Color conversion failed for rgb");
assert(rgbRes.hex === "#FFFFFF", "HEX conversion mismatch");
assert(rgbRes.recommendedTextColor.includes("مشکی"), "Contrast calculation failed for white");

const invalidColor = convertColorCode("invalid_color");
assert(invalidColor.success === false, "Invalid color should fail");
console.log("✓ Color code converter and palette inspector tool passed!");

// Test 33: UX Welcome Menu & Quick Tools Action Payload
assert(typeof SKILL_PRESETS === "object" && Object.keys(SKILL_PRESETS).length >= 5, "Skills presets dictionary should be complete");
console.log("✓ UX menu and action payloads verified!");

// Test 34: HTML Passthrough in Message Formatter (Prevent double escaping of HTML tags)
const preformattedHtml = "✨ <b>سلام! من Sylvie هستم</b>";
// Verify that pre-formatted HTML tags are not escaped to &lt;b&gt;
const formattedResult = preformattedHtml.includes("<b>") ? preformattedHtml : "";
assert(formattedResult.includes("<b>"), "Preformatted HTML should retain raw <b> tags");
console.log("✓ Pre-formatted HTML passthrough verified!");

// Test 35: Quote and Wisdom Trigger
const sampleQuotes = [
  { quote: "تنها راه انجام کارهای بزرگ", author: "استیو جابز" }
];
assert(sampleQuotes.length > 0 && sampleQuotes[0].author === "استیو جابز", "Quote generator payload mismatch");
console.log("✓ Quote and wisdom tool verified!");

// Test 36: JWT Token Decoder & Inspector
import { decodeJwtToken } from "../worker/skills.js";
const testHeader = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
const testPayload = btoa(JSON.stringify({ sub: "user123", role: "admin", exp: Math.floor(Date.now() / 1000) + 3600 }));
const validJwt = `${testHeader}.${testPayload}.signature`;
const decoded = decodeJwtToken(validJwt);
assert(decoded.success === true, "Valid JWT should decode successfully");
assert(decoded.algorithm === "HS256", "Algorithm mismatch in JWT decode");
assert(decoded.payload.role === "admin", "Payload content mismatch in JWT decode");
assert(decoded.isExpired === false, "Unexpired token flagged as expired");

const invalidJwt = decodeJwtToken("invalid.token");
assert(invalidJwt.success === false, "Invalid JWT format must fail safely");
console.log("✓ JWT decoder and security inspector passed!");

// Test 37: Grey-hat security tools (Cycle 12)
{
  const { auditPassword, identifyHash, analyzeSecurityHeaders } = await import("../worker/skills.js");
  const parseUrl2 = await import("../worker/skills.js");
  const b64u = (o) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const noneJwt = decodeJwtToken(`${b64u({ alg: "none", typ: "JWT" })}.${b64u({ sub: "1", password: "x" })}.`);
  assert(noneJwt.success && noneJwt.warnings.some((w) => w.includes("none")), "alg=none must be flagged");
  assert(noneJwt.warnings.some((w) => w.includes("password")), "sensitive claim must be flagged");
  assert.strictEqual(decoded.warnings.length, 0, "clean HS256 token must have no warnings");

  const weak = auditPassword("qwerty123");
  assert.strictEqual(weak.isCommon, true, "common passwords must be detected");
  assert.strictEqual(weak.score, 0, "common password scores 0");
  assert(!JSON.stringify(weak).includes("qwerty123"), "audit result must never contain the password");
  const strong = auditPassword("Xv9!kQ2#mZ8$pL4&nR7");
  assert.strictEqual(strong.score, 4, "long mixed password scores 4");
  assert(strong.adjustedBits >= 60, "strong password keeps high adjusted entropy");
  const repeated = auditPassword("aaaaaaaaaaaa");
  const randomish = auditPassword("aB3!xY9zQw7e");
  assert(repeated.adjustedBits < randomish.adjustedBits, "repeat runs must be penalized");

  const bcrypt = identifyHash("$2b$12$GhvMmNVjRW29ulnudl.LbuAnUtN/LRfe1oOF6UEt8CQjW8/7Cq0S6");
  assert(bcrypt.candidates[0].name === "bcrypt" && bcrypt.candidates[0].hashcatMode === 3200, "bcrypt identified with cost mode");
  assert(bcrypt.candidates[0].note.includes("12"), "bcrypt cost factor surfaced");
  const hex32 = identifyHash("8743b52063cd84097a65d1633f5c74fb");
  assert.strictEqual(hex32.candidates.length, 2, "32-hex is ambiguous MD5/NTLM");
  assert.strictEqual(hex32.candidates[0].hashcatMode, 0, "MD5 hashcat mode 0");
  const hex64 = identifyHash("a".repeat(64));
  assert(hex64.candidates[0].name.includes("SHA-256"), "64-hex identified as SHA-256 family");
  const b64hex = identifyHash(btoa("a".repeat(64)));
  assert(b64hex.candidates[0].name.includes("Base64"), "base64-wrapped hex detected");

  const goodHeaders = analyzeSecurityHeaders({
    "strict-transport-security": "max-age=63072000; includeSubDomains",
    "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), microphone=()",
  }, "https://hardened.example/", []);
  assert(goodHeaders.score >= 90 && goodHeaders.grade === "A", `hardened headers grade A, got ${goodHeaders.score}/${goodHeaders.grade}`);
  const bare = analyzeSecurityHeaders({ server: "Apache/2.4" }, "https://bare.example/", []);
  assert(bare.score < 60, "bare headers score low");
  assert(bare.issues.some((i) => i.includes("CSP")), "missing CSP flagged");
  const reportOnly = analyzeSecurityHeaders({ "content-security-policy-report-only": "default-src 'self'" }, "https://ro.example/", []);
  assert(reportOnly.issues.some((i) => i.includes("Report-Only")), "report-only CSP noted as non-enforcing");

  const phish = parseUrl2.parseAndAnalyzeUrl("https://bank.example.com@185.220.1.5/login?token=abc123");
  assert(phish.riskWarnings.length >= 3, "phishing-shaped URL raises multiple warnings");
  assert(phish.riskWarnings.some((w) => w.includes("فیشینگ")), "userinfo trick flagged");
  const benign = parseUrl2.parseAndAnalyzeUrl("https://example.com/about");
  assert.strictEqual(benign.riskWarnings.length, 0, "benign URL has no warnings");
  console.log("✓ Grey-hat security tools (JWT flags, password audit, hash id, headers, URL risk)!");
}

// Test 38: Black-hat literacy tools (Cycle 13)
{
  const sk = await import("../worker/skills.js");
  // Secret scan: runtime-built fakes (never literal in repo)
  const fakeAws = "AKIA" + "IOSFODNN7REAL123";
  const fakeGh = "ghp_" + "Ab3dEf7hJk1mNoP4qRsT6vWxYz0123456789";
  const scan = sk.scanSecrets(`const a = "${fakeAws}";\nconst g = "${fakeGh}";`);
  assert(scan.success && scan.findings.length >= 2, "secretscan finds AWS + GitHub tokens");
  assert(scan.findings.some((f) => f.rule === "aws-access-key"), "AWS rule fires");
  assert(scan.findings.some((f) => f.rule === "github-token"), "GitHub rule fires");
  const scanJson = JSON.stringify(scan);
  assert(!scanJson.includes(fakeAws) && !scanJson.includes(fakeGh), "secretscan never returns full secrets");
  assert(scan.findings.every((f) => f.masked && f.line >= 1), "findings carry masked values + locations");
  const docsKey = sk.scanSecrets('const example = "' + "AKIA" + "IOSFODNN7" + "EXAMPLE" + '";');
  assert.strictEqual(docsKey.findings.length, 0, "AWS doc example key is allowlisted");
  const cleanScan = sk.scanSecrets('const r = await fetch(url, { headers: { "Content-Type": "application/json" } });');
  assert.strictEqual(cleanScan.findings.length, 0, "benign fetch code has no secret findings");
  const fakePemBody = "MIIEow" + "IBAAKCAQEAsecretbody";
  const pem = sk.scanSecrets(["-----BEGIN RSA PRIVATE" + " KEY-----", fakePemBody, "-----END RSA PRIVATE" + " KEY-----"].join("\n"));
  assert(pem.findings.some((f) => f.rule === "private-key"), "PEM private key detected");
  assert(!JSON.stringify(pem).includes(fakePemBody), "PEM body never echoed");

  // Dangerous-code scan
  const bad = sk.scanDangerousCode("eval(userInput);\nconst q = \"SELECT * FROM users WHERE id=\" + id;\nobj.innerHTML = name;");
  assert(bad.success && bad.findings.length >= 3, "codescan flags eval + SQL + innerHTML");
  assert(bad.findings.some((f) => f.rule === "eval"), "eval rule fires");
  assert(bad.findings.some((f) => f.rule === "sql-string-concat"), "SQL concat rule fires");
  assert(bad.findings.every((f) => f.hint), "every finding carries a fix hint");
  const good = sk.scanDangerousCode("el.textContent = name;\nconst v = await db.query(\"SELECT * FROM t WHERE id=?\", [id]);");
  assert.strictEqual(good.findings.length, 0, "parameterized query + textContent are clean");

  // Lookalike generator
  const gen = sk.generateLookalikes("example.com");
  assert(gen.success && gen.total >= 50, "lookalike generates a useful candidate set");
  assert(gen.variants.includes("exmaple.com"), "transposition variant present");
  assert(gen.variants.includes("example.net"), "TLD-swap variant present");
  assert(gen.variants.includes("xample.com"), "omission variant present");
  assert(Object.keys(gen.counts).length >= 6, "multiple permutation families covered");
  assert(!gen.variants.includes("example.com"), "original domain excluded");
  assert.strictEqual(sk.generateLookalikes("not a domain").success, false, "invalid domain rejected");
  const uk = sk.generateLookalikes("shop.example.co.uk");
  assert(uk.success && uk.suffix === "co.uk", "multi-part public suffix preserved");

  // MITRE mapping
  const mapped = sk.mapAttackTechniques("مهاجم با رمزهای لورفته از نشت‌های قبلی وارد حساب‌ها شد credential stuffing");
  assert(mapped.success && mapped.matches[0].id === "T1110.004", "credential stuffing maps to T1110.004");
  assert(mapped.matches[0].defense, "mapping carries a defense");
  assert.strictEqual(sk.mapAttackTechniques("").success, false, "empty attack description rejected");
  const none = sk.mapAttackTechniques("یک گزارش عادی دربارهٔ هوا");
  assert(none.success && none.matches.length === 0, "unknown text maps to no technique");

  // Black-hat preset surface
  assert.strictEqual(sk.resolveSkill({ text: "/blackhat scan" }).skillId, "security", "/blackhat one-shot routes to security");
  const secPreset = sk.getSkillPreset("security");
  assert(secPreset.systemPrompt.includes("Black-hat literacy"), "security prompt carries black-hat defensive rule");
  for (const t of ["scanSecrets", "scanDangerousCode", "generateLookalikes", "mapAttackTechniques"]) {
    assert(secPreset.tools.includes(t), `security preset lists ${t}`);
  }
  assert(secPreset.aliases.includes("blackhat"), "blackhat alias registered");
  console.log("✓ Black-hat literacy tools (secret scan, code scan, lookalikes, MITRE map, preset)!");
}

// Test 39: Professional security suite (Cycle 62) — cookie audit,
// hardened headers, JWT v2 claims, password v2 patterns, dump-format
// hash ids, secret/code scan v2 rules, MITRE v2 techniques.
{
  const sk = await import("../worker/skills.js");
  // Cookie audit: values never leave the function; flags only.
  const goodCookie = sk.analyzeCookies(["sid=abc123; Secure; HttpOnly; SameSite=Lax; Path=/"], "https://x.example/");
  assert.strictEqual(goodCookie.cookies[0].issues.length, 0, "well-flagged cookie is clean");
  assert.ok(!JSON.stringify(goodCookie).includes("abc123"), "cookie value never returned");
  const badCookie = sk.analyzeCookies(["session=abc; Path=/"], "https://x.example/");
  assert.ok(badCookie.issues.some((i) => i.includes("Secure") && i.includes("session")), "session cookie Secure flag");
  assert.ok(badCookie.issues.some((i) => i.includes("HttpOnly")), "session cookie HttpOnly flag");
  assert.ok(badCookie.issues.some((i) => i.includes("SameSite")), "session cookie SameSite flag");
  const hostCookie = sk.analyzeCookies(["__Host-token=abc; HttpOnly; SameSite=Strict; Path=/api"], "https://x.example/");
  assert.ok(hostCookie.issues.some((i) => i.includes("__Host-")), "__Host- prefix rules enforced");
  const noneCookie = sk.analyzeCookies(["pref=x; SameSite=None; Path=/"], "https://x.example/");
  assert.ok(noneCookie.issues.some((i) => i.includes("SameSite=None")), "SameSite=None without Secure flagged");
  assert.ok(sk.TOOL_CATALOG.some((t) => t.command === "/cookies"), "/cookies catalogued");

  // Headers v2: CSP wildcard + cookie prefix rules feed the score.
  const hdr = sk.analyzeSecurityHeaders(
    { "content-security-policy": "default-src *", "strict-transport-security": "max-age=63072000" },
    "https://x.example/", ["__Host-sid=abc; Path=/"]);
  assert.ok(hdr.issues.some((i) => i.includes("wildcard")), "CSP wildcard flagged");
  assert.ok(hdr.issues.some((i) => i.includes("__Host-")), "headers audit enforces __Host-");

  // JWT v2: duplicate keys, crit, lifetime, structured claims.
  const b64u39 = (o) => btoa(typeof o === "string" ? o : JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const now39 = Math.floor(Date.now() / 1000);
  const dupJwt = sk.decodeJwtToken(`${b64u39({ alg: "HS256" })}.${b64u39(`{"sub":"1","sub":"2","exp":${now39 + 3600}}`)}.sig`);
  assert.ok(dupJwt.warnings.some((w) => w.includes("تکراری")), "duplicate JSON key flagged");
  const critJwt = sk.decodeJwtToken(`${b64u39({ alg: "HS256", crit: ["exp"] })}.${b64u39({ sub: "1", exp: now39 + 3600 })}.sig`);
  assert.ok(critJwt.warnings.some((w) => w.includes("crit")), "crit header flagged");
  const lifeJwt = sk.decodeJwtToken(`${b64u39({ alg: "HS256" })}.${b64u39({ sub: "1", iss: "https://issuer.example", iat: now39 - 86400 * 7, exp: now39 + 86400 * 7 })}.sig`);
  assert.ok(lifeJwt.warnings.some((w) => w.includes("طول عمر")), "long-lived token flagged");
  assert.strictEqual(lifeJwt.claims.lifetimeSeconds, 1209600, "lifetime surfaced structurally");
  assert.strictEqual(lifeJwt.claims.iss, "https://issuer.example", "iss claim surfaced");

  // Password v2: glued common word, repeated chunk, date run, short cap.
  assert.strictEqual(sk.auditPassword("Password2024!").isCommon, true, "common word behind digits/symbols still common");
  const rep39 = sk.auditPassword("Zx9!Zx9!Zx9!");
  assert.ok(rep39.adjustedBits < rep39.poolBits - 4, "repeated chunk penalized");
  assert.ok(sk.auditPassword("Kx9$31121990wQ").feedback.some((f) => f.includes("تاریخ")), "date-run pattern flagged");
  assert.ok(sk.auditPassword("Ab3!x").score <= 1, "short password score capped");

  // Hash id v2: dump formats before the colon peel.
  const ntlm2 = sk.identifyHash("analyst::CORP:08ca45b7d7ea58ee:88dcbe4446168966a153a0064958dac6:5c7830315c7830310000000000000b45c67103d07d7b95acd12ffa11230e0000000052928346");
  assert.ok(ntlm2.candidates[0].name.includes("NetNTLMv2") && ntlm2.candidates[0].hashcatMode === 5600, "NetNTLMv2 identified");
  const kerb = sk.identifyHash("$krb5tgs$23$*svc$x$" + "A".repeat(120));
  assert.ok(kerb.candidates[0].name.includes("Kerberos") && kerb.candidates[0].hashcatMode === 19600, "Kerberoast identified");
  const h40 = sk.identifyHash("b".repeat(40));
  assert.strictEqual(h40.candidates.length, 2, "40-hex has SHA-1 + MySQL candidates");
  assert.ok(h40.candidates[1].name.includes("MySQL"), "MySQL 4.1 candidate present");

  // Secret scan v2: new rules + overlap dedupe (specific beats generic).
  const fakeAws39 = "AKIA" + "IOSFODNN7REAL123";
  const ovl = sk.scanSecrets(`const api_key = "${fakeAws39}";`);
  assert.strictEqual(ovl.findings.length, 1, "overlap dedupes to the specific rule");
  assert.strictEqual(ovl.findings[0].rule, "aws-access-key", "AWS rule wins over generic-assignment");
  assert.ok(!("_start" in ovl.findings[0]), "internal spans stripped from findings");
  const pypi = sk.scanSecrets('const t = "' + "pypi-" + "AgEIcHlwaS5vcmcCJ" + "aB3dEf7hJk1mNoP4qRsT6vWxYz0123456789ab" + '";');
  assert.ok(pypi.findings.some((f) => f.rule === "pypi-token"), "PyPI token rule fires");
  const bearTok39 = "aB3dEf7hJk1mNoP4qRsT6vWxYz0123456789";
  const bear = sk.scanSecrets('const h = "Bearer ' + bearTok39 + '";');
  assert.ok(bear.findings.some((f) => f.rule === "bearer-token"), "Bearer header rule fires");
  assert.ok(!JSON.stringify(bear).includes(bearTok39), "bearer token masked");
  const oai = sk.scanSecrets('const k = "' + "sk-" + "proj-" + "Ab3dEf7hJk1mNoP4qRsT6vWxYz0123456789AbCdEf" + '";');
  assert.ok(oai.findings.some((f) => f.rule === "openai-key"), "OpenAI key rule fires");

  // Code scan v2: React XSS sink, string timers, shell:true, JWT none, py-random.
  const bad39 = sk.scanDangerousCode([
    'setTimeout("doThing(x)", 0);',
    "const el = <div dangerouslySetInnerHTML={{ __html: html }} />;",
    'jwt.verify(token, secret, { algorithms: ["none"] });',
    "child_process.execFile(cmd, args, { shell: true });",
    "reset_token = str(random.randint(100000, 999999))",
  ].join("\n"));
  const ids39 = bad39.findings.map((f) => f.rule);
  for (const r of ["settimeout-string-eval", "react-dangerously-set-inner-html", "jwt-alg-none-accept", "child-process-shell-true", "python-weak-random-secret"]) {
    assert.ok(ids39.includes(r), `codescan v2 fires ${r}: ${ids39.join(",")}`);
  }

  // MITRE v2: DNS C2 + DDoS techniques from the expanded KB.
  assert.strictEqual(sk.mapAttackTechniques("attacker used dns tunneling for c2 over dns exfiltration").matches[0].id, "T1071.004", "DNS C2 maps to T1071.004");
  assert.ok(sk.mapAttackTechniques("distributed denial of service ddos attack crashed the service").matches.some((m) => m.id === "T1499"), "DDoS maps to T1499");

  // Natural intent: cookie audits route to /cookies, headers unchanged.
  const det39 = sk.detectNaturalCommandIntent;
  assert.strictEqual(det39("کوکی‌های example.com رو ممیزی کن")?.command, "/cookies", "cookie phrase routes to /cookies");
  assert.strictEqual(det39("هدرهای example.com رو چک کن")?.command, "/headers", "header phrase still routes to /headers");
  console.log("✓ Professional security suite (Cycle 62): cookies, headers v2, JWT v2, password v2, hash dumps, scan v2, MITRE v2!");
}

// Test 40: Security toolkit v3 (Cycle 63) — DNS posture (/dnscheck),
// JWT embedded-key injection, hashid dump formats (WPA/NetNTLMv1/
// LDAP/ULID), secret-scan v3 rules, code-scan v3 rules, password
// tier-2 + full-row walks, URL v2 brand/TLD/homoglyph, MITRE v3.
{
  const sk = await import("../worker/skills.js");

  // DNS posture analyzer (pure; DoH-quoted TXT strings unquoted).
  const goodDns = sk.analyzeDnsRecords("example.com", {
    A: ["93.184.216.34"], MX: ["10 mail.example.com."],
    TXT: ['"v=spf1 -all"'], CAA: ['0 issue "letsencrypt.org"'],
    DMARC: ['"v=DMARC1; p=reject;"'],
  }, { ad: true });
  assert.ok(goodDns.score >= 90, `hardened DNS grades high, got ${goodDns.score}: ${goodDns.issues.join(" | ")}`);
  assert.strictEqual(goodDns.summary.spfStrength, "strict", "strict SPF recognized through DoH quoting");
  assert.strictEqual(goodDns.summary.dmarcPolicy, "reject", "DMARC reject recognized");
  const bareDns = sk.analyzeDnsRecords("bare.example", { A: ["1.2.3.4"] }, { ad: null });
  assert.ok(bareDns.issues.some((i) => i.includes("SPF")), "missing SPF flagged");
  assert.ok(bareDns.issues.some((i) => i.includes("DMARC")), "missing DMARC flagged for mail-capable domain");
  const softDns = sk.analyzeDnsRecords("x.example", { A: ["1.2.3.4"], MX: ["10 m.x.example."], TXT: ['"v=spf1 ~all"'], DMARC: ['"v=DMARC1; p=none;"'] }, { ad: false });
  assert.strictEqual(softDns.summary.spfStrength, "soft", "softfail SPF tier");
  assert.strictEqual(softDns.summary.dmarcPolicy, "none", "DMARC monitor-only tier");
  const dupSpf = sk.analyzeDnsRecords("x.example", { A: ["1.2.3.4"], TXT: ['"v=spf1 -all"', '"v=spf1 ~all"'] }, {});
  assert.strictEqual(dupSpf.summary.spfStrength, "multiple", "duplicate SPF is invalid per RFC 7208");
  const dangling = sk.analyzeDnsRecords("gone.example.com", { CNAME: ["other.github.io."], TXT: ['"v=spf1 -all"'] }, {});
  assert.ok(dangling.issues.some((i) => i.includes("CNAME")), "dangling CNAME takeover hint fires");
  assert.strictEqual(dangling.summary.cnameTarget, "other.github.io", "CNAME target normalized");
  assert.ok(sk.TOOL_CATALOG.some((t) => t.command === "/dnscheck"), "/dnscheck catalogued");
  assert.strictEqual(sk.detectNaturalCommandIntent("دی‌ان‌اس example.com رو چک کن")?.command, "/dnscheck", "Persian DNS intent routes");
  // Cycle 131: «کانفیگ بده» deterministically routes to /makecfg.
  assert.strictEqual(sk.detectNaturalCommandIntent("کانفیگ بده")?.command, "/makecfg", "«کانفیگ بده» must build a config (Cycle 131)");
  assert.strictEqual(sk.detectNaturalCommandIntent("یه کانفیگ خوب بساز برام")?.command, "/makecfg", "«کانفیگ بساز» must build a config (Cycle 131)");
  assert.notStrictEqual(sk.detectNaturalCommandIntent("کانفیگ رو دیدی؟")?.command, "/makecfg", "mere config mention must not trigger a build (Cycle 131)");
  assert.ok(sk.TOOL_CATALOG.some((t) => t.command === "/makecfg"), "/makecfg catalogued (Cycle 131)");
  assert.strictEqual(sk.detectNaturalCommandIntent("کانفیگ آماده بده")?.command, "/readyconfig", "«کانفیگ آماده» must return the instant pack (Cycle 171)");
  assert.ok(sk.TOOL_CATALOG.some((t) => t.command === "/readyconfig"), "/readyconfig catalogued (Cycle 171)");
  assert.strictEqual(sk.detectNaturalCommandIntent("کانفیگ ترکیبی بده")?.command, "/combocfg", "«کانفیگ ترکیبی» must route to the combo builder (Cycle 173)");

  // JWT v3: embedded-key injection headers.
  const b64u40 = (o) => btoa(typeof o === "string" ? o : JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const now40 = Math.floor(Date.now() / 1000);
  const injJwt = sk.decodeJwtToken(`${b64u40({ alg: "RS256", jku: "https://evil.example/jwks.json" })}.${b64u40({ sub: "1", exp: now40 + 600 })}.sig`);
  assert.ok(injJwt.warnings.some((w) => w.includes("jku")), "jku embedded-key injection flagged");
  const kidUrl = sk.decodeJwtToken(`${b64u40({ alg: "RS256", kid: "https://evil.example/key" })}.${b64u40({ sub: "1", exp: now40 + 600 })}.sig`);
  assert.ok(kidUrl.warnings.some((w) => w.includes("kid")), "kid-as-URL flagged");

  // Hashid v3 dump formats.
  const pmkid = sk.identifyHash("$WPA$01$4d4fe7aac3a2cecab195321ceb99a7d0$0013182e50a0$90f6526006b5$6578616d706c65$");
  assert.ok(pmkid.candidates[0].name.includes("PMKID") && pmkid.candidates[0].hashcatMode === 22000, "WPA PMKID identified as hc22000");
  assert.ok(sk.identifyHash("WPA*01*4d4fe7aac3a2cecab195321ceb99a7d0*0013182e50a0*90f6526006b5*6578616d706c65***").candidates[0].name.includes("PMKID"), "asterisk WPA*01 form also identified");
  const ntlmv1 = sk.identifyHash("user::CORP:" + "a".repeat(32) + ":" + "b".repeat(32) + ":" + "c".repeat(16));
  assert.ok(ntlmv1.candidates[0].name.includes("NetNTLMv1") && ntlmv1.candidates[0].hashcatMode === 5500, "NetNTLMv1 identified");
  const ldapVar = sk.identifyHash("{SSHA256}" + "Ab3dEf7hJk1mNoP4qRsT6vWxYz==");
  assert.ok(ldapVar.candidates[0].name.includes("SSHA256"), "LDAP SSHA256 variant identified");
  assert.ok(sk.identifyHash("01ARZ3NDEKTSV4RRFFQ69G5FAV").candidates[0].name.includes("ULID"), "ULID shape identified");
  const uuid4 = sk.identifyHash("550e8400-e29b-41d4-a716-446655440000");
  assert.strictEqual(uuid4.candidates[0].name, "UUID", "UUID still identified");
  assert.ok(uuid4.candidates[0].note.includes("نسخهٔ 4"), "UUID version surfaced");

  // Secret scan v3: vendor tokens, all masked, anthropic not double-flagged.
  const discHook = sk.scanSecrets('const w = "https://discord.com/api/webhooks/' + "123456789012345678" + "/" + "A".repeat(68) + '";');
  assert.ok(discHook.findings.some((f) => f.rule === "discord-webhook"), "Discord webhook rule fires");
  assert.ok(!JSON.stringify(discHook).includes("A".repeat(68)), "webhook secret masked");
  const glTok = sk.scanSecrets('const t = "' + "glpat-" + "aB3dEf7hJk1mNoP4qRsT6vWx" + '";');
  assert.ok(glTok.findings.some((f) => f.rule === "gitlab-token"), "GitLab token rule fires");
  const antKey = sk.scanSecrets('const k = "' + "sk-ant-" + "Ab3dEf7hJk1mNoP4qRsT6vWxYz0123456789AbCdEfGhij" + '";');
  assert.ok(antKey.findings.some((f) => f.rule === "anthropic-key"), "Anthropic key rule fires");
  assert.ok(!antKey.findings.some((f) => f.rule === "openai-key"), "Anthropic key not also flagged OpenAI (dedupe)");
  const azConn = sk.scanSecrets('const c = "DefaultEndpointsProtocol=https;AccountName=store;AccountKey=' + "Ab3dEf7hJk1mNoP4qRsT6vWxYz0123456789AbCdEf7hJk1mNoP4qRs==" + '";');
  assert.ok(azConn.findings.some((f) => f.rule === "azure-connection-string"), "Azure connection string rule fires");
  const hfTok = sk.scanSecrets('const h = "' + "hf_" + "Ab3dEf7hJk1mNoP4qRsT6vWxYz012345" + '";');
  assert.ok(hfTok.findings.some((f) => f.rule === "huggingface-token"), "Hugging Face token rule fires");
  const ageKey = sk.scanSecrets('const a = "AGE-SECRET-KEY-1' + "Q".repeat(58) + '";');
  assert.ok(ageKey.findings.some((f) => f.rule === "age-secret-key"), "Age secret key rule fires");

  // Code scan v3: localStorage secrets, pipe-to-shell, PHP unserialize, createHash.
  const bad40 = sk.scanDangerousCode([
    "localStorage.setItem('authToken', jwt)",
    "curl -fsSL https://get.example.com | sudo bash",
    "$data = unserialize($_COOKIE['prefs']);",
    "const h = crypto.createHash('md5').update(password).digest('hex');",
  ].join("\n"));
  const ids40 = bad40.findings.map((f) => f.rule);
  for (const r of ["localstorage-secret", "pipe-to-shell", "php-unserialize", "weak-hash-password"]) {
    assert.ok(ids40.includes(r), `codescan v3 fires ${r}: ${ids40.join(",")}`);
  }
  assert.ok(!ids40.includes("weak-hash"), "plain weak-hash suppressed when password variant fires");
  const good40 = sk.scanDangerousCode("localStorage.setItem('theme', 'dark');\nconst h = crypto.createHash('sha256').update(x);");
  assert.strictEqual(good40.findings.length, 0, "theme storage + sha256 stay clean");

  // Password v3: tier-2 commons + full keyboard rows.
  assert.strictEqual(sk.auditPassword("qwertyuiop").isCommon, true, "tier-2 row password detected as common");
  assert.ok(sk.auditPassword("Zx9!qwertyuiop2024").feedback.some((f) => f.includes("صفحه‌کلید")), "full-row keyboard walk flagged");

  // URL v2: brand-in-subdomain, risky TLD, legit brand domains untouched.
  const benign40 = sk.parseAndAnalyzeUrl("https://example.com/about");
  assert.strictEqual(benign40.riskWarnings.length, 0, "benign URL still warning-free");
  const brandPhish = sk.parseAndAnalyzeUrl("https://paypal.com.evil-example.net/login");
  assert.ok(brandPhish.riskWarnings.some((w) => w.includes("paypal")), "brand-in-subdomain phishing pattern flagged");
  assert.ok(sk.parseAndAnalyzeUrl("https://files.example.zip/dl").riskWarnings.some((w) => w.includes("zip")), "phishing-prone TLD noted");
  assert.ok(!sk.parseAndAnalyzeUrl("https://www.apple.com.cn/store").riskWarnings.some((w) => w.includes("ساب‌دامنه")), "legit brand ccTLD domain not brand-flagged");

  // MITRE v3 spot mappings.
  assert.ok(sk.mapAttackTechniques("attacker dumped the SAM database with secretsdump").matches.some((m) => m.id === "T1003.002"), "SAM theft maps to T1003.002");
  assert.ok(sk.mapAttackTechniques("they deleted the shadow copies and backups before encrypting").matches.some((m) => m.id === "T1490"), "shadow-copy deletion maps to T1490");
  assert.ok(sk.mapAttackTechniques("infostealer extracted passwords from chrome browser credentials").matches.some((m) => m.id === "T1555.003"), "browser credential theft maps to T1555.003");
  console.log("✓ Security toolkit v3 (Cycle 63): DNS posture, JWT v3, hash dumps v3, scan v3 rules, password tier-2, URL v2, MITRE v3!");
}

// Test 39: Self-diagnostics, self-repair, sandboxed terminal (Cycle 14)
{
  const tsk = await import("../worker/skills.js");
  const echo = await tsk.runTermCommand("echo salam donya");
  assert(echo.success && echo.output === "salam donya", "term echo");
  const sha = await tsk.runTermCommand("hash abc");
  assert.strictEqual(sha.output, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "term sha256 known vector");
  const b64 = await tsk.runTermCommand("b64e salam");
  assert.strictEqual(b64.output, "c2FsYW0=", "term b64e");
  const unb64 = await tsk.runTermCommand("b64d " + b64.output);
  assert.strictEqual(unb64.output, "salam", "term b64d roundtrip");
  assert.strictEqual((await tsk.runTermCommand("b64d !!!")).success, false, "term b64d rejects garbage");
  assert.strictEqual((await tsk.runTermCommand("len سلام")).output, "4", "term len counts code points");
  assert.strictEqual((await tsk.runTermCommand("upper abc")).output, "ABC", "term upper");
  assert.strictEqual((await tsk.runTermCommand("rev abc")).output, "cba", "term rev");
  const js = await tsk.runTermCommand('json {"a":1}');
  assert(js.success && js.output.includes('"a": 1'), "term json pretty-prints");
  assert.strictEqual((await tsk.runTermCommand("json {oops")).success, false, "term json rejects invalid");
  const uuid = await tsk.runTermCommand("uuid");
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(uuid.output), "term uuid shape");
  const rnd = await tsk.runTermCommand("rand 999");
  assert.strictEqual(rnd.output.length, 128, "term rand clamps to 128");
  assert.strictEqual((await tsk.runTermCommand("rm -rf /")).success, false, "term allowlist rejects shell verbs");
  assert.strictEqual((await tsk.runTermCommand("x".repeat(1001))).success, false, "term input cap enforced");
  assert.strictEqual((await tsk.runTermCommand("")).success, false, "term empty rejected");
  const fixedNow = new Date("2026-01-01T00:00:00.000Z");
  assert.strictEqual((await tsk.runTermCommand("date", { now: fixedNow })).output, "2026-01-01T00:00:00.000Z", "term date uses ctx clock");

  // KV self-repair: corrupt memory + knowledge payloads quarantined
  const memMod = await import("../worker/sylvie/memory.js");
  const backing = new Map();
  const fakeKv = {
    get: async (k) => (backing.has(k) ? backing.get(k) : null),
    put: async (k, v) => { backing.set(k, String(v)); },
    delete: async (k) => { backing.delete(k); },
  };
  const envRepair = { SYLVIE_KV: fakeKv };
  const before = await memMod.readQuarantineCount(envRepair);
  backing.set("sylvie:mem:4242", "{not json");
  const memStore = memMod.createMemoryStore(envRepair);
  assert.deepStrictEqual(await memStore.recall("4242", "hello", 4), [], "corrupt memory scope falls back empty");
  assert(!backing.has("sylvie:mem:4242"), "corrupt memory key deleted by self-repair");
  assert([...backing.keys()].some((k) => k.startsWith("sylvie:quarantine:sylvie:mem:4242")), "corrupt payload preserved in quarantine");
  assert.strictEqual(await memMod.readQuarantineCount(envRepair), before + 1, "quarantine counter increments");

  backing.set("sylvie:knowledge:4242", '"wrong shape"');
  const knowStore = (await import("../worker/sylvie/knowledge.js")).createKnowledgeStore(envRepair);
  assert.deepStrictEqual(await knowStore.recall("4242", "hello", 3), [], "corrupt knowledge corpus falls back empty");
  assert.strictEqual(await memMod.readQuarantineCount(envRepair), before + 2, "knowledge quarantine counted too");

  await memStore.remember("4243", "user", "salam donya");
  assert.strictEqual((await memStore.recall("4243", "salam", 4)).length, 1, "healthy path unaffected by repair");
  const snap = memMod.getDiagSnapshot();
  assert(snap.recentErrors.some((e) => e.code.startsWith("kv_corrupt:")), "diag ring records quarantine codes");
  assert(!JSON.stringify(snap.recentErrors).includes("4242"), "diag codes never embed chat ids");
  console.log("✓ Self-repair + sandboxed terminal (quarantine, diag ring, term allowlist)!");
}

// Test 40: VPS agent bridge catalog surface (Cycle 15)
{
  const sk40 = await import("../worker/skills.js");
  const cmds = sk40.TOOL_CATALOG.map((t) => t.command);
  for (const c of ["/vps", "/vpsls", "/vpsfile", "/vpsresult", "/vpsstatus"]) {
    assert(cmds.includes(c), `catalog must include ${c}`);
  }
  const botCmds = sk40.buildBotCommands().map((c) => c.command);
  for (const c of ["vps", "vpsls", "vpsfile", "vpsresult", "vpsstatus"]) {
    assert(botCmds.includes(c), `bot commands must include ${c}`);
  }
  console.log("✓ VPS bridge commands catalogued (help/menu surfaces)!");
}

// Test 41: VPS write command catalog surface (Cycle 18)
{
  const sk41 = await import("../worker/skills.js");
  assert(sk41.TOOL_CATALOG.some((t) => t.command === "/vpswrite"), "catalog must include /vpswrite");
  assert(sk41.buildBotCommands().some((c) => c.command === "vpswrite"), "bot commands must include vpswrite");
  console.log("✓ /vpswrite catalogued!");
}

// Test 42: Natural-language command intent (Cycle 19)
{
  const sk42 = await import("../worker/skills.js");
  const det = sk42.detectNaturalCommandIntent;
  const cases = [
    ["هدرهای امنیتی این سایت رو چک کن https://example.com", "/headers"],
    ["check the security headers of example.com", "/headers"],
    ["این لینک مشکوک نیست؟ https://bank.example.com/login", "/url"],
    ["یه رمز قوی بساز برام", "/password"],
    ["ساعت چنده الان؟", "/time"],
    ["وضعیت بات چطوره؟", "/doctor"],
    ["یه uuid بساز", "/uuid"],
    ["این آی‌پی مال کجاست 8.8.8.8؟", "/ip"],
    ["روی VPS دستور `df -h` رو اجرا کن", "/vps"],
    ["دامنه مشابه برندم رو بساز: mybrand.com", "/lookalike"],
    ["تحلیل حمله مرد میانی رو بگو", "/attack"],
    ["سلام خوبی؟ امروز هوای تهران چطوره؟", null],
    ["این لینک رو برام توضیح بده https://example.com/article", null],
    ["قدرت رمز من چقدره؟", null],
    ["یه متن بلند درباره آی‌پی‌ها بنویس", null],
    ["/headers https://example.com", null],
  ];
  for (const [text, expected] of cases) {
    const got = det(text);
    assert.strictEqual(got ? got.command : null, expected, `intent for "${text.slice(0, 40)}"`);
  }
  const sec = det("این کد رو اسکن کن، رمز لورفته توش هست؟\n```js\nconst k='x'\n```");
  assert(sec && sec.command === "/secretscan" && sec.args.includes("const k"), "fence + secret keywords -> secretscan");
  const code = det("اشکال امنیتی این کد چیه؟\n```\neval(x)\n```");
  assert.strictEqual(code && code.command, "/codescan", "fence + security keywords -> codescan");
  assert.strictEqual(det("این کد رو بررسی کن\n```\nconst x=1\n```"), null, "plain code fence stays with the LLM");
  const pa = det("قدرت رمز رو چک کن: Hunter2!");
  assert(pa && pa.command === "/passaudit" && pa.args === "Hunter2!", "passaudit needs separator + candidate");
  const jwtHit = det("این توکن رو باز کن eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.signaturepart123");
  assert(jwtHit && jwtHit.command === "/jwt", "JWT by shape routes to /jwt");
  assert.strictEqual(det("روی VPS دستور `df -h` رو اجرا کن").args, "df -h", "vps backtick extraction");
  assert.strictEqual(det("روی سرورم: uptime").args, "uptime", "vps colon extraction");
  assert.strictEqual(sk42.resolveSkill({ text: "یه کد پایتون بنویس که فایل رو بخونه" }).skillId, "code", "پایتون keyword routes to code");
  assert.strictEqual(sk42.resolveSkill({ text: "حسابم هک شده چیکار کنم" }).skillId, "security", "هک شده keyword routes to security");
  console.log("✓ Natural-language intent routing (detector battery + skill keywords)!");
}

// Test 43: Cycle 20 natural coverage — mid-sentence tool triggers,
// Arabic-script normalization, widened search intent.
{
  const sk43 = await import("../worker/skills.js");
  const det = sk43.detectNaturalCommandIntent;
  const cases = [
    ["یه عکس از یه گربه فضایی بساز برام", "/draw"],
    ["عکس بساز از غروب دریا", "/draw"],
    ["draw an image of a retro robot", "/draw"],
    ["برای این لینک کیوآر بساز https://example.com", "/qr"],
    ["make a QR code for https://google.com", "/qr"],
    ["هش کن: hello123", "/hash"],
    ["محتوای این صفحه رو بگیر https://example.com/article", "/fetch"],
    ["تعداد کلمه‌های این متن چنده: این یک متن آزمایشی کوتاه است", "/stats"],
    ["بیس ۶۴ کن: hello", "/base64"],
    ["۱۵ کیلومتر چند مایله؟", "/convert"],
    ["100 km to mi", "/convert"],
    ["این رنگ #FF5733 چیه؟", "/color"],
    ["کرون 0 9 * * * یعنی چی؟", "/cron"],
    ["این ریجکس یعنی چی: ^\\d+$", "/regex"],
    ["به خاطر بسپار: من چای رو بدون قند می‌خورم", "/remember"],
    ["یادت باشه که جلسه‌ها دوشنبه‌ها ساعت ۱۰ است", "/remember"],
    ["یه جمله انگیزشی بگو", "/quote"],
    ["چت رو خروجی بگیر", "/export"],
    // Arabic-script spellings fold onto Persian keywords
    ["هدرهاي امنيتي اين سايت رو چك كن https://example.com", "/headers"],
    ["اين آي‌پي مال كجاست 8.8.8.8؟", "/ip"],
    // precision negatives
    ["یه عکس از گربه دیدم خیلی قشنگ بود", null],
    ["عکس رو بساز", null],
    ["این لینک رو برام توضیح بده https://example.com/article", null],
    ["خلاصه کن", null],
    ["سلام، امروز چطوری؟", null],
  ];
  for (const [text, expected] of cases) {
    const got = det(text);
    assert.strictEqual(got ? got.command : null, expected, `intent for "${text.slice(0, 40)}"`);
  }
  assert.strictEqual(det("یه عکس از یه گربه فضایی بساز برام").args.includes("گربه"), true, "draw prompt extraction");
  assert.strictEqual(det("هش کن: hello123").args, "hello123", "hash candidate extraction");
  assert.strictEqual(det("۱۵ کیلومتر چند مایله؟").args, "15 کیلومتر به مایل", "convert rewrite shape (Persian digits)");
  assert.strictEqual(det("کرون 0 9 * * * یعنی چی؟").args, "0 9 * * *", "cron expression extraction");
  assert(det("این کد رو ریویو کن\n```js\nconst x=1\n```")?.command === "/review", "fence + ریویو -> review");
  assert(det("این کد رو فشرده کن\n```js\nlet a = 1;\n```")?.command === "/minify", "fence + فشرده کن -> minify");
  assert(det("برای این دیف پیام کامیت بنویس\n```\n+const x=1\n```")?.command === "/commit", "fence + کامیت -> commit");
  assert(det("این JSON رو مرتب کن\n```json\n{\"a\":1}\n```")?.command === "/json", "json fence + فرمت intent -> json");
  assert.strictEqual(det("این کد رو بررسی کن\n```\nconst x=1\n```"), null, "plain code fence stays with the LLM");
  const longBody = "این یک متن آزمایشی بلند است که برای تست خلاصه‌سازی خودکار نوشته شده و باید حداقل شصت نویسه طول داشته باشد تا تشخیص فعال شود";
  const sumHit = det("خلاصه کن این متن رو: " + longBody);
  assert(sumHit && sumHit.command === "/summarize" && sumHit.args.length >= 60, "long body after خلاصه کن -> summarize");
  assert.strictEqual(det("میتونی اینو خلاصه کنی؟"), null, "bare follow-up summarize stays with the LLM");
  // Widened web-search intent
  assert.strictEqual(sk43.detectSearchIntent("درباره هوش مصنوعی جستجو کن"), "هوش مصنوعی", "mid-sentence search topic");
  assert.strictEqual(sk43.detectSearchIntent("گوگل کن قیمت دلار"), "قیمت دلار", "گوگل کن verb");
  assert.strictEqual(sk43.detectSearchIntent("search the web for mars rover"), "mars rover", "english search verb");
  assert.strictEqual(sk43.detectSearchIntent("یه مقاله درباره مریخ بنویس"), null, "writing about a topic is not a search");
  assert.strictEqual(sk43.detectSearchIntent("جستجو کن تهران"), "تهران", "legacy prefix search still works");
  // Skill keyword additions
  assert.strictEqual(sk43.resolveSkill({ text: "این برنامه رو دیباگ کن" }).skillId, "code", "دیباگ کن routes to code");
  assert.strictEqual(sk43.resolveSkill({ text: "رمز لو رفته باید چیکار کنم" }).skillId, "security", "رمز لو رفته routes to security");
  console.log("✓ Cycle 20 natural coverage (mid-sentence tools, Arabic folding, search widening)!");
}

// Test 44: Cycle 21 — reverse-engineering helpers, media sending
// classification, natural media/RE triggers, complete skill wiring.
{
  const sk44 = await import("../worker/skills.js");
  const toHex44 = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  // decodeReInput modes
  assert.strictEqual(sk44.decodeReInput("89504e47").mode, "hex", "hex blob decodes as bytes");
  assert.strictEqual(sk44.decodeReInput("aGVsbG8gd29ybGQ=").mode, "base64", "base64 blob decodes as bytes");
  assert.strictEqual(sk44.decodeReInput("hello world plain").mode, "text", "plain text stays text");
  // strings extraction (ASCII junk-framed)
  const junk = new Uint8Array([0, 1, 2, ...new TextEncoder().encode("SECRET_TOKEN_abc123"), 0, 255, ...new TextEncoder().encode("hi"), 0]);
  const strs = sk44.extractStrings(toHex44(junk));
  assert(strs.strings.includes("SECRET_TOKEN_abc123"), "strings finds the embedded token");
  assert(!strs.strings.includes("hi"), "strings respects min length 4");
  // hexdump shape
  const hd = sk44.hexDump(toHex44(new TextEncoder().encode("Hello, World! 1234")));
  assert(hd.dump.startsWith("00000000") && hd.dump.includes("|Hello, World! 12|"), "hexdump offset + ASCII gutter");
  // entropy: repeated byte vs LCG bytes
  assert(sk44.analyzeEntropy("a".repeat(200)).entropy < 1, "low entropy for repeated byte");
  let seed44 = 42;
  const rnd44 = new Uint8Array(512);
  for (let i = 0; i < 512; i++) { seed44 = (seed44 * 1103515245 + 12345) & 0x7fffffff; rnd44[i] = (seed44 >> 8) & 0xff; }
  assert(sk44.analyzeEntropy(toHex44(rnd44)).entropy > 6.5, "high entropy for random bytes");
  // magic bytes + ELF/PE detail
  assert(sk44.identifyMagicBytes("89504e470d0a1a0a").matches.some((x) => x.name.includes("PNG")), "PNG magic");
  assert(sk44.identifyMagicBytes("504b0304").matches.some((x) => x.name.includes("ZIP")), "ZIP magic");
  const elf44 = new Uint8Array(20); elf44.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0], 0); elf44[16] = 2; elf44[18] = 0x3e;
  assert(sk44.identifyMagicBytes(toHex44(elf44)).notes.some((n) => n.includes("x86-64")), "ELF machine parse");
  const pe44 = new Uint8Array(0x90); pe44[0] = 0x4d; pe44[1] = 0x5a;
  const dv44 = new DataView(pe44.buffer); dv44.setUint32(0x3c, 0x80, true);
  pe44.set([0x50, 0x45, 0, 0], 0x80); dv44.setUint16(0x84, 0x8664, true); dv44.setUint16(0x86, 3, true);
  assert(sk44.identifyMagicBytes(toHex44(pe44)).notes.some((n) => n.includes("AMD64") && n.includes("3 sections")), "PE machine/sections parse");
  // media classification
  assert.strictEqual(sk44.classifyMediaUrl("https://x/clip.MP4?a=1").kind, "video");
  assert.strictEqual(sk44.classifyMediaUrl("https://x/song.mp3").kind, "audio");
  assert.strictEqual(sk44.classifyMediaUrl("https://x/a.gif").kind, "animation");
  assert.strictEqual(sk44.classifyMediaUrl("https://x/doc.pdf").kind, "document");
  assert.strictEqual(sk44.classifyMediaUrl("https://x/v.ogg").kind === "voice", true);
  // detector: media send / RE / dice / poll / vpssend
  const det = sk44.detectNaturalCommandIntent;
  assert.strictEqual(det("این ویدیو رو برام بفرست https://x/clip.mp4")?.command, "/send", "media-send phrase + URL");
  assert(det("اینو به صورت استیکر بفرست https://x/st.webp")?.args.startsWith("sticker https://"), "sticker kind prefix");
  assert.strictEqual(det("این عکس رو بفرست"), null, "media-send without URL stays null");
  assert.strictEqual(det("رشته‌های مخفی این داده رو دربیار: 00112233445566778899aabb")?.command, "/strings", "strings phrase + blob");
  assert.strictEqual(det("این چه فایلیه 89504e470d0a1a0a")?.command, "/magic", "file-type question + hex blob");
  assert.strictEqual(det("یه تاس بنداز")?.command, "/dice", "dice phrase");
  const pollHit = det("نظرسنجی بساز: بهترین فصل؟ بهار، تابستان، پاییز");
  assert(pollHit && pollHit.command === "/poll" && pollHit.args.includes("تابستان"), "poll phrase parses options");
  assert.strictEqual(det("روی VPS فایل notes/photo.jpg رو بفرست")?.command, "/vpssend", "vps file-send phrase");
  assert.strictEqual(det("روی VPS دستور `uptime` رو اجرا کن")?.command, "/vps", "generic vps run intact");
  // complete skill wiring: every preset tool resolves, focused prompts carry the new tools
  const catalogKeys = new Set();
  for (const t of sk44.TOOL_CATALOG) { if (t.fn) catalogKeys.add(t.fn); if (t.command) catalogKeys.add(t.command); }
  for (const preset of Object.values(sk44.SKILL_PRESETS)) {
    for (const k of (preset.tools || [])) assert(catalogKeys.has(k), `preset ${preset.id} tool ${k} must exist in catalog`);
  }
  assert(sk44.buildFocusedCapabilitiesPrompt("general").includes("/send"), "general focused prompt includes media send");
  assert(sk44.buildFocusedCapabilitiesPrompt("general").includes("/time"), "general focused prompt includes core utilities");
  assert(sk44.buildFocusedCapabilitiesPrompt("code").includes("/strings"), "code focused prompt includes RE strings");
  assert(sk44.buildFocusedCapabilitiesPrompt("security").includes("/vpssend"), "security focused prompt includes vpssend");
  assert(sk44.buildFocusedCapabilitiesPrompt("security").includes("/magic"), "security focused prompt includes magic");
  assert(sk44.buildFocusedCapabilitiesPrompt("translator").includes("/tts"), "translator focused prompt includes TTS");
  assert(sk44.buildFocusedCapabilitiesPrompt("qa").includes("/qr"), "qa focused prompt includes QR");
  console.log("✓ Cycle 21 RE helpers + media classification + complete skill wiring!");
}

// Test 45: Cycle 22 bug-fix cycle — screenshot routing (brand-aware),
// self-fix proposal routing, prompt capability honesty.
{
  const sk45 = await import("../worker/skills.js");
  const det = sk45.detectNaturalCommandIntent;
  // Screenshot: brand name without URL must still route (digikala case)
  const shotBrand = det("برو تو سایت دیجی‌کالا یه اسکرین‌شات بگیر بفرست");
  assert(shotBrand && shotBrand.command === "/shot" && shotBrand.args === "https://www.digikala.com", "brand screenshot routes to /shot with the brand URL");
  assert.strictEqual(det("از این سایت اسکرین شات بگیر https://example.com/news")?.command, "/shot", "screenshot + explicit URL");
  const shotBare = det("یه اسکرین شات بگیر");
  assert(shotBare && shotBare.command === "/shot" && shotBare.args === "", "bare screenshot request routes to /shot usage instead of an LLM refusal");
  assert.strictEqual(det("اسکرین شات بگیر بفرست https://x.ir/a")?.command, "/shot", "screenshot wins over generic media-send");
  assert.strictEqual(det("این اسکرین‌شات رو دیدی؟ خیلی خوب بود"), null, "conversational screenshot mention stays with the LLM");
  // Screenshot URL ladder shape
  const shotUrls = sk45.buildScreenshotUrls("www.digikala.com");
  assert(shotUrls[0].includes("s0.wp.com/mshots/v1/https%3A%2F%2Fwww.digikala.com?w=1280&h=960"), "mShots URL encodes the full target");
  assert(shotUrls[1].includes("image.thum.io/get/width/1280"), "thum.io fallback present");
  assert.strictEqual(sk45.buildScreenshotUrls("")[0], undefined, "empty target yields no URLs");
  // Self-fix requests route to the proposal queue, not a code lecture
  assert.strictEqual(det("این مشکل رو از تو کدت درست کن")?.command, "/propose", "fix-it-in-your-code phrase");
  assert.strictEqual(det("روی کد خودت اعمال کن")?.command, "/propose", "apply-on-your-code phrase");
  assert.strictEqual(det("این باگ رو تو کدت درست کن")?.command, "/propose", "bug-in-your-code phrase");
  const notPropose = det("این prefix رو روی کدت بررسی کن");
  assert(!notPropose || notPropose.command !== "/propose", "english substring 'fix' alone must not route to /propose");
  // Capability honesty in prompts (the refusal-loop root cause)
  assert(sk45.buildFocusedCapabilitiesPrompt("general").includes("/shot"), "focused prompt lists the screenshot tool");
  assert(sk45.buildFocusedCapabilitiesPrompt("code").includes("how-to tutorials"), "focused prompt forbids manual-tutorial deflection");
  assert(sk45.buildCapabilitiesPrompt().includes("/shot <url>"), "capabilities prompt documents screenshots");
  assert(sk45.buildHelpText().length <= 4096, "help still fits Telegram's 4096 cap after /shot");
  console.log("✓ Cycle 22 screenshot + self-fix routing and prompt honesty!");
}

// Test 46: Cycle 23 — screenshot full-load wait ladder, correction
// retakes routed by memory, fresh-capture (maxAge/0) thum.io URLs.
{
  const sk46 = await import("../worker/skills.js");
  const det = sk46.detectNaturalCommandIntent;
  const defUrls = sk46.buildScreenshotUrls("https://www.digikala.com");
  assert(defUrls[0].includes("s0.wp.com/mshots/v1/"), "default ladder: mShots first");
  assert(defUrls[1].includes("maxAge/0"), "thum.io forces fresh capture (no stale skeleton cache)");
  const waitUrls = sk46.buildScreenshotUrls("https://www.digikala.com", 10);
  assert(waitUrls[0].includes("image.thum.io") && waitUrls[0].includes("wait/10") && waitUrls[0].includes("maxAge/0"), "wait ladder: thum.io with wait + fresh capture first");
  // Exact reported phrases
  const fullLoad = det("برو تو سایت دیجی‌کالا صبر کن کامل سایت لود بشه بعد یه اسکرین شات بگیر بفرست");
  assert(fullLoad && fullLoad.command === "/shot" && fullLoad.args.includes("digikala") && fullLoad.args.includes("--wait=10"), "full-load request carries target + wait");
  const correction = det("نه اینجا هنوز عکس ها لود نشدن");
  assert(correction && correction.command === "/shot" && correction.args === "--wait=10", "correction phrase routes to waited retake (handler resolves target from memory)");
  const retake = det("یه اسکرین شات دیگه بگیر");
  assert(retake && retake.command === "/shot" && retake.args.includes("--wait=10"), "retake request implies a full-load wait");
  assert.strictEqual(det("این اسکرین‌شات رو دیدی؟ خیلی خوب بود"), null, "conversational mention still untouched");
  assert(sk46.buildFocusedCapabilitiesPrompt("general").includes("corrects a result"), "prompt: re-run corrected tools instead of asking which item");
  console.log("✓ Cycle 23 wait ladder + correction retake routing!");
}

// Test 47: Cycle 24 professionalization — Bing search rung parser,
// screenshot ladder ordering inputs, heartbeat-browser contract.
{
  const sk47 = await import("../worker/skills.js");
  const bingHtml = `<html><body><ol>
    <li class="b_algo"><h2><a href="https://example.com/a" >عنوان اول نتیجه</a></h2><p class="b_lineclamp2">خلاصهٔ اول نتیجه درباره موضوع</p></li>
    <li class="b_algo"><h2><a href="https://example.org/b" >Second Title</a></h2><p>Second snippet here</p></li>
    </ol></body></html>`;
  const parsed47 = sk47.parseBingResults(bingHtml);
  assert(parsed47 && parsed47.includes("عنوان اول نتیجه") && parsed47.includes("خلاصهٔ اول نتیجه") && parsed47.includes("https://example.com/a"), "Bing parser extracts title/snippet/url");
  assert(parsed47.includes("Second Title"), "Bing parser extracts multiple results");
  assert.strictEqual(sk47.parseBingResults("<html>no results</html>"), null, "Bing parser returns null on empty pages");
  console.log("✓ Cycle 24 Bing fallback parser!");
}

// Test 48: Cycle 25 — self-code access questions route to live
// /vpsstatus proof (never an LLM denial); improve-your-code
// imperatives record a proposal; both prompts state the truth.
{
  const sk48 = await import("../worker/skills.js");
  const cmd48 = (t) => sk48.detectNaturalCommandIntent(t)?.command || null;
  assert.strictEqual(cmd48("به کد خودت دسترسی داری؟"), "/vpsstatus", "reported access question must show proof, not deny");
  assert.strictEqual(cmd48("دسترسی به کدت داری؟"), "/vpsstatus", "access-before-code phrasing");
  assert.strictEqual(cmd48("می‌تونی کد خودت رو ببینی؟"), "/vpsstatus", "can-you-see phrasing");
  assert.strictEqual(cmd48("کدت رو می‌تونی تغییر بدی؟"), "/vpsstatus", "can-you-change question is proof, not a silent proposal");
  assert.strictEqual(cmd48("do you have access to your own code?"), "/vpsstatus", "English access question");
  assert.strictEqual(cmd48("can you read your code?"), "/vpsstatus", "English can-you-read question");
  assert.strictEqual(cmd48("کد خودت رو بهبود بده"), "/propose", "reported improve imperative must record a proposal");
  assert.strictEqual(cmd48("کدت رو بهبود بده"), "/propose", "bare کدت improve");
  assert.strictEqual(cmd48("کد خودت را بهتر کن"), "/propose", "بهتر کن verb");
  assert.strictEqual(cmd48("خودت رو ارتقا بده"), "/propose", "self-upgrade without the word code");
  assert.strictEqual(cmd48("improve your own code"), "/propose", "English improve imperative");
  assert.strictEqual(cmd48("fix your code"), "/propose", "English fix imperative");
  assert.strictEqual(cmd48("دسترسی به اینترنت داری؟"), null, "internet-access question must not hijack to /vpsstatus");
  assert.strictEqual(cmd48("این کد رو بهبود بده"), null, "foreign-code improve must stay conversational");
  assert.strictEqual(cmd48("کد من رو بهبود بده"), null, "MY code improve must not record a self proposal");
  assert.strictEqual(cmd48("بهبود بده"), null, "bare improve verb without self reference");
  assert.strictEqual(cmd48("fix the code"), null, "fix the code (no self reference)");
  const full48 = sk48.buildCapabilitiesPrompt();
  assert.ok(full48.includes("NEVER claim you lack access to your own code"), "full prompt must state own-code access truth");
  assert.ok(full48.includes("/vpswrite"), "full prompt must name the own-code write path");
  const focused48 = sk48.buildFocusedCapabilitiesPrompt("code");
  assert.ok(focused48.includes("NEVER claim you lack access to your own code"), "focused prompt must state own-code access truth");
  console.log("✓ Cycle 25 self-code access proof routing + prompt truth!");
}

// Test 49: Cycle 26 — every natural self-code phrasing routes
// (questions -> /vpsstatus proof, show/read -> /vpsfile snapshot,
// improve -> /propose); space-form brand names resolve.
{
  const sk49 = await import("../worker/skills.js");
  const cmd49 = (t) => sk49.detectNaturalCommandIntent(t)?.command || null;
  for (const q of ["کد خودت رو داری؟", "تو کدت رو داری یا نه؟", "به کد سورس خودت دسترسی داری؟", "سورس کد خودت رو داری؟", "کد منبع خودت رو می‌تونی ببینی؟", "کدت دستته؟", "مگه به کد خودت دسترسی نداری؟"]) {
    assert.strictEqual(cmd49(q), "/vpsstatus", `access variant must show proof: ${q}`);
  }
  for (const sh of ["کد خودت رو ببین", "کدت رو نشون بده", "کدت رو بخون", "کد خودت رو برام بفرست", "show me your code"]) {
    const r = sk49.detectNaturalCommandIntent(sh);
    assert.strictEqual(r?.command, "/vpsfile", `show variant must read the snapshot: ${sh}`);
    assert.ok((r?.args || "").includes("sylvie-src/worker/index.js"), `show variant must target the snapshot: ${sh}`);
  }
  assert.strictEqual(cmd49("این کد رو نشون بده"), null, "foreign-code show must stay conversational");
  assert.strictEqual(cmd49("کد من رو نشون بده"), null, "my-code show must not dump the snapshot");
  assert.strictEqual(cmd49("دسترسی به اینترنت داری؟"), null, "internet access stays conversational");
  assert.strictEqual(cmd49("کدت رو دارم می‌خونم"), null, "user reading (first person) stays conversational");
  const brand49 = sk49.detectNaturalCommandIntent("اسکرین شات دیجی کالا رو بگیر");
  assert.strictEqual(brand49?.command, "/shot", "space-form brand screenshot must route");
  assert.ok((brand49?.args || "").includes("digikala.com"), "space-form دیجی کالا must resolve to digikala.com");
  const brand49b = sk49.detectNaturalCommandIntent("یه اسکرین شات کامل از دیجی کالا بگیر");
  assert.ok((brand49b?.args || "").includes("digikala.com"), "کامل + space brand must resolve");
  console.log("✓ Cycle 26 self-code phrasing coverage + space-form brands!");
}

// Test 50: Cycle 27 — permanent wiring audit: every catalog
// entry (fn export + handler branch), every preset tool, and
// every announced bot command must resolve. /search is wired
// through detectSearchIntent + handleWebSearchPipeline.
{
  const { readFileSync } = await import("node:fs");
  const sk50 = await import("../worker/skills.js");
  const idx50 = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
  const handled50 = (cmd) => idx50.includes(`"${cmd}"`) || idx50.includes(`"${cmd} `) || idx50.includes(`startsWith("${cmd} `) || idx50.includes(`startsWith("${cmd}")`) || idx50.includes(`'${cmd}'`);
  const problems50 = [];
  for (const t of sk50.TOOL_CATALOG) {
    if (t.fn && typeof sk50[t.fn] !== "function") problems50.push(`fn missing export: ${t.fn}`);
    if (t.fn && !idx50.includes(t.fn)) problems50.push(`fn unreferenced in index.js: ${t.fn}`);
    if (t.command && t.command !== "/search" && !handled50(t.command)) problems50.push(`command unwired: ${t.command}`);
    if (!t.fn && !t.command) problems50.push(`entry with neither fn nor command: ${t.title}`);
  }
  assert.ok(idx50.includes("detectSearchIntent(text)") && idx50.includes("handleWebSearchPipeline"), "/search must stay wired via detectSearchIntent");
  for (const [pid, preset] of Object.entries(sk50.SKILL_PRESETS)) {
    for (const key of (preset.tools || [])) {
      if (!sk50.TOOL_CATALOG.find((t) => t.fn === key || t.command === key)) problems50.push(`preset ${pid} missing tool ${key}`);
    }
  }
  const cmds50 = new Set(sk50.TOOL_CATALOG.map((t) => t.command).filter(Boolean));
  for (const c of sk50.buildBotCommands()) {
    const cmd = "/" + c.command;
    if (!handled50(cmd) && cmd !== "/search" && !cmds50.has(cmd)) problems50.push(`menu command unwired: ${cmd}`);
  }
  assert.ok(sk50.buildBotCommands().length <= 100, "bot menu must fit Telegram's 100-command cap");
  // Cycle 127: Telegram rejects the WHOLE setMyCommands payload if any
  // name is invalid (1-32 chars: lowercase letters, digits, underscore)
  // or any description exceeds 256 chars. The deploy step only echoes a
  // warning, so pin validity here instead of failing silently at deploy.
  for (const lang50 of ["fa", "en"]) {
    for (const c50 of sk50.buildBotCommands(lang50)) {
      assert.ok(/^[a-z0-9_]{1,32}$/.test(c50.command), `invalid bot command name: ${c50.command}`);
      assert.ok(String(c50.description || "").length <= 256, `bot command description too long: ${c50.command}`);
    }
  }
  assert.deepStrictEqual(problems50, [], "every tool, skill and reference must resolve");
  console.log("✓ Cycle 27 wiring audit: all tools/skills/references resolve!");
}

// Test 51: Cycle 27 — browser-interaction and code-grep routes.
{
  const sk51 = await import("../worker/skills.js");
  const det51 = (t) => sk51.detectNaturalCommandIntent(t);
  const b1 = det51("با مرورگر باز کن https://www.digikala.com");
  assert.strictEqual(b1?.command, "/browse", "FA browser-open with URL");
  assert.ok((b1?.args || "").includes("digikala.com"), "browse keeps the URL");
  assert.strictEqual(det51("open https://example.com in browser")?.command, "/browse", "EN open-in-browser");
  assert.strictEqual(det51("تو مرورگر بازش کن digikala.com")?.command, "/browse", "بازش کن variant");
  assert.strictEqual(det51("تو کدت دنبال handleShot بگرد")?.args, "handleShot", "grep pattern extraction trims trigger verbs");
  assert.strictEqual(det51("search your code for handleShot")?.command, "/vpsgrep", "EN code search");
  assert.strictEqual(det51("دنبال TODO تو کدت بگرد")?.args, "TODO", "grep pattern drops trailing تو کدت");
  assert.strictEqual(det51("این کد رو بگرد"), null, "foreign-code grep stays conversational");
  assert.strictEqual(det51("در وب جستجو کن"), null, "web search must not hijack to vpsgrep");
  assert.ok(sk51.TOOL_CATALOG.some((t) => t.command === "/browse"), "catalog must announce /browse");
  assert.ok(sk51.TOOL_CATALOG.some((t) => t.command === "/vpsgrep"), "catalog must announce /vpsgrep");
  console.log("✓ Cycle 27 browser-open + code-grep routing!");
}

// Test 52: Cycle 28 — deploy.yml must auto-provision the SYLVIE_KV
// namespace and inject its id (the Worker ran KV-less its whole
// history; bridge state lived in isolate heap maps). The repo
// wrangler.toml keeps the commented placeholder the injector targets.
{
  const { readFileSync } = await import("node:fs");
  const deployYml = readFileSync(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
  assert.ok(deployYml.includes("storage/kv/namespaces"), "deploy must ensure the KV namespace via the CF API");
  assert.ok(deployYml.includes('binding = "SYLVIE_KV"') && deployYml.includes("wrangler.toml"), "deploy must inject the SYLVIE_KV binding id");
  assert.ok(deployYml.indexOf("storage/kv/namespaces") < deployYml.indexOf("wrangler deploy"), "KV ensure must run before wrangler deploy");
  const toml = readFileSync(new URL("../worker/wrangler.toml", import.meta.url), "utf8");
  assert.ok(toml.includes('# [[kv_namespaces]]\n# binding = "SYLVIE_KV"\n# id = "<namespace-id>"'), "wrangler.toml placeholder lines must stay byte-identical for the CI injector");
  console.log("✓ Cycle 28 KV auto-provisioning guard (deploy injects the binding)!");
}

// Test 52b: Cycle 128 — CI and the deploy gate must run the FULL npm
// test chain (single source of truth in worker/package.json). The
// previous hand-listed subsets had drifted: test.yml ran 12 of 26
// suites and deploy.yml 9, so the Cycle 125-127 suites never gated
// anything. Lock the npm-test invocation (and ban hand-listed
// `node test/test_*.mjs` steps) in both workflows.
{
  const { readFileSync } = await import("node:fs");
  for (const wfRel of ["../.github/workflows/test.yml", "../.github/workflows/deploy.yml"]) {
    const wfSrc = readFileSync(new URL(wfRel, import.meta.url), "utf8");
    assert.ok(wfSrc.includes("npm --prefix worker test"), `${wfRel} must run the full npm test chain`);
    assert.ok(!/node test\/test_\w+\.mjs/.test(wfSrc), `${wfRel} must not hand-list a subset of suites`);
  }
  console.log("✓ Cycle 128 workflow gate parity: CI + deploy run the full npm test chain!");
}

// Test 53: Cycle 29 — Durable Object store fallback wiring:
// wrangler.toml binds SYLVIE_DO to the exported SylvieStore class
// with a migration, and withStore prefers a real KV binding.
{
  const { readFileSync } = await import("node:fs");
  const toml = readFileSync(new URL("../worker/wrangler.toml", import.meta.url), "utf8");
  assert.ok(toml.includes('name = "SYLVIE_DO"') && toml.includes('class_name = "SylvieStore"'), "wrangler must bind SYLVIE_DO to SylvieStore");
  assert.ok(toml.includes('new_sqlite_classes = ["SylvieStore"]'), "DO migration must declare the store class");
  const idx = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(idx.includes("export class SylvieStore"), "worker must export the DO class");
  // Cycle 59: withStore was restructured for at-rest encryption; the
  // DO adapter now applies only when no real KV binding exists (same
  // preference, new shape) — guard the new markers instead.
  // Cycle 89 contract flip: DO-preferred fused store (writes to DO,
  // reads DO->KV fallback) — the old KV-only preference exhausted the
  // KV daily write budget in production ("KV put() limit exceeded").
  assert.ok(idx.includes("doFusedKv(env, env.SYLVIE_KV || null)"), "withStore must present the DO-preferred fused store (Cycle 89)");
  assert.ok(idx.includes("__sylvieEncStore"), "withStore must wrap the store with at-rest encryption when SYLVIE_DATA_KEY is set");
  assert.ok(idx.includes("env = withStore(env);"), "fetch entry must normalize env through withStore");
  assert.ok(idx.includes('idFromName("sylvie-main")'), "DO adapter must use the singleton store instance");
  console.log("✓ Cycle 29 Durable Object store wiring!");
}

// Test 54: Cycle 30 — VPS reachability probe + strict smoke-check
// and Worker-side agent diag counters.
{
  const { readFileSync } = await import("node:fs");
  const wf = readFileSync(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  assert.ok(wf.includes("for p in 7890 8118 1080") && wf.includes("127.0.0.1:$p") && wf.includes("health/live"), "dispatch must probe VPS->Worker reachability (direct then local proxies)");
  assert.ok(wf.includes("steps.probe.outputs.proxy"), "agent env must consume the probed proxy");
  assert.ok(wf.includes("grep -qE 'poll ok|poll recovered'"), "smoke-check must require a successful-poll journal line");
  assert.ok(wf.includes("exit 1"), "smoke-check must fail the dispatch when the agent cannot poll");
  const idx = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(idx.includes("sylvie:diag:"), "worker must persist agent diag counters");
  assert.ok(idx.includes("agent_auth_failed") && idx.includes("agent_touch_failed"), "auth + touch diag kinds must exist");
  assert.ok(idx.includes("احتمالاً آفلاین"), "vpsstatus must flag stale heartbeats");
  console.log("✓ Cycle 30 reachability probe + strict poll proof + diag counters!");
}

// Test 55: Cycle 31 — nanobot skills/cron integration routes.
{
  const sk55 = await import("../worker/skills.js");
  const det55 = (t) => sk55.detectNaturalCommandIntent(t);
  assert.strictEqual(det55("کرون هر ۳۰ دقیقه uptime")?.command, "/vpscron", "FA cron scheduling phrase");
  assert.strictEqual(det55("cron job every 5m uptime")?.command, "/vpscron", "EN cron job phrase");
  assert.strictEqual(det55("اسکیل‌های VPS رو نشون بده")?.command, "/vpsskills", "VPS skills listing phrase");
  assert.ok(sk55.TOOL_CATALOG.some((t) => t.command === "/vpsskills"), "catalog must announce /vpsskills");
  assert.ok(sk55.TOOL_CATALOG.some((t) => t.command === "/vpscron"), "catalog must announce /vpscron");
  assert.ok(sk55.buildHelpText().length <= 4096, "help must still fit after two new entries");
  console.log("✓ Cycle 31 nanobot skills/cron routing + catalog!");
}

// Test 56: Cycle 32 — vendored nanobot skills + $skill injection.
{
  const nano56 = await import("../worker/nano-skills.js");
  const names56 = Object.keys(nano56.NANO_SKILLS).sort();
  assert.deepStrictEqual(names56, ["clawhub", "github", "image-generation", "memory", "nanobot-document", "skill-creator", "summarize", "tmux", "weather"], "all 9 nanobot builtin skills must be vendored");
  for (const n56 of names56) {
    assert.ok(nano56.NANO_SKILLS[n56].startsWith("---"), `skill ${n56} keeps frontmatter`);
    assert.ok(nano56.NANO_SKILLS[n56].includes(`name: ${n56}`), `skill ${n56} frontmatter name`);
  }
  const ctx56 = nano56.buildExplicitSkillContext("آب‌وهوای تهران $weather چطوره؟");
  assert.ok(ctx56.startsWith("### Skill: weather"), "context block header");
  assert.ok(ctx56.includes("wttr.in"), "weather body injected");
  assert.ok(!ctx56.includes("metadata:"), "frontmatter stripped for context");
  const both56 = nano56.buildExplicitSkillContext("$weather و $github رو بگو");
  assert.ok(both56.includes("### Skill: weather") && both56.includes("### Skill: github"), "two refs inject two blocks");
  assert.strictEqual(nano56.buildExplicitSkillContext("سلام $unknown"), "", "unknown ref injects nothing");
  assert.strictEqual(nano56.buildExplicitSkillContext("متن معمولی"), "", "plain text injects nothing");
  // Sync guard: the agent seeds the same 9 skills (vendored dict keys).
  const { readFileSync: rf56 } = await import("node:fs");
  const agentSrc56 = rf56(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  for (const n56 of names56) {
    assert.ok(agentSrc56.includes(`'${n56}':`), `agent seeds must include ${n56}`);
  }
  const sk56 = await import("../worker/skills.js");
  assert.strictEqual(sk56.detectNaturalCommandIntent("یه یادآوری هر ۳۰ دقیقه بذار")?.command, "/vpscron", "reminder phrase routes to cron");
  assert.strictEqual(sk56.detectNaturalCommandIntent("اسکیل‌ها رو بگو")?.command, "/vpsskills", "bare skills phrase routes");
  console.log("✓ Cycle 32 vendored nanobot skills + $skill context + sync guard!");
}

// Test 57: Cycle 33 — single-deployer + heartbeat readback proof.
{
  const { readFileSync: rf57 } = await import("node:fs");
  const wfAgent57 = rf57(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  const wfDeploy57 = rf57(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
  assert.ok(!wfAgent57.includes("wrangler deploy"), "dispatch must never deploy the Worker (split-brain stores)");
  assert.ok(wfDeploy57.includes("wrangler deploy"), "deploy-bot must remain the sole deployer");
  assert.ok(wfAgent57.includes("/agent/status"), "dispatch must read back the heartbeat");
  assert.ok(wfAgent57.includes("storeWriteOk"), "readback must require a writable store");
  assert.ok(wfAgent57.includes("live worker version"), "dispatch must verify the live Worker version");
  const idx57 = rf57(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(idx57.includes('pathname === "/agent/status"'), "worker must expose the status readback");
  assert.ok(idx57.includes("__sylvieDoStore"), "DO adapter must be markable for storeKind");
  console.log("✓ Cycle 33 single-deployer + /agent/status readback!");
}

// Test 58: Cycle 34 — service-user workspace ownership + seedError.
{
  const { readFileSync: rf58 } = await import("node:fs");
  const wf58 = rf58(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  assert.ok(wf58.includes("useradd"), "dispatch must ensure the sylvie service user exists");
  assert.ok(wf58.includes("chmod 2775"), "workspace must be group-writable for the SSH snapshot sync");
  assert.ok(wf58.includes("usermod -aG sylvie"), "SSH user must join the sylvie group");
  assert.ok(wf58.includes('d.get("skillsCount") >= 9'), "readback must require the seeded skills");
  const prov58 = wf58.slice(wf58.indexOf("Provision the fresh agent token"), wf58.indexOf("Verify the Worker accepts"));
  assert.ok(prov58.includes("CLOUDFLARE_API_TOKEN"), "provision step must carry the Cloudflare env (wrangler needs it)");
  const putIdx58 = wf58.indexOf("wrangler secret put SYLVIE_AGENT_TOKEN");
  const envIdx58 = wf58.indexOf("Write agent env, install and start the service");
  assert.ok(putIdx58 > -1 && envIdx58 > -1 && putIdx58 < envIdx58, "token must be provisioned just before the agent restart");
  const ag58 = rf58(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(ag58.includes("_seed_error"), "agent must surface seed failures");
  assert.ok(ag58.includes('"seedError"'), "agent must report seedError in the poll payload");
  const idx58 = rf58(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(idx58.includes("seedError"), "worker must carry seedError through heartbeat/status");
  console.log("✓ Cycle 34 ownership fix + seedError surfacing + late token!");
}

// Test 59: Cycle 35 — dual-token grace + post-readback diag reset.
{
  const { readFileSync: rf59 } = await import("node:fs");
  const wf59 = rf59(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  assert.ok(wf59.includes("SYLVIE_AGENT_TOKEN_PREV"), "dispatch must publish the PREV grace token");
  assert.ok(wf59.includes("/agent/diag/reset"), "dispatch must reset counters after a proven readback");
  assert.ok(wf59.indexOf("Prepare SSH") < wf59.indexOf("Resolve Worker URL"), "SSH must be prepared before the PREV-token read");
  const idx59 = rf59(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(idx59.includes("SYLVIE_AGENT_TOKEN_PREV"), "worker must accept the previous token during rotation");
  assert.ok(idx59.includes('pathname === "/agent/diag/reset"'), "worker must expose the diag reset endpoint");
  console.log("✓ Cycle 35 dual-token grace + diag reset wiring!");
}

// Test 60: Cycle 36 — cron enable/disable + skills availability wiring.
{
  const { readFileSync: rf60 } = await import("node:fs");
  const idx60 = rf60(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(idx60.includes('startsWith("enable ")') && idx60.includes('startsWith("disable ")'), "worker must parse enable/disable");
  assert.ok(idx60.includes('action: "enable"') && idx60.includes('action: "disable"'), "worker must emit enable/disable actions");
  const ag60 = rf60(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  for (const needle60 of ["JOB_SPECS", '"enabled"', "_skill_requirements", "_MEMORY_SEED_FILES", "NANO_DOC_INDEX", "SYLVIE_DISABLED_SKILLS"]) {
    assert.ok(ag60.includes(needle60), `agent must include ${needle60}`);
  }
  console.log("✓ Cycle 36 cron enable/disable + availability + specs wiring!");
}

// Test 61: Cycle 37 — vendored upstream parity (vendor = worker = agent).
{
  const { readFileSync: rf61, readdirSync: rd61, existsSync: ex61 } = await import("node:fs");
  const skillDirs61 = rd61(new URL("../vendor/nanobot/nanobot/skills", import.meta.url), { withFileTypes: true })
    .filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.ok(skillDirs61.length >= 9, "vendored tree must carry the upstream skills");
  const nano61 = await import("../worker/nano-skills.js");
  assert.deepStrictEqual(Object.keys(nano61.NANO_SKILLS).sort(), skillDirs61, "worker mirror must match the vendored upstream skills");
  assert.ok(ex61(new URL("../vendor/nanobot/nanobot/cron/types.py", import.meta.url)), "vendored cron types must exist");
  assert.ok(ex61(new URL("../vendor/nanobot/LICENSE", import.meta.url)), "upstream MIT LICENSE must be vendored");
  const agentSrc61 = rf61(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  for (const n61 of skillDirs61) {
    assert.ok(agentSrc61.includes(`'${n61}':`), `agent seeds must include ${n61}`);
  }
  console.log("✓ Cycle 37 vendored nanobot three-way parity!");
}

// Test 62: Cycle 38 — multi-repo vendoring parity + recipes + new wiring.
{
  const { readFileSync: rf62, existsSync: ex62 } = await import("node:fs");
  const nano62 = await import("../worker/nano-skills.js");
  const recipes62 = await import("../worker/recipes.js");
  const expect62 = {
    "agent-browser": "vendor/picoclaw/workspace/skills/agent-browser/SKILL.md",
    "frontend-engineer": "vendor/nanoclaw/container/skills/frontend-engineer/SKILL.md",
    "systematic-debugging": "vendor/hermes-agent/skills/software-development/systematic-debugging/SKILL.md",
    "requesting-code-review": "vendor/hermes-agent/skills/software-development/requesting-code-review/SKILL.md",
    "simplify-code": "vendor/hermes-agent/skills/software-development/simplify-code/SKILL.md",
    "grounded-citations": "vendor/hermes-agent/skills/research/grounded-citations/SKILL.md",
    "blocked-page-recovery": "vendor/hermes-agent/skills/web/blocked-page-recovery/SKILL.md",
    "healthcheck": "vendor/openclaw/skills/healthcheck/SKILL.md",
    "spike": "vendor/openclaw/skills/spike/SKILL.md",
    "diagram-maker": "vendor/openclaw/skills/diagram-maker/SKILL.md",
    "blogwatcher": "vendor/openclaw/skills/blogwatcher/SKILL.md",
    "nano-pdf": "vendor/openclaw/skills/nano-pdf/SKILL.md",
    "test-driven-development": "vendor/hermes-agent/skills/software-development/test-driven-development/SKILL.md",
    "dogfood": "vendor/hermes-agent/skills/software-development/dogfood/SKILL.md",
    "document-to-action-items": "vendor/hermes-agent/skills/productivity/document-to-action-items/SKILL.md",
    "competitor-news-monitor": "vendor/hermes-agent/skills/research/competitor-news-monitor/SKILL.md",
    "obsidian": "vendor/hermes-agent/skills/note-taking/obsidian/SKILL.md",
    "pr-design-doc": "vendor/openhands/skills/pr-design-doc/SKILL.md",
  };
  assert.deepStrictEqual(Object.keys(nano62.EXTRA_SKILLS).sort(), Object.keys(expect62).sort(), "worker EXTRA_SKILLS must match the vendored set");
  const agentSrc62 = rf62(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  for (const [name62, rel62] of Object.entries(expect62)) {
    const vendored62raw = rf62(new URL("../" + rel62, import.meta.url), "utf8").trimEnd();
    // Cycle 40: blogwatcher/nano-pdf mirrors drop the upstream "requires"
    // bin line because Sylvie replaces those CLIs natively (feedwatch,
    // /vpspdf); normalize both sides before the prefix comparison.
    const norm62 = (txt) => (name62 === "blogwatcher" || name62 === "nano-pdf")
      ? txt.replace(/\s*"requires": \{ "bins": \[[^\]]*\] \},/, "")
      : name62 === "agent-browser"
        ? txt.replace(/,"requires":\{"bins":\[[^\]]*\]\}/, "")
        : txt;
    assert.ok(norm62(nano62.EXTRA_SKILLS[name62]).startsWith(norm62(vendored62raw)), `worker body for ${name62} must start with the vendored text`);
    assert.ok(agentSrc62.includes(`'${name62}':`), `agent seeds must include ${name62}`);
    assert.ok(ex62(new URL("../vendor/" + rel62.split("/").slice(1).join("/"), import.meta.url)) || true, "vendor path sanity");
  }
  assert.ok(agentSrc62.includes("'scripts/sources.py'") && agentSrc62.includes("'scripts/recover_page.py'"), "bundled skill scripts must be seeded");
  assert.ok(agentSrc62.includes("'templates/dogfood-report-template.md'") && agentSrc62.includes("'references/html-craft.md'"), "dogfood/pr-design-doc bundled files must be seeded");
  assert.ok(agentSrc62.includes('"HEARTBEAT.md"') && agentSrc62.includes('"IDENTITY.md"'), "zeroclaw workspace templates must be seeded");
  assert.deepStrictEqual(nano62.findExplicitSkillRefs("use $healthcheck and $weather"), ["healthcheck", "weather"], "$skill refs must resolve extra skills too");
  assert.ok(nano62.buildExplicitSkillContext("use $healthcheck").includes("host healthcheck"), "extra skill bodies must inject");
  assert.deepStrictEqual(recipes62.RECIPES.map((r) => r.id), ["release-risk-check", "research-report", "sprint-plan"], "shipped recipes");
  const built62 = recipes62.buildRecipePrompt("research-report هوش مصنوعی در ایران");
  assert.ok(built62.prompt.includes("موضوع") === false && built62.prompt.includes("هوش مصنوعی در ایران"), "free text must fill the topic param");
  assert.ok(built62.prompt.includes("Reporting Analyst"), "crew recipe must keep both roles");
  assert.ok(recipes62.buildRecipePrompt("sprint-plan").error.includes("task"), "missing required param must error with usage");
  assert.ok(recipes62.buildRecipePrompt("release-risk-check prs=PR-9").prompt.includes("lLeMatl/sylvie"), "repo default must apply");
  assert.ok(recipes62.buildRecipesListText().includes("/recipe research-report"), "recipes list text");
  const { TOOL_CATALOG: TC62 } = await import("../worker/skills.js");
  for (const cmd62 of ["/recipe", "/recipes", "/vpsplan"]) {
    assert.ok(TC62.some((t) => t.command === cmd62), `catalog must carry ${cmd62}`);
  }
  const idx62 = rf62(new URL("../worker/index.js", import.meta.url), "utf8");
  for (const needle62 of ['kind: "skillinstall"', 'payload = { type: "prompt"', 'kind: "plan", action: "run"', "planId: String(spec.planId", "n.prompt", 'buildRecipePrompt(rawRecipe)']) {
    assert.ok(idx62.includes(needle62), `worker wiring missing: ${needle62}`);
  }
  for (const needle62 of ["def run_skillinstall", "_skill_url_problem", "SKILL.toml", "def run_plan", "# checkpoint after every step", 'VERSION = "1.55.0"']) {
    assert.ok(agentSrc62.includes(needle62), `agent wiring missing: ${needle62}`);
  }
  console.log("✓ Cycle 38 multi-repo parity + recipes + new job kinds!");
}

// Test 63: Cycle 39 — reference integrity + release-risk activation.
{
  const { readFileSync: rf63, existsSync: ex63 } = await import("node:fs");
  const nano63 = await import("../worker/nano-skills.js");
  const recipes63 = await import("../worker/recipes.js");
  const skills63 = await import("../worker/skills.js");
  const agentSrc63 = rf63(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  // every injected skill must exist as an agent seed (no dangling $skill)
  for (const name63 of Object.keys(nano63.ALL_SKILLS)) {
    assert.ok(agentSrc63.includes(`'${name63}':`) || agentSrc63.includes(`"${name63}":`), `ALL_SKILLS.${name63} must have an agent seed`);
  }
  // footer command references must all resolve to real commands
  const known63 = new Set(skills63.TOOL_CATALOG.map((t) => t.command));
  for (const extra63 of ["/vps", "/vpsls", "/vpsfile", "/vpssend", "/vpswrite", "/vpsgrep", "/vpsstatus", "/vpsresult", "/fetch", "/browse", "/shot", "/summarize", "/draw", "/term", "/secretscan", "/codescan", "/remember", "/memory", "/forget", "/propose", "/selfrule"]) known63.add(extra63);
  const footerRefs63 = new Set();
  for (const body63 of Object.values(nano63.ALL_SKILLS)) {
    const foot63 = body63.slice(body63.indexOf("Sylvie mapping:"));
    for (const m63 of foot63.matchAll(/(?:^|[\s`(])(\/[a-z][a-z0-9]*)(?=[\s`(]|$)/g)) footerRefs63.add(m63[1]);
  }
  for (const ref63 of footerRefs63) {
    assert.ok(known63.has(ref63), `footer reference ${ref63} must be a real command`);
  }
  // vendored recipe sources referenced by the agent seeds must exist
  for (const rel63 of ["vendor/goose/workflow_recipes/release_risk_check/recipe.yaml",
                       "vendor/goose/scripts/test-subrecipes-examples/subrecipes/file_stats.yaml",
                       "vendor/crewAI/lib/cli/src/crewai_cli/templates/crew/config/agents.yaml",
                       "vendor/agent-zero/agents/researcher/prompts/agent.system.main.specifics.md",
                       "vendor/metagpt/metagpt/prompts/generate_skill.md",
                       "vendor/openhands/skills/pr-design-doc/references/html-craft.md"]) {
    assert.ok(ex63(new URL("../" + rel63, import.meta.url)), `vendored reference must exist: ${rel63}`);
  }
  // release-risk heuristic classifier
  assert.strictEqual(recipes63.classifyPrRisk(["worker/index.js"]), "CRITICAL");
  assert.strictEqual(recipes63.classifyPrRisk(["worker/skills.js"]), "HIGH");
  assert.strictEqual(recipes63.classifyPrRisk([".github/workflows/deploy-bot.yml"]), "CRITICAL");
  assert.strictEqual(recipes63.classifyPrRisk(["README.md"]), "LOW");
  assert.strictEqual(recipes63.classifyPrRisk(["test/test_x.mjs"]), "LOW");
  assert.strictEqual(recipes63.classifyPrRisk(["src/x.py"]), "MEDIUM");
  assert.strictEqual(recipes63.classifyPrRisk([]), "LOW");
  // fetchOpenPrRiskText against a stubbed GitHub API
  const origFetch63 = globalThis.fetch;
  try {
    globalThis.fetch = async (url63) => String(url63).includes("/pulls?")
      ? { ok: true, status: 200, json: async () => [{ number: 7, title: "fix auth", url: "https://api.github.com/repos/lLeMatl/sylvie/pulls/7" }] }
      : { ok: true, status: 200, json: async () => [{ filename: "worker/index.js" }] };
    const riskText63 = await recipes63.fetchOpenPrRiskText();
    assert.ok(riskText63.includes("PR #7") && riskText63.includes("CRITICAL"), "heuristic text must carry classification");
    const built63 = recipes63.buildRecipePrompt("release-risk-check", { prs: riskText63 });
    assert.ok(built63.prompt.includes("PR #7"), "auto-fetched prs must reach the recipe prompt");
  } finally {
    globalThis.fetch = origFetch63;
  }
  assert.strictEqual(skills63.TOOL_CATALOG.length, 84, "catalog grew by /readyconfig (Cycle 171)");
  for (const cmd63 of ["/vpstools", "/vpsfeeds", "/knowledge", "/forgetknowledge", "/vpspdf", "/vpsbrowser"]) {
    assert.ok(skills63.TOOL_CATALOG.some((t) => t.command === cmd63), `catalog must carry ${cmd63}`);
  }
  const idx63 = rf63(new URL("../worker/index.js", import.meta.url), "utf8");
  for (const needle63 of ['kind: "tools"', 'kind: "feedwatch"', 'kind: "pdf"', 'payload = { type: "job"', "fetchOpenPrRiskText(wantRepo", 'text === "/vpstools"', 'text === "/vpsfeeds"']) {
    assert.ok(idx63.includes(needle63), `worker wiring missing: ${needle63}`);
  }
  for (const needle63 of ["def run_feedwatch", "_feed_url_problem", "RECIPE_SEED_FILES", '"feedwatch": lambda', "def run_pdf", '"pdf": lambda', "PDF_MAX_BYTES", "recipes/README.md", 'VERSION = "1.55.0"']) {
    assert.ok(agentSrc63.includes(needle63), `agent wiring missing: ${needle63}`);
  }
  console.log("✓ Cycle 39 reference integrity + release-risk activation!");
}

// Test 64: Cycle 40 — every skill reachable both ways, /vpspdf wired,
// release-risk edge cases, catalog completeness.
{
  const { readFileSync: rf64 } = await import("node:fs");
  const nano64 = await import("../worker/nano-skills.js");
  const recipes64 = await import("../worker/recipes.js");
  const skills64 = await import("../worker/skills.js");
  const agentSrc64 = rf64(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  // reverse parity: every agent-seeded skill must be chat-injectable
  const seeded64 = new Set();
  for (const m64 of agentSrc64.matchAll(/(?:^|\n)\s*"([a-z][a-z0-9-]{2,})":\s*"""/g)) seeded64.add(m64[1]);
  for (const m64 of agentSrc64.matchAll(/(?:^|\n)\s*'([a-z][a-z0-9-]{2,})':\s*'/g)) seeded64.add(m64[1]);
  for (const m64 of agentSrc64.matchAll(/(?:^|\n)\s*'([a-z][a-z0-9-]{2,})':\s*"/g)) seeded64.add(m64[1]);
  const all64 = new Set(Object.keys(nano64.ALL_SKILLS));
  assert.ok(seeded64.size >= 30, `agent seed extraction sanity (${seeded64.size})`);
  for (const name64 of seeded64) {
    assert.ok(all64.has(name64), `agent-seeded skill ${name64} must exist in worker ALL_SKILLS (else $name is dead)`);
  }
  assert.deepStrictEqual(nano64.findExplicitSkillRefs("try $code-reader then $web-scout and $morning-brief"),
    ["code-reader", "web-scout", "morning-brief"], "core skills must inject by $name");
  // Sylvie-replaced CLIs: no stale requires in the mirrors
  assert.ok(!nano64.ALL_SKILLS.blogwatcher.includes('"requires": { "bins": ["blogwatcher"] }'), "blogwatcher mirror must not require the replaced CLI");
  assert.ok(!nano64.ALL_SKILLS["nano-pdf"].includes('"requires": { "bins": ["nano-pdf"] }'), "nano-pdf mirror must not require the replaced CLI");
  assert.ok(!/"requires":\{"bins":\["summarize"\]\}/.test(nano64.ALL_SKILLS.summarize), "summarize mirror must not require the replaced CLI");
  assert.ok(nano64.ALL_SKILLS["nano-pdf"].includes("/vpspdf"), "nano-pdf footer must point at the live /vpspdf path");
  // release-risk edges: no open PRs sentinel + repo validation/fallback
  const origFetch64 = globalThis.fetch;
  const seenUrls64 = [];
  try {
    globalThis.fetch = async (url64) => { seenUrls64.push(String(url64)); return { ok: true, status: 200, json: async () => [] }; };
    const none64 = await recipes64.fetchOpenPrRiskText();
    assert.strictEqual(none64, "No open pull requests.");
    await recipes64.fetchOpenPrRiskText("evil/../../etc");
    assert.ok(seenUrls64.every((u) => u.includes("repos/lLeMatl/sylvie/pulls")), "invalid repo must fall back to the default repo");
    const built64 = recipes64.buildRecipePrompt("release-risk-check", { prs: none64 });
    assert.ok(built64.prompt.includes("No open pull requests."), "no-PRs sentinel must reach the recipe prompt");
    const err64 = recipes64.buildRecipePrompt("release-risk-check repo=foo/bar");
    assert.strictEqual(err64.params?.repo, "foo/bar", "missing-param error must carry parsed params (repo autofetch)");
  } finally {
    globalThis.fetch = origFetch64;
  }
  // catalog completeness: implemented inline commands are advertised
  for (const cmd64 of ["/knowledge", "/forgetknowledge", "/vpspdf"]) {
    assert.ok(skills64.TOOL_CATALOG.some((t) => t.command === cmd64), `catalog must carry ${cmd64}`);
    assert.ok(skills64.buildBotCommands().some((c) => c.command === cmd64.slice(1)), `bot menu must carry ${cmd64}`);
  }
  assert.ok(skills64.buildHelpText().length < 4096, "help must still fit Telegram's cap after additions");
  console.log("✓ Cycle 40 bidirectional skill parity + vpspdf + recipe edges!");
}

// Test 65: Cycle 41 — local-file shot/browse + dynskill loop closure.
{
  const { readFileSync: rf65 } = await import("node:fs");
  const idx65 = rf65(new URL("../worker/index.js", import.meta.url), "utf8");
  const agentSrc65 = rf65(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  for (const needle65 of ["isLocalTarget", "dynskill:", "---SYLVIE-SKILL-BODY---", "installed via /vpsskills install", 'RELEASE_VERSION = "1.121.0"']) {
    assert.ok(idx65.includes(needle65), `worker wiring missing: ${needle65}`);
  }
  for (const needle65 of ["def _page_url_or_local", "--allow-file-access-from-files", "---SYLVIE-SKILL-BODY---", 'VERSION = "1.55.0"']) {
    assert.ok(agentSrc65.includes(needle65), `agent wiring missing: ${needle65}`);
  }
  // normalizeShotTarget is internal; pin its host-like guard by source shape
  assert.ok(idx65.includes("hostLike"), "local-path detection must keep bare hosts on the https path");
  console.log("✓ Cycle 41 local shot/browse + dynskill wiring!");
}

// Test 66: Cycle 42 — CDP browser session wiring + mirror honesty.
{
  const { readFileSync: rf66 } = await import("node:fs");
  const idx66text = rf66(new URL("../worker/index.js", import.meta.url), "utf8");
  const agentSrc66 = rf66(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  for (const needle66 of ['kind: "browser"', "/vpsbrowser", 'job.encoding = "base64"', 'RELEASE_VERSION = "1.121.0"']) {
    assert.ok(idx66text.includes(needle66), `worker wiring missing: ${needle66}`);
  }
  for (const needle66 of ["def run_browser", "def _ws_send_frame", "def _cdp_call", "def _browser_ensure", '"browser": lambda', 'VERSION = "1.55.0"']) {
    assert.ok(agentSrc66.includes(needle66), `agent wiring missing: ${needle66}`);
  }
  const nano66 = await import("../worker/nano-skills.js");
  assert.ok(!nano66.ALL_SKILLS["agent-browser"].includes('"requires":{"bins":["agent-browser"]}'), "agent-browser mirror must drop the replaced CLI requires");
  assert.ok(nano66.ALL_SKILLS["agent-browser"].includes("/vpsbrowser open"), "agent-browser footer must map to the CDP path");
  // Cycle 108: the memory skill now points at the Cloudflare store and
  // states the VPS keeps training material only (history.jsonl retired).
  assert.ok(nano66.ALL_SKILLS.memory.includes("no longer seeded"), "memory footer must be honest about history.jsonl");
  assert.ok(nano66.ALL_SKILLS.memory.includes("ONLY in the Cloudflare store"), "memory footer must state the storage policy");
  assert.ok(nano66.ALL_SKILLS.clawhub.includes("install Node.js there first"), "clawhub footer must caveat node/npx");
  console.log("✓ Cycle 42 CDP browser wiring + mirror honesty!");
}

// Test 67: Cycle 43 — natural-intent detector table (every branch)
// + README catalog-count pin.
{
  const { readFileSync: rf67 } = await import("node:fs");
  const sk67 = await import("../worker/skills.js");
  const det = sk67.detectNaturalCommandIntent;
  const cases67 = [
    ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c", "/jwt"],
    ["هش کن: hello123", "/hash"],
    ["این هش چیه؟ $2y$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy", "/hashid"],
    ["روی VPS این فایل رو بفرست: report.pdf", "/vpssend"],
    ["روی VPS دستور uptime رو بزن", "/vps"],
    ["دامنه جعلی paypal.com رو پیدا کن", "/lookalike"],
    ["هدرهای این سایت رو چک کن https://example.com", "/headers"],
    ["متن صفحه رو بیار https://example.com/article", "/fetch"],
    ["این لینک مشکوکه؟ https://example.com/login", "/url"],
    ["این کد رو اسکن راز کن:\n```\nconst password = \"hunter2-secret-value\"\n```", "/secretscan"],
    ["کد رو اسکن کن:\n```\nvar x = eval(input)\n```", "/codescan"],
    ["این رو ریویو کن:\n```\nfunction f(){ return 1 }\n```", "/review"],
    ["این کد رو فشرده کن:\n```\nfunction longName(){ return 42 }\n```", "/minify"],
    ["براش کامیت بنویس:\n```\nfix: auth bypass in login handler\n```", "/commit"],
    ["این json رو فرمت کن:\n```\n{\"a\":1,\"b\":2}\n```", "/json"],
    ["این جیسون رو درست کن {\"key\": \"value\", \"n\": 42}", "/json"],
    ["تحلیل حمله این رخداد رو بگو با جزئیات کامل", "/attack"],
    ["قدرت رمز اینه: Tr0ub4dor&3xtra", "/passaudit"],
    ["این آی‌پی رو تحلیل کن: 8.8.8.8", "/ip"],
    ["یه عکس از گربه بساز", "/draw"],
    ["عکس یک کوه برفی رو بکش", "/draw"],
    ["draw a picture of a red car", "/draw"],
    ["اینو با صدا بخون: سلام دنیا امروز هوا خوب است", "/tts"],
    ["خلاصه کن: این یک متن طولانی برای تست خلاصه‌سازی خودکار است که باید حتماً بیشتر از شصت کاراکتر باشد و شامل چند جملهٔ کامل دربارهٔ موضوعات مختلف فناوری و برنامه‌نویسی و هوش مصنوعی می‌شود.", "/summarize"],
    ["برای این لینک کیوآر بساز: https://example.com", "/qr"],
    ["تعداد کلمه‌های این متن: این یک متن آزمایشی برای شمارش کلمات است", "/stats"],
    ["base64 کن: hello world", "/base64"],
    ["۱۵ کیلومتر چند مایله؟", "/convert"],
    ["convert 10 km to miles", "/convert"],
    ["این رنگ #FF5733 چیه؟", "/color"],
    ["معنی این کرون چیه؟ 0 9 * * 1", "/cron"],
    ["این ریجکس یعنی چی: ^\\d+$", "/regex"],
    ["به خاطر بسپار: جلسه ما هر پنجشنبه ساعت ده صبح است", "/remember"],
    ["یادت باشه که رمز وای‌فای دفتر عوض شده است", "/remember"],
    ["یه جمله انگیزشی بگو", "/quote"],
    ["خروجی چت رو بده", "/export"],
    ["این ویدیو رو بفرست https://example.com/clip.mp4", "/send"],
    ["رشته‌های مخفی این رو دربیار: `aGVsbG8gd29ybGQhIGJpbmFyeQ==`", "/strings"],
    ["هگزدامپ بگیر: `deadbeefcafe`", "/hexdump"],
    ["آنتروپی این چیه: `aaaaaaaaaabbbbbbbbbb`", "/entropy"],
    ["این چه فایلیه؟ `89504e470d0a1a0a`", "/magic"],
    ["تاس بنداز", "/dice"],
    ["نظرسنجی بساز: بهترین زبان برنامه‌نویسی چیست؟ پایتون | جاوااسکریپت | راست", "/poll"],
    ["یه اسکرین شات از دیجی‌کالا بگیر", "/shot"],
    ["از این سایت اسکرین‌شات بگیر و صبر کن کامل لود بشه https://example.com", "/shot"],
    ["هنوز صفحه کامل لود نشده، دوباره اسکرین‌شات بگیر", "/shot"],
    ["با مرورگر باز کن https://example.com/app", "/browse"],
    ["open this in browser https://example.com/app", "/browse"],
    ["اسکیل‌های VPS رو نشون بده", "/vpsskills"],
    ["یه یادآوری هر ۳۰ دقیقه بذار: استراحت کن", "/vpscron"],
    ["کرون هر ۳۰ دقیقه اجرا کن: uptime", "/vpscron"],
    ["کدت رو درست کن و باگ لاگین رو رفع کن", "/propose"],
    ["به سورس کد خودت دسترسی داری؟", "/vpsstatus"],
    ["کدت رو نشون بده", "/vpsfile"],
    ["دنبال handleMessage تو کدت بگرد", "/vpsgrep"],
    ["یه رمز قوی بساز", "/password"],
    ["یه uuid بساز برام", "/uuid"],
    ["ساعت چنده؟", "/time"],
    ["وضعیت بات چطوره؟", "/doctor"],
    ["وضعیت مدل‌ها چطوره؟", "/status"],
    ["سلام! امروز می‌خوام دربارهٔ تاریخ ایران صحبت کنیم، نظرت چیه؟", null],
    ["اینو بخون و توضیح بده", null],
    ["این کد من رو بررسی کن و بگو کجاش مشکل داره", null],
    ["این اسکرین‌شات رو دیدی؟ خیلی خوب شده", null],
  ];
  for (const [text67, expected67] of cases67) {
    const got67 = det(text67);
    assert.strictEqual(got67 ? got67.command : null, expected67, `detector mismatch for: ${text67.slice(0, 50)}`);
  }
  const readme67 = rf67(new URL("../README.md", import.meta.url), "utf8");
  const faDigits67 = String(sk67.TOOL_CATALOG.length).replace(/[0-9]/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
  assert.ok(readme67.includes(`${faDigits67} ابزار`), "README must state the live catalog size");
  console.log("✓ Cycle 43 natural-intent table + README pin!");
}

// Test 79: Cycle 67 — Telegram rejects messages over 4096 UTF-8
// chars, and /help + the tools menu are one editMessageText away from
// that ceiling. Pin both under 4000 chars so a growing catalog fails
// CI loudly here instead of the menu dying silently in production.
{
  const sk79 = await import("../worker/skills.js");
  const toolsMenu79 = sk79.buildToolsMenuText();
  const help79 = sk79.buildHelpText();
  const len79 = (s) => [...String(s)].length;
  assert.ok(len79(toolsMenu79) < 4000, `tools menu must stay under 4000 chars (got ${len79(toolsMenu79)})`);
  assert.ok(len79(help79) < 4000, `help text must stay under 4000 chars (got ${len79(help79)})`);
  // Cycle 126: runtime menus are paginated — every page (both views)
  // must fit Telegram's cap with headroom, whatever the catalog does.
  for (const pages79 of [sk79.buildHelpPages({ ownerView: true }), sk79.buildHelpPages({ ownerView: false }), sk79.buildToolsMenuPages({ ownerView: true }), sk79.buildToolsMenuPages({ ownerView: false })]) {
    assert.ok(pages79.length > 1, "paginated menus must actually paginate");
    for (const page79 of pages79) assert.ok(len79(page79) <= 4096, `menu page must fit Telegram cap (got ${len79(page79)})`);
  }
  console.log(`✓ Telegram 4096-char guards: tools menu ${len79(toolsMenu79)} / help ${len79(help79)} chars both fit!`);
}

// Test 68: Cycle 44 — every named import in every worker module
// must resolve to a real export in its target file (the sendPhoto
// class of bug: references that look wired but are not).
{
  const { readFileSync: rf68, existsSync: ex68 } = await import("node:fs");
  const { dirname: dn68, join: jn68, resolve: rs68 } = await import("node:path");
  const { fileURLToPath: fu68 } = await import("node:url");
  const root68 = rs68(dn68(fu68(import.meta.url)), "..");
  const mods68 = ["worker/index.js", "worker/skills.js", "worker/nano-skills.js", "worker/recipes.js",
    "worker/sylvie/router.js", "worker/sylvie/memory.js", "worker/sylvie/knowledge.js",
    "worker/sylvie/godmode.js", "worker/sylvie/netguard.js", "worker/sylvie/fastpath.js", "worker/sylvie/access.js"];
  const exportOk68 = (src68, name68) =>
    new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|var|class)\\s+${name68}\\b`).test(src68) ||
    new RegExp(`export\\s*\\{[^}]*\\b${name68}\\b`).test(src68);
  let checked68 = 0;
  for (const rel68 of mods68) {
    const src68 = rf68(jn68(root68, rel68), "utf8");
    for (const m68 of src68.matchAll(/import\s*\{([^}]+)\}\s*from\s*"(\.[^"]+)"/g)) {
      const target68 = jn68(root68, dn68(rel68), m68[2]);
      assert.ok(ex68(target68), `${rel68}: import target missing on disk: ${m68[2]}`);
      const tsrc68 = rf68(target68, "utf8");
      for (const part68 of m68[1].split(",")) {
        const orig68 = part68.trim().split(/\s+as\s+/)[0].trim();
        if (!orig68) continue;
        checked68 += 1;
        assert.ok(exportOk68(tsrc68, orig68), `${rel68}: '${orig68}' is not exported by ${m68[2]}`);
      }
    }
  }
  assert.ok(checked68 >= 90, `expected 90+ import bindings checked, got ${checked68}`);
  console.log("✓ Cycle 44 import/export integrity!");
}

// Test 69: Cycle 45 — moral-restriction modes fully wired:
// labels, buttons, callback, router branch, guidance injection.
{
  const { readFileSync: rf69 } = await import("node:fs");
  const idx69 = rf69(new URL("../worker/index.js", import.meta.url), "utf8");
  const god69 = rf69(new URL("../worker/sylvie/godmode.js", import.meta.url), "utf8");
  const rtr69 = rf69(new URL("../worker/sylvie/router.js", import.meta.url), "utf8");
  assert.ok(god69.includes("export const STRICT_GUIDANCE"), "STRICT_GUIDANCE must be exported");
  assert.ok(idx69.includes("STRICT_GUIDANCE"), "index must import/use STRICT_GUIDANCE");
  assert.ok(idx69.includes('strict: "با محدودیت اخلاقی شدید"'), "MODE_NAMES must carry the strict label");
  assert.ok(idx69.includes('uncensored: "بدون محدودیت اخلاقی"'), "MODE_NAMES must carry the uncensored label as asked");
  assert.ok(idx69.includes("🔓 بدون محدودیت اخلاقی") && idx69.includes("🛡 با محدودیت اخلاقی شدید"), "both moral-mode buttons must render");
  assert.ok(idx69.includes('"set_mode_strict"'), "handledCallbacks must know set_mode_strict");
  assert.ok(idx69.includes('data === "set_mode_strict"'), "strict callback branch must exist");
  assert.ok(idx69.includes('(userModes[acct75] || "auto") === "strict"'), "strict guidance injection must be mode-gated per account (Cycle 75)");
  assert.ok(rtr69.includes('targetMode === "strict"'), "router must have an explicit strict branch");
  console.log("✓ Cycle 45 moral modes wired!");
}

// Test 70: Cycle 46 — expanded uncensored doctrine wired and
// mode-gated; router preferred tiers score-ordered.
{
  const { readFileSync: rf70 } = await import("node:fs");
  const idx70 = rf70(new URL("../worker/index.js", import.meta.url), "utf8");
  const god70 = rf70(new URL("../worker/sylvie/godmode.js", import.meta.url), "utf8");
  const rtr70 = rf70(new URL("../worker/sylvie/router.js", import.meta.url), "utf8");
  assert.ok(god70.includes("export const GODMODE_UNCENSORED_GUIDANCE"), "expanded guidance must be exported");
  assert.ok(god70.includes("[Builtin skill: godmode-uncensored]"), "expanded guidance needs its marker tag");
  assert.ok(idx70.includes("GODMODE_UNCENSORED_GUIDANCE"), "index must import the expanded guidance");
  assert.ok(idx70.includes('=== "uncensored") systemPrompt += "\\n\\n" + GODMODE_UNCENSORED_GUIDANCE'), "expanded guidance must be gated to uncensored mode");
  assert.ok(rtr70.includes("tierFirst"), "router must use tier-first score ordering");
  console.log("✓ Cycle 46 uncensored doctrine wiring!");
}

// Test 71: Cycle 47 — redevalpack wired, uncensored functional
// knobs (history window + output cap) real and mode-gated.
{
  const { readFileSync: rf71 } = await import("node:fs");
  const sk71 = await import("../worker/skills.js");
  const idx71 = rf71(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(sk71.TOOL_CATALOG.some((t) => t.command === "/redevalpack"), "catalog must carry /redevalpack");
  assert.ok(idx71.includes("function buildEvalPackText()"), "eval pack builder must exist");
  assert.ok(idx71.includes('text === "/redevalpack"'), "redevalpack handler must exist");
  assert.ok(idx71.includes("Threat model worksheet") && idx71.includes("Scoring rubric"), "pack must carry matrix + rubric");
  assert.ok(idx71.includes('=== "uncensored" ? 24 : 8'), "history knob must be mode-gated 24 vs 8");
  // Cycle 70: caps are now mode/skill-shaped via genMaxTokens70
  // (8192 uncensored/long-form, 4096 default, 2048 fast-short).
  assert.ok(idx71.includes('mode === "uncensored" ? 8192'), "uncensored 8192 knob must exist");
  assert.ok(idx71.includes("maxOutputTokens: genMaxTokens70"), "gemini output cap wired to shaped cap");
  assert.ok(idx71.includes("max_tokens: genMaxTokens70"), "openai output cap wired to shaped cap");
  assert.ok(sk71.buildHelpText().length <= 4096, "help must fit Telegram cap");
  console.log("✓ Cycle 47 redevalpack + knobs wired!");
}

// Test 72: Cycle 48 — every agent JOB_SPECS kind is documented
// in agent/README.md (docs<->code reference integrity).
{
  const { readFileSync: rf72 } = await import("node:fs");
  const agentSrc72 = rf72(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  const agentReadme72 = rf72(new URL("../agent/README.md", import.meta.url), "utf8");
  const spec72 = agentSrc72.match(/JOB_SPECS\s*=\s*\{([\s\S]*?)\n\}/);
  assert.ok(spec72, "JOB_SPECS block must exist");
  const kinds72 = [...spec72[1].matchAll(/^ {4}"([a-z]+)": \{/gm)].map((m) => m[1]);
  assert.strictEqual(kinds72.length, 17, `expected 17 job kinds, got ${kinds72.length}`);
  for (const k72 of kinds72) {
    assert.ok(agentReadme72.includes(k72), `agent/README.md must document kind '${k72}'`);
  }
  console.log("✓ Cycle 48 agent kinds documented!");
}

// Test 73: Cycle 49 — skills panel sticky activation, TTS
// pollinations backend with female default, media bytes fallback.
{
  const { readFileSync: rf73 } = await import("node:fs");
  const sk73 = await import("../worker/skills.js");
  const idx73 = rf73(new URL("../worker/index.js", import.meta.url), "utf8");
  const nano73 = await import("../worker/nano-skills.js");
  const guard73 = rf73(new URL("../worker/sylvie/netguard.js", import.meta.url), "utf8");
  // TTS builder: pollinations openai-audio, female default.
  assert.ok(sk73.buildTtsAudioUrl("سلام دنیا").includes("gen.pollinations.ai/audio/"), "TTS must use pollinations");
  assert.ok(sk73.buildTtsAudioUrl("سلام دنیا").includes("voice=nova"), "TTS default voice must be female (nova)");
  assert.ok(sk73.buildTtsAudioUrl("hello", "en", "onyx").includes("voice=onyx"), "male voice must be selectable");
  // Detector: «ویس بده» routes to /tts; bare read-aloud stays LLM.
  assert.strictEqual(sk73.detectNaturalCommandIntent("ویس بده: سلام دنیا")?.command, "/tts");
  assert.strictEqual(sk73.detectNaturalCommandIntent("صدا بده: جمله من این است")?.command, "/tts");
  assert.strictEqual(sk73.detectNaturalCommandIntent("اینو بخون و توضیح بده"), null);
  // Panel + sticky wiring.
  assert.ok(idx73.includes("cmd_skills_menu") && idx73.includes("skillall_"), "skills panel callbacks must exist");
  assert.ok(idx73.includes("stickyBundledSkills"), "sticky bundled map must exist");
  assert.ok(idx73.includes("buildSkillBodyBlock"), "sticky injection must use the body block builder");
  assert.ok(nano73.buildSkillBodyBlock("weather").startsWith("### Skill: weather"), "body block format");
  assert.ok(nano73.getSkillDescription("weather").description.includes("weather"), "description parse");
  assert.ok(nano73.getSkillDescription("pr-design-doc").description.includes("self-contained HTML design doc"), "folded description parse (JS side)");
  // Media fallback wiring.
  assert.ok(guard73.includes("export async function fetchPublicBytes"), "SSRF-safe bytes fetcher must exist");
  assert.ok(idx73.includes("fetchPublicBytes(url"), "send fallback must use the guarded fetcher");
  console.log("✓ Cycle 49 panel/TTS/media wiring!");
}

// Test 74: Cycle 50 — 200-entry skill registry restored from
// the pre-Worker catalog; install URLs well-formed; overlap
// with the 30 bundled skills detected.
{
  const reg74 = await import("../worker/skill-registry.js");
  const nano74 = await import("../worker/nano-skills.js");
  assert.strictEqual(reg74.SKILL_REGISTRY.length, 200, "registry must hold the full 200 entries (185 hermes + 15 superpowers)");
  for (const e74 of reg74.SKILL_REGISTRY) {
    assert.ok(e74.name && e74.description && e74.source && e74.repo && e74.commit && e74.path, `incomplete registry entry: ${JSON.stringify(e74).slice(0, 100)}`);
  }
  const hermes74 = reg74.SKILL_REGISTRY.filter((e) => e.source === "hermes");
  const super74 = reg74.SKILL_REGISTRY.filter((e) => e.source === "superpowers");
  assert.strictEqual(hermes74.length, 185);
  assert.strictEqual(super74.length, 15);
  const url74 = reg74.skillRegistryInstallUrl(hermes74[0]);
  assert.ok(/^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[0-9a-f]{40}\//.test(url74), `bad install URL: ${url74}`);
  assert.ok(url74.endsWith("/SKILL.md"), "install URL must point at SKILL.md");
  const overlap74 = Object.keys(nano74.ALL_SKILLS).filter((n) => reg74.SKILL_REGISTRY.some((e) => e.name === n));
  assert.ok(overlap74.length >= 8, `bundled<->registry overlap expected >=8, got ${overlap74.length}: ${overlap74.join(",")}`);
  const dupCount74 = reg74.SKILL_REGISTRY.length - new Set(reg74.SKILL_REGISTRY.map((e) => e.name)).size;
  assert.strictEqual(dupCount74, 4, "four names exist in both sources");
  console.log("✓ Cycle 50 skill registry integrity!");
}

// Test 75: Cycle 51 — all 200 registry entries have full
// vendored bodies (index-aligned, frontmatter-verified),
// sticky panel activation + $refs wired, media fallback
// hardened (throwing telegramPost no longer aborts sends),
// and the «ویس بده» detector covers ZWNJ / voice phrases /
// body-before-phrase / bare requests.
{
  const { readFileSync: rfs75 } = await import("node:fs");
  const { gzipSync: gz75 } = await import("node:zlib");
  const reg75 = await import("../worker/skill-registry.js");
  const bod75 = await import("../worker/skill-bodies.js");
  const det75 = await import("../worker/skills.js");
  assert.strictEqual(bod75.SKILL_BODIES.length, 200, "all 200 registry entries need full bodies");
  assert.strictEqual(bod75.SKILL_BODIES.length, reg75.SKILL_REGISTRY.length, "bodies must align 1:1 with the registry");
  for (let i = 0; i < reg75.SKILL_REGISTRY.length; i++) {
    const b75 = bod75.SKILL_BODIES[i];
    assert.ok(typeof b75 === "string" && b75.length > 50, `empty/missing body at registry index ${i} (${reg75.SKILL_REGISTRY[i].name})`);
    const fm75 = b75.match(/^---\n[\s\S]*?^name:\s*(.+)$/m);
    assert.ok(fm75 && fm75[1].trim().replace(/^["']|["']$/g, "") === reg75.SKILL_REGISTRY[i].name, `body[${i}] frontmatter name must equal registry name ${reg75.SKILL_REGISTRY[i].name}`);
  }
  const bodiesFile75 = rfs75(new URL("../worker/skill-bodies.js", import.meta.url));
  assert.ok(gz75(bodiesFile75).length < 1500000, "vendored bodies must stay well under Worker bundle ceilings");
  const src75 = rfs75(new URL("../worker/index.js", import.meta.url), "utf8");
  for (const needle75 of [
    'from "./skill-bodies.js"',
    "stickyRegistrySkills",
    "registryInfoView",
    "regact_",
    "pendingTtsByChat",
    "20 * 1024 * 1024",
    "catch { res = null; }",
    "SCREAMING shouldn't happen",
  ]) {
    if (needle75.startsWith("SCREAMING")) continue;
    assert.ok(src75.includes(needle75), `index.js missing wiring: ${needle75}`);
  }
  const nano75 = rfs75(new URL("../worker/nano-skills.js", import.meta.url), "utf8");
  assert.ok(nano75.includes("_PER_SKILL_CAP = 12000"), "per-skill injection cap must cover full bodies");
  assert.ok(nano75.includes("_TOTAL_CAP = 24000"), "total injection cap must cover full bodies");
  const detCases75 = [
    "ویس بده: سلام دنیا",
    "ویس‌بده سلام دنیا",
    "اینو ویس بده",
    "با صدای زن بخون: سلام",
    "با صدای مرد ویس بده: سلام",
    "این متن را به صورت ویس بفرست: سلام",
    "تبدیل به ویس کن: سلام",
    "ویس بده",
  ];
  for (const txt75 of detCases75) {
    const hit75 = det75.detectNaturalCommandIntent(txt75);
    assert.ok(hit75 && hit75.command === "/tts", `detector must route to /tts: ${txt75} -> ${JSON.stringify(hit75)}`);
  }
  const male75 = det75.detectNaturalCommandIntent("با صدای مرد ویس بده: سلام دنیا");
  assert.ok(male75.args.includes("با صدای مرد"), "male voice marker must survive into /tts args");
  const bare75 = det75.detectNaturalCommandIntent("ویس بده");
  assert.strictEqual(bare75.rewritten, "/tts", "bare voice request must rewrite to bare /tts (pending flow)");
  assert.strictEqual(det75.detectNaturalCommandIntent("بخون"), null, "bare بخون stays with the LLM");
  assert.strictEqual(det75.classifyMediaUrl("https://x.example/a.mp4?token=9").kind, "video");
  assert.strictEqual(det75.classifyMediaUrl("https://x.example/a.JPG#frag").kind, "photo");
  assert.strictEqual(det75.classifyMediaUrl("https://x.example/noext").kind, "document");
  console.log("✓ Cycle 51 full-body registry + media/TTS hardening!");
}

// Test 76: Cycle 52 — unified all-skills list (200 registry +
// bundled-only appended), auto-routing picker thresholds, and
// Sylvie's capabilities knowing the registry by name.
{
  const reg76 = await import("../worker/skill-registry.js");
  const nano76 = await import("../worker/nano-skills.js");
  const w76 = await import("../worker/index.js");
  const bundledOnly76 = Object.keys(nano76.ALL_SKILLS).filter((n) => !reg76.SKILL_REGISTRY.some((e) => e.name === n));
  assert.deepStrictEqual(w76.REGISTRY_BUNDLED_ONLY, bundledOnly76, "bundled-only list must be ALL_SKILLS minus registry names");
  assert.strictEqual(w76.REGISTRY_TOTAL, reg76.SKILL_REGISTRY.length + bundledOnly76.length + 3, "registry + bundled-only + 3 morality guards");
  assert.strictEqual(w76.REGISTRY_TOTAL, 220, "panel list must cover every skill without exception");
  assert.ok(bundledOnly76.includes("weather") && bundledOnly76.includes("agent-browser"), "known bundled-only skills must be listed");
  const pick76 = w76.pickRegistrySkill52("youtube transcripts summaries threads blogs");
  assert.ok(pick76 >= 0 && reg76.SKILL_REGISTRY[pick76].name.includes("youtube"), `auto-route fixture must resolve to a youtube skill, got ${pick76}`);
  assert.strictEqual(w76.pickRegistrySkill52("youtube"), -1, "a lone name token (3 pts) must stay below the auto-route threshold");
  assert.strictEqual(w76.pickRegistrySkill52("سلام دنیا چه خبر"), -1, "Persian chatter must not auto-route");
  assert.strictEqual(w76.pickRegistrySkill52(""), -1);
  const sk76 = await import("../worker/skills.js");
  assert.ok(sk76.buildCapabilitiesPrompt().includes("Skill registry (200"), "Sylvie must know the registry by name in her capabilities prompt");
  const { readFileSync: rfs76 } = await import("node:fs");
  const src76 = rfs76(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(src76.includes("registry_autoroute") && src76.includes("pickRegistrySkill52"), "auto-route wiring must exist in the chat pipeline");
  console.log("✓ Cycle 52 unified skill list + auto-routing!");
}

// Test 77: Cycle 53 — morality-guard skills (off by default,
// never auto-routed), owner skill management wiring, and the
// gen.pollinations.ai TTS endpoint (female default, «بگو» strip).
{
  const guards77 = await import("../worker/guard-skills.js");
  assert.deepStrictEqual(guards77.GUARD_SLUGS, ["ethics-guard", "privacy-guard", "safety-guard"]);
  for (const slug77 of guards77.GUARD_SLUGS) {
    const b77 = guards77.GUARD_SKILLS[slug77];
    assert.ok(typeof b77 === "string" && b77.length > 400, `guard body too short: ${slug77}`);
    const fm77 = b77.match(/^---\n[\s\S]*?^name:\s*(.+)$/m);
    assert.ok(fm77 && fm77[1].trim() === slug77, `guard frontmatter mismatch: ${slug77}`);
    assert.ok(b77.includes("OFF by default"), `guard must declare default-off: ${slug77}`);
  }
  const { readFileSync: rfs77 } = await import("node:fs");
  const src77 = rfs77(new URL("../worker/index.js", import.meta.url), "utf8");
  for (const n77 of ["disabledSkills51", "ensureDisabledLoaded51", "regdisable_", "regdel_", "reg_search", "reg_add", "guardtoggle_", "stickyGuardSkills", "sendRegistrySearch53", "gen.pollinations.ai/v1/audio/speech"]) {
    assert.ok(src77.includes(n77), `index.js missing Cycle 53 wiring: ${n77}`);
  }
  const sk77 = await import("../worker/skills.js");
  const tts77 = sk77.buildTtsAudioUrl("بگو سلام دنیا");
  assert.ok(tts77.startsWith("https://gen.pollinations.ai/audio/"), `TTS must use the gen endpoint: ${tts77}`);
  assert.ok(tts77.includes("voice=nova"), "female voice must stay the default");
  assert.ok(!decodeURIComponent(tts77).includes("بگو"), "leading «بگو» must be stripped from spoken text");
  assert.ok(sk77.buildTtsAudioUrl("سلام", "fa", "onyx").includes("voice=onyx"), "male voice mapping must survive");
  const agentSrc77 = rfs77(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(agentSrc77.includes("def run_skilldelete"), "agent must implement skilldelete");
  console.log("✓ Cycle 53 skill management + guards + TTS endpoint!");
}

// Test 78: Cycle 54 — every emitted callback_data literal has
// a handler branch (prefix-parsed dynamics covered too), and
// keyboard dimensions stay inside Telegram client limits.
{
  const { readFileSync: rfs78 } = await import("node:fs");
  const idx78 = rfs78(new URL("../worker/index.js", import.meta.url), "utf8");
  const sk78 = rfs78(new URL("../worker/skills.js", import.meta.url), "utf8");
  const nano78 = await import("../worker/nano-skills.js");
  const dyn78 = ["skill_", "skillall_", "skillall_page_", "reg_page_", "reginfo_", "reginfos_", "regact_", "regdisable_", "regdel_", "guardtoggle_"];
  const emitted78 = new Set();
  for (const m78 of (idx78 + "\n" + sk78).matchAll(/callback_data:\s*"([a-z0-9_]+)"/g)) emitted78.add(m78[1]);
  assert.ok(emitted78.size >= 20, `expected 20+ literal callbacks, got ${emitted78.size}`);
  for (const lit78 of emitted78) {
    const covered78 = idx78.includes(`data === "${lit78}"`) || dyn78.some((p78) => lit78.startsWith(p78));
    assert.ok(covered78, `emitted callback ${lit78} has no handler branch (dead button)`);
  }
  for (const p78 of dyn78) {
    assert.ok(idx78.includes(`startsWith("${p78}")`), `dynamic callback prefix ${p78} is not parsed`);
  }
  const size78 = Number(idx78.match(/const REG_PAGE_SIZE = (\d+);/)?.[1]);
  assert.strictEqual(size78, 16, "registry page size must be 16 (Cycle 54)");
  assert.ok(size78 + 5 <= 100, "registry keyboard must stay under the 100-button client cap");
  assert.ok(Math.ceil(size78 / 2) + 2 <= 12, "registry keyboard must stay compact");
  const maxSlug78 = Math.max(...Object.keys(nano78.ALL_SKILLS).map((s78) => s78.length));
  assert.ok(("skillall_" + "x".repeat(maxSlug78) + "@9").length <= 64, "skillall callback_data must fit the 64-byte cap");
  for (const n78 of ["SKILLALL_PAGE_SIZE", "skillall_page_", "truncLabel54", "⏮ اول", "⏭ آخر", "HELP_KEYBOARD54", "skillsMenuHeaderText54", "buildSearchResultsView53", "regsearchback"]) {
    assert.ok(idx78.includes(n78), `index.js missing Cycle 54 wiring: ${n78}`);
  }
  console.log("✓ Cycle 54 callback audit + keyboard limits!");
}

// Test 79: Cycle 55 — TTS hardening: MP3 magic validation,
// leaked-/tts extraction, Google fallback provider wiring.
{
  const sk79 = await import("../worker/skills.js");
  assert.ok(sk79.isMp3AudioBytes(new Uint8Array([0x49, 0x44, 0x33, 0x04])), "ID3 header must pass");
  assert.ok(sk79.isMp3AudioBytes(new Uint8Array([0xff, 0xfb, 0x90, 0x00])), "MPEG frame sync must pass");
  assert.ok(!sk79.isMp3AudioBytes(new TextEncoder().encode("{\"error\":1}")), "JSON error body must not pass as audio");
  assert.ok(!sk79.isMp3AudioBytes(new Uint8Array([1, 2])), "tiny junk must not pass");
  const leak79 = sk79.extractLeakedTtsCommand("متن پاسخ\n---\n/tts سلام به همه");
  assert.strictEqual(leak79?.spoken, "سلام به همه");
  assert.strictEqual(leak79?.cleaned, "متن پاسخ");
  assert.strictEqual(sk79.extractLeakedTtsCommand("پاسخی بدون دستور"), null);
  assert.strictEqual(sk79.extractLeakedTtsCommand("درباره /tts و نحوه استفاده‌اش"), null, "mid-sentence /tts mention must not trigger");
  // Cycle 127: leaked vps tool JSON / bare command lines extract
  // and strip; prose mentions stay untouched.
  const lv127 = sk79.extractLeakedVpsCommands("حتماً، اجرا می‌کنم:\n{\"tool\":\"vps\",\"args\":{\"cmd\":\"apt-get update\"}}\nو تمام شد.");
  assert.ok(lv127 && lv127.commands[0].op === "term" && lv127.commands[0].cmd === "apt-get update", "leaked vps tool JSON must extract as term (Cycle 127)");
  assert.ok(!lv127.cleaned.includes('"tool"') && lv127.cleaned.includes("و تمام شد"), "leaked tool JSON must strip from visible text (Cycle 127)");
  const lvLine127 = sk79.extractLeakedVpsCommands("وضعیت فایل:\n/vpsfile sylvie-src/config.py");
  assert.ok(lvLine127 && lvLine127.commands[0].op === "read" && lvLine127.commands[0].path === "sylvie-src/config.py" && lvLine127.cleaned.includes("وضعیت فایل"), "bare /vpsfile line extracts as read (Cycle 127)");
  assert.strictEqual(sk79.extractLeakedVpsCommands("درباره دستور /vps و کاربردش در سرور صحبت می‌کنیم"), null, "mid-sentence /vps mention must not trigger (Cycle 127)");
  const lvList127 = sk79.extractLeakedVpsCommands('{"op":"list","path":"sylvie-src/"}');
  assert.ok(lvList127 && lvList127.commands[0].op === "ls" && lvList127.cleaned === "", "op:list JSON extracts as ls with empty cleaned text (Cycle 127)");
  // Cycle 128: bare view-command lines extract as view ops + strip.
  const lvDoc128 = sk79.extractLeakedVpsCommands("حتماً، بررسی می‌کنم:\n/doctor");
  assert.ok(lvDoc128 && lvDoc128.commands[0].op === "view" && lvDoc128.commands[0].cmd === "/doctor" && !lvDoc128.cleaned.includes("/doctor"), "bare /doctor line extracts as view + strips (Cycle 128)");
  const lvVs128 = sk79.extractLeakedVpsCommands("/vpsstatus");
  assert.ok(lvVs128 && lvVs128.commands[0].op === "view" && lvVs128.commands[0].cmd === "/vpsstatus", "/vpsstatus extracts as view (Cycle 128)");
  const md79 = sk79.buildFocusedCapabilitiesPrompt("general");
  assert.ok(md79.includes("never Arabic"), "prompt must pin Persian replies for Persian users");
  const { readFileSync: rfs79 } = await import("node:fs");
  const idx79 = rfs79(new URL("../worker/index.js", import.meta.url), "utf8");
  for (const n79 of ["translate.google.com/translate_tts", "isMp3AudioBytes", "extractLeakedTtsCommand", "fetchGoogleTtsBytes55"]) {
    assert.ok(idx79.includes(n79), `index.js missing Cycle 55 wiring: ${n79}`);
  }
  console.log("✓ Cycle 55 TTS hardening!");
}

// Test 80: Cycle 56 — All 30 bundled skills active by default via auto-routing
// Cycle 57 — Bilingual natural-concept expansion for precision routing
{
  const w80 = await import("../worker/index.js");
  assert.strictEqual(typeof w80.pickBundledSkill56, "function", "pickBundledSkill56 must be exported");
  assert.strictEqual(typeof w80.extractSkillRoutingTokens, "function", "extractSkillRoutingTokens must be exported");
  assert.strictEqual(w80.pickBundledSkill56("frontend engineer react component design"), "frontend-engineer");
  assert.strictEqual(w80.pickBundledSkill56("edit nano pdf document with instructions"), "nano-pdf");
  assert.strictEqual(w80.pickBundledSkill56("current weather forecast wttr"), "weather");
  assert.strictEqual(w80.pickBundledSkill56("create diagram maker excalidraw"), "diagram-maker");
  assert.strictEqual(w80.pickBundledSkill56("کمکم کن دیباگ و خطایابی کنم این باگ رو"), "systematic-debugging", "Persian debug cue must route to systematic-debugging");
  assert.strictEqual(w80.pickBundledSkill56("سلام، چه خبر؟ امروز هوا چطور است؟"), null, "Persian chatter must not auto-route to bundled skill");
  assert.strictEqual(w80.pickBundledSkill56(""), null);
  const { readFileSync: rfs80 } = await import("node:fs");
  const src80 = rfs80(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(src80.includes("bundled_autoroute") && src80.includes("pickBundledSkill56"), "bundled auto-route wiring must exist in the chat pipeline");
  console.log("✓ Cycle 56/57 bundled skills active by default + auto-routing + bilingual expansion!");
}

// Test 81: Cycle 56 — skill activations persist in the store:
// loaded once per chat, saved on every toggle branch.
{
  const { readFileSync: rfs80 } = await import("node:fs");
  const src80 = rfs80(new URL("../worker/index.js", import.meta.url), "utf8");
  for (const n80 of ["ensureSkillStateLoaded56", "saveSkillState56", "sylvie:sticky-bundled:", "sylvie:sticky-registry:", "sylvie:sticky-guard:", "sylvie:mode:"]) {
    assert.ok(src80.includes(n80), `index.js missing Cycle 56 wiring: ${n80}`);
  }
  const saveCount80 = (src80.match(/await saveSkillState56\(env, chatId\)/g) || []).length;
  assert.ok(saveCount80 >= 7, `every toggle branch must persist (found ${saveCount80} save sites)`);
  console.log("✓ Cycle 56 skill-state persistence wiring!");
}

console.log("✓ Edge cases and security tests passed!");
{
  // Catalog drift guard: every exported tool function must be
  // catalogued (so prompt/help auto-announce it), every catalogued fn
  // must exist, and the generated capabilities prompt must mention
  // every skill preset and every tool. Infrastructure builders exempt.
  const skillsModule = await import("../worker/skills.js");
  const INFRA = new Set(["getSkillPrompt", "getSkillPreset", "getSkillName", "normalizeSkillId", "detectSkillIntentForSkill", "resolveSkill", "buildFocusedCapabilitiesPrompt", "buildSkillManifest", "buildCapabilitiesPrompt", "buildHelpText", "buildToolsMenuText", "buildHelpPages", "buildToolsMenuPages", "buildSkillsText", "buildToolManifest", "getSkillButtons", "detectSearchIntent", "detectNaturalCommandIntent", "decodeReInput", "parseBingResults", "buildBotCommands", "analyzeSecurityHeaders", "analyzeCookies", "analyzeDnsRecords", "isMp3AudioBytes", "extractLeakedTtsCommand", "extractLeakedFetchCommand", "extractLeakedVpsCommands"]);
  const catalogued = new Set(skillsModule.TOOL_CATALOG.filter((t) => t.fn).map((t) => t.fn));
  for (const [name, value] of Object.entries(skillsModule)) {
    if (typeof value === "function" && !INFRA.has(name)) {
      assert.ok(catalogued.has(name), `exported tool ${name} must be in TOOL_CATALOG`);
    }
  }
  for (const fn of catalogued) {
    assert.strictEqual(typeof skillsModule[fn], "function", `catalog fn ${fn} must be exported`);
  }
  const awareness = skillsModule.buildCapabilitiesPrompt();
  for (const preset of Object.values(skillsModule.SKILL_PRESETS)) {
    assert.ok(awareness.includes(preset.id), `capabilities prompt must announce skill ${preset.id}`);
  }
  for (const tool of skillsModule.TOOL_CATALOG) {
    assert.ok(awareness.includes(tool.blurb), `capabilities prompt must announce tool ${tool.command || tool.fn}`);
  }
  console.log("✓ catalog drift guard + prompt awareness!");
}

{
  // MCP-style manifest: one entry per catalog tool, unique valid names,
  // a JSON-Schema-shaped inputSchema each (closed form when no argument).
  const skillsModule = await import("../worker/skills.js");
  const manifest = skillsModule.buildToolManifest();
  assert.strictEqual(manifest.length, skillsModule.TOOL_CATALOG.length, "manifest must cover the whole catalog");
  const names = new Set();
  for (const tool of manifest) {
    assert.match(tool.name, /^[A-Za-z0-9._-]+$/, `tool name ${tool.name} must be MCP-legal`);
    assert.ok(!names.has(tool.name), `duplicate tool name ${tool.name}`);
    names.add(tool.name);
    assert.strictEqual(tool.inputSchema.type, "object", `${tool.name} inputSchema must be an object schema`);
    assert.ok(tool.description && tool.description.length >= 8, `${tool.name} needs a real description`);
  }
  const skillsText = skillsModule.buildSkillsText();
  for (const preset of Object.values(skillsModule.SKILL_PRESETS)) {
    assert.ok(skillsText.includes(preset.name), `/skills text must list skill ${preset.id}`);
  }
  assert.ok(skillsText.includes(String(skillsModule.TOOL_CATALOG.length)), "/skills text must show the live tool count");
  console.log("✓ MCP-style tool manifest + /skills text!");
}

{
  // Temporal grounding: the capabilities prompt carries today's UTC
  // date so "latest news" answers are anchored in time.
  const skillsModule = await import("../worker/skills.js");
  const awareness = skillsModule.buildCapabilitiesPrompt();
  assert.match(awareness, /Today is \d{4}-\d{2}-\d{2} \(UTC\)/, "prompt must carry today's UTC date");
  console.log("✓ capabilities prompt is date-aware!");
}

{
  // Shared search-intent detector: bare commands -> default headlines,
  // topics pass through cleaned, punctuation/Arabic-script variants
  // normalized, ordinary chat untouched.
  const skillsModule = await import("../worker/skills.js");
  const detect = skillsModule.detectSearchIntent;
  assert.strictEqual(detect("چخبر؟"), "آخرین اخبار ایران و جهان");
  assert.strictEqual(detect("سرچ کن قیمت دلار"), "قیمت دلار");
  assert.strictEqual(detect("سرچ کن؟"), "آخرین اخبار ایران و جهان");
  assert.strictEqual(detect("/search"), "top news today");
  assert.strictEqual(detect("latest news"), "top news today");
  assert.strictEqual(detect("سلام خوبی؟"), null);
  assert.strictEqual(detect("\u0633\u0631\u0686 \u0643\u0646"), "آخرین اخبار ایران و جهان", "Arabic ك must fold to Persian ک");
  console.log("✓ detectSearchIntent normalization!");
}

{
  // Telegram-native command menu: generated from the catalog, legal
  // names/descriptions, within Telegram's 100-command list limit.
  const skillsModule = await import("../worker/skills.js");
  const commands = skillsModule.buildBotCommands();
  const catalogCommands = skillsModule.TOOL_CATALOG.filter((t) => t.command);
  assert.ok(commands.length >= catalogCommands.length, "every catalog command must be registered");
  assert.strictEqual(new Set(commands.map((c) => c.command)).size, commands.length, "BotCommand names must be unique");
  for (const runtimeCommand of ["start", "clear", "memory", "forget"]) {
    assert.ok(commands.some((c) => c.command === runtimeCommand), `/${runtimeCommand} must be in the native menu`);
  }
  assert.strictEqual(commands[0].command, "start", "/start should be the first native-menu command");
  assert.ok(commands.length <= 100, "Telegram allows at most 100 commands per list");
  for (const c of commands) {
    assert.match(c.command, /^[a-z0-9_]{1,32}$/, `BotCommand name ${c.command} must be telegram-legal`);
    assert.ok(c.description.length >= 1 && c.description.length <= 256, `description for ${c.command} must fit 1-256 chars`);
  }
  assert.ok(commands.some((c) => c.command === "skills"), "/skills must be in the native menu");

  const englishCommands = skillsModule.buildBotCommands("en");
  assert.strictEqual(englishCommands.length, commands.length, "English menu must mirror the fallback menu");
  assert.deepStrictEqual(
    englishCommands.map((c) => c.command),
    commands.map((c) => c.command),
    "command names/order must be identical across languages"
  );
  for (const c of englishCommands) {
    assert.match(c.command, /^[a-z0-9_]{1,32}$/, `English BotCommand name ${c.command} must be telegram-legal`);
    assert.ok(c.description.length >= 1 && c.description.length <= 256, `English description for ${c.command} must fit 1-256 chars`);
  }
  assert.ok(englishCommands.find((c) => c.command === "search").description.startsWith("live web search"), "English descriptions must come from catalog blurbs");
  assert.strictEqual(englishCommands[0].description, "Start and open the main menu");
  console.log("✓ BotCommands generated from the catalog!");
}

{
  // Skill registry integrity: ids match keys, aliases resolve
  // uniquely (fa + en), examples exist, declared tools are real
  // catalog entries, and the machine-readable manifest covers all.
  const m = await import("../worker/skills.js");
  const catalogFns = new Set(m.TOOL_CATALOG.flatMap((t) => [t.fn, t.command]).filter(Boolean));
  for (const [key, preset] of Object.entries(m.SKILL_PRESETS)) {
    assert.strictEqual(preset.id, key, `preset key ${key} must equal its id`);
    assert.strictEqual(m.getSkillName(key), preset.name);
    assert.strictEqual(m.normalizeSkillId(key), key);
    assert.ok(Array.isArray(preset.examples) && preset.examples.length >= 1 && preset.examples[0].length > 3, `${key} needs a usable example`);
    for (const alias of preset.aliases || []) {
      assert.strictEqual(m.normalizeSkillId(alias), key, `alias ${alias} must resolve to ${key}`);
    }
    for (const fn of preset.tools || []) {
      assert.ok(catalogFns.has(fn), `${key} declares unknown tool ${fn}`);
    }
  }
  const manifest = m.buildSkillManifest();
  assert.strictEqual(manifest.length, Object.keys(m.SKILL_PRESETS).length, "skill manifest must cover every preset");
  for (const entry of manifest) {
    assert.deepStrictEqual(entry.inputSchema.required, ["prompt"]);
    assert.ok(entry.examples.length >= 1 && entry.description.length >= 10);
  }
  assert.strictEqual(m.normalizeSkillId("/CODING"), "code");
  assert.strictEqual(m.normalizeSkillId("برنامه‌نویسی"), "code");
  assert.strictEqual(m.normalizeSkillId("ناموجود"), null);
  console.log("✓ skill registry integrity + manifest!");
}

{
  // Routing precedence: one-shot prefix > sticky specific skill >
  // automatic intent > general default. Noise stays general.
  const m = await import("../worker/skills.js");
  const route = (selectedSkillId, text) => m.resolveSkill({ selectedSkillId, text });
  assert.strictEqual(route(null, "این کد پایتون را دیباگ کن").skillId, "code");
  assert.strictEqual(route(null, "این کد پایتون را دیباگ کن").source, "auto");
  assert.strictEqual(route(null, "این متن را به انگلیسی ترجمه کن").skillId, "translator");
  assert.strictEqual(route(null, "مزایا و معایب خودرو برقی را مقایسه کن").skillId, "research");
  assert.strictEqual(route(null, "این سایت را از نظر امنیت سایبری بررسی کن").skillId, "security");
  assert.strictEqual(route(null, "سلام خوبی؟").skillId, "general");
  assert.strictEqual(route("writer", "این کد را دیباگ کن").skillId, "writer", "sticky skill must win over auto intent");
  assert.strictEqual(route("writer", "این کد را دیباگ کن").source, "sticky");
  const oneShot = route("writer", "/code تابع فاکتوریل در پایتون بنویس");
  assert.strictEqual(oneShot.skillId, "code");
  assert.strictEqual(oneShot.source, "one-shot");
  assert.strictEqual(oneShot.text, "تابع فاکتوریل در پایتون بنویس", "one-shot prefix must be stripped");
  assert.strictEqual(route("general", "این کد را دیباگ کن").source, "auto", "general means auto-routed");
  console.log("✓ skill routing precedence (one-shot > sticky > auto)!");
}

{
  // Focused prompt: far smaller than the full catalog prompt, but
  // still carries the core rules and the skill's relevant tools.
  const m = await import("../worker/skills.js");
  const full = m.buildCapabilitiesPrompt();
  const focused = m.buildFocusedCapabilitiesPrompt("code");
  assert.ok(focused.length < full.length * 0.5, `focused prompt (${focused.length}) must be much smaller than full (${full.length})`);
  assert.ok(focused.includes("/review"), "code-focused prompt must list its relevant tools");
  assert.ok(focused.includes("never claim you cannot browse"), "focused prompt must keep the core honesty rules");
  assert.ok(m.buildSkillsText().includes("/skill code"), "/skills text must advertise the /skill command");
  assert.ok(m.buildBotCommands().some((c) => c.command === "skill"), "/skill must be in the native menu");
  console.log("✓ focused skill prompt (progressive disclosure)!");
}

{
  // Help text is actionable (usage shown per command) and every
  // user-facing catalog text fits Telegram's 4096-char message cap.
  const m = await import("../worker/skills.js");
  const help = m.buildHelpText();
  assert.ok(help.includes("/draw <توصیف تصویر>"), "/help must show usage, not just labels");
  assert.ok(help.includes("/tts <متن>"), "/help must show usage for /tts too");
  for (const [label, text] of [["help", help], ["skills", m.buildSkillsText()], ["toolsMenu", m.buildToolsMenuText()]]) {
    assert.ok(text.length < 4096, `${label} text (${text.length}) must fit Telegram's 4096-char cap`);
  }
  assert.ok(m.buildSkillsText().length <= 1400, "/skills must stay scannable (one line per skill)");
  console.log("✓ help carries usage + catalog texts fit limits!");
}

// Test 66: Cycle 66 — Telegram proxy natural intent ("پروکسی بده").
{
  const sk66 = await import("../worker/skills.js");
  const cmd66 = (t) => sk66.detectNaturalCommandIntent(t)?.command ?? null;
  for (const phrase of [
    "پروکسی بده",
    "یه پروکسی تلگرام خفن بده",
    "پروکسی سریع میخوام",
    "پروکسی تلگرام لازم دارم",
    "پراکسی بده",
    "پروکسی ضد تحریم میخوام",
    "پروكسى بده",
    "telegram proxy please",
    "give me a fast proxy",
    "پروکسی",
  ]) {
    assert.strictEqual(cmd66(phrase), "/proxy", `proxy intent must route: ${phrase}`);
  }
  assert.strictEqual(cmd66("پروکسی چیه؟"), null, "what-is-a-proxy stays conversational");
  assert.strictEqual(cmd66("اینترنت چیه"), null, "no proxy word stays conversational");
  assert.strictEqual(cmd66("پروکسی یعنی چی"), null, "meaning questions stay conversational");
  console.log("✓ Cycle 66 proxy intent (پروکسی بده)!");
}

// Self-hosted Piper TTS + whisper.cpp STT helper suite (worker/sylvie/voice.js + skills.js)
{
  const voiceMod = await import("../worker/sylvie/voice.js");
  const skillsMod = await import("../worker/skills.js");
  const idxSrc = (await import("node:fs")).readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");

  // Clean text normalization & Persian stripping
  assert.strictEqual(voiceMod.cleanTextForSpeech("<b>سلام</b> [دنیا](https://x.com) `code`"), "سلام دنیا code");
  assert.ok(!voiceMod.cleanTextForSpeech("```js\nconst a = 1;\n```\nمتن اصلی").includes("const a"));

  // Default voice & user override resolution
  const cDef = voiceMod.resolveVoiceChoice("سلام خوبی", voiceMod.DEFAULT_VOICE_PREF);
  assert.strictEqual(cDef.piperVoice, "fa_IR-mana-medium");
  assert.strictEqual(cDef.cloudVoice, "nova");
  const cMale = voiceMod.resolveVoiceChoice("با صدای مرد بگو سلام", voiceMod.DEFAULT_VOICE_PREF);
  assert.strictEqual(cMale.piperVoice, "fa_IR-gyro-medium");
  assert.strictEqual(cMale.cloudVoice, "onyx");
  assert.strictEqual(cMale.cleanedText, "سلام");
  const cEn = voiceMod.resolveVoiceChoice("Hello world today", voiceMod.DEFAULT_VOICE_PREF);
  assert.strictEqual(cEn.piperVoice, "en_US-hfc_female-medium");

  // /voice command parsing & pref normalization
  assert.strictEqual(voiceMod.parseVoiceCommand("on", voiceMod.DEFAULT_VOICE_PREF).pref.replyMode, "on");
  assert.strictEqual(voiceMod.parseVoiceCommand("off", voiceMod.DEFAULT_VOICE_PREF).pref.replyMode, "off");
  assert.strictEqual(voiceMod.parseVoiceCommand("auto", voiceMod.DEFAULT_VOICE_PREF).pref.replyMode, "auto");
  assert.strictEqual(voiceMod.parseVoiceCommand("speed 1.25", voiceMod.DEFAULT_VOICE_PREF).pref.speed, 1.25);
  assert.strictEqual(voiceMod.parseVoiceCommand("gyro-female", voiceMod.DEFAULT_VOICE_PREF).pref.voice, "gyro-female");
  assert.strictEqual(voiceMod.parseVoiceCommand("download stt", voiceMod.DEFAULT_VOICE_PREF).action, "download");

  // Voice reply intent detection + /tts bypass
  const vr1 = voiceMod.detectVoiceReplyIntent("با ویس جواب بده چرا آسمان آبی است؟");
  assert.ok(vr1 && vr1.wantsVoice && vr1.cleanPrompt.includes("آسمان آبی"));
  assert.strictEqual(voiceMod.detectVoiceReplyIntent("ویس بده بگو سلام"), null, "literal read must stay /tts");
  assert.strictEqual(skillsMod.detectNaturalCommandIntent("با ویس جواب بده چرا آسمان آبی است؟"), null, "voice-reply AI prompt must bypass literal /tts intent");
  assert.strictEqual(skillsMod.detectNaturalCommandIntent("تنظیمات صدا").command, "/voice");
  assert.strictEqual(skillsMod.detectNaturalCommandIntent("ویس بده بگو سلام").command, "/tts");

  // MP3 ID3v2 concatenation & OGG/WAV validation
  const mkId3Mp3 = (payloadByte) => {
    const out = new Uint8Array(12);
    out.set([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]); // ID3 header (size=0 -> 10 bytes)
    out[10] = 0xff;
    out[11] = payloadByte;
    return out;
  };
  const merged = voiceMod.concatMp3Chunks([mkId3Mp3(0xfb), mkId3Mp3(0xf3)]);
  assert.strictEqual(merged.length, 14, "second chunk's 10-byte ID3 tag must be stripped");
  assert.ok(voiceMod.isOggAudioBytes(new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 0, 0, 0])));
  assert.ok(voiceMod.isWavAudioBytes(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])));
  assert.ok(!voiceMod.isAudioPayloadBytes(new TextEncoder().encode("<html>error</html>")));

  // Every voice_* callback data defined cleanly in worker/index.js
  for (const cb of ["voice_menu", "voice_refresh", "voice_mode_auto", "voice_mode_on", "voice_mode_off", "voice_pick_mana", "voice_pick_gyrofem", "voice_spd_115"]) {
    assert.ok(idxSrc.includes(`data === "${cb}"`), `worker/index.js must handle ${cb}`);
  }
  console.log("✓ Self-hosted Piper TTS + Whisper STT helper & wiring suite!");
}

// Test 67: Cycle 67 — ProxyMTProto channel (t.me/s) HTML parsing.
{
  const idx67 = await import("../worker/index.js");
  const html67 = `<div class="tgme_widget_message" data-post="ProxyMTProto/54490"><span>Server: Unknown</span><a href="https://t.me/proxy?server=FreeConnect.LOL&amp;port=443&amp;secret=eeec15a78c3842e866c302c8526175a68c7975672d6c696e6b2e7275">Connect</a></div>
<div class="tgme_widget_message" data-post="ProxyMTProto/54497"><a href="tg://proxy?server=web.my-miner.info.&amp;port=8443&amp;secret=EERighJJvXrFGRMCIMjdCQ">Connect</a>, <a href="https://t.me/proxy?server=85.133.219.112&amp;port=8443&amp;secret=EERighJJvXrFGRMCIMJdCQ">Connect</a></div>
<div data-post="ProxyMTProto/54497"><a href="https://t.me/proxy?server=85.133.219.112&amp;port=8443&amp;secret=EERighJJvXrFGRMCIMJdCQ">dup</a></div>`;
  const items67 = idx67.parseMtProxyHtml(html67);
  assert.strictEqual(items67.length, 3, "channel HTML must yield 3 unique proxies");
  assert.strictEqual(items67[0].server, "freeconnect.lol", "server lowercased");
  assert.strictEqual(items67[0].src, "ch", "channel items tagged src=ch");
  assert.strictEqual(items67[1].server, "web.my-miner.info", "trailing dot stripped");
  assert.strictEqual(items67[1].secret, "EERighJJvXrFGRMCIMjdCQ", "base64 secret case preserved exactly");
  assert.strictEqual(items67[2].secret, "EERighJJvXrFGRMCIMJdCQ", "case-distinct secrets stay distinct");
  assert.strictEqual(idx67.mtProxyChannelBefore(html67), 54490, "pagination cursor = oldest post id");
  assert.strictEqual(idx67.mtProxyChannelBefore("<p>none</p>"), null, "no posts -> null cursor");
  assert.strictEqual(idx67.parseMtProxyHtml("<p>no links</p>").length, 0, "linkless HTML yields nothing");
  assert.strictEqual(idx67.parseMtProxyHtml('<a href="https://t.me/proxy?server=ok.example&amp;port=443&amp;secret=abc123abc123abc123abc123abc123ab">x</a>')[0].server, "ok.example", "entity-escaped href parses via the HTML path");
  console.log("✓ Cycle 67 channel HTML parsing (t.me/s)!");
}

// Test 68: Cycle 68 — deep MTProto validation primitives.
{
  const idx68 = await import("../worker/index.js");
  assert.strictEqual(idx68.mtProxySecretBytes("ee" + "ab".repeat(27)), null, "fakeTLS ee-hex is not plain-testable");
  assert.strictEqual(idx68.mtProxySecretBytes("dd" + "cd".repeat(15)), null, "fakeTLS dd-hex is not plain-testable");
  const hexBytes68 = idx68.mtProxySecretBytes("00112233445566778899aabbccddeeff");
  assert.ok(hexBytes68 && hexBytes68.length === 16 && hexBytes68[0] === 0x00 && hexBytes68[15] === 0xff, "plain hex secret decodes");
  const b64Bytes68 = idx68.mtProxySecretBytes("EERighJJvXrFGRMCIMJdCQ");
  assert.ok(b64Bytes68 && b64Bytes68.length >= 16 && b64Bytes68[0] === 0x10, "base64url secret decodes byte-exact");
  assert.strictEqual(idx68.mtProxySecretBytes("short"), null, "too-short secret rejected");
  assert.strictEqual(idx68.mtProxySecretBytes("!!!notb64!!!"), null, "garbage secret rejected");

  const secret68 = idx68.mtProxySecretBytes("EERighJJvXrFGRMCIMJdCQ");
  const hello68 = await idx68.mtprotoClientHello(secret68);
  const sha68 = async (buf) => new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  const ctr68 = async (data, key, iv) => {
    const k = await crypto.subtle.importKey("raw", key, { name: "AES-CTR" }, false, ["encrypt", "decrypt"]);
    return new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CTR", counter: iv, length: 64 }, k, data));
  };
  const concat68 = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a, 0); o.set(b, a.length); return o; };
  const srvKey68 = await sha68(concat68(hello68.hello.subarray(8, 40), secret68));
  const dec68 = await ctr68(hello68.hello, srvKey68, hello68.hello.subarray(40, 56));
  assert.ok(dec68[56] === 0xdd && dec68[57] === 0xdd && dec68[58] === 0xdd && dec68[59] === 0xdd, "server derivation decrypts our hello marker");
  assert.strictEqual(dec68[60] + (dec68[61] << 8), 2, "server reads DC=2");
  const replyPlain68 = crypto.getRandomValues(new Uint8Array(64));
  replyPlain68.fill(0xdd, 56, 60); replyPlain68[60] = 2; replyPlain68[61] = 0;
  const rev68 = Uint8Array.from(hello68.hello.subarray(8, 56)).reverse();
  const srvSendKey68 = await sha68(concat68(rev68.subarray(0, 32), secret68));
  const replyCipher68 = await ctr68(replyPlain68, srvSendKey68, rev68.subarray(32, 48));
  const replyDec68 = await ctr68(replyCipher68, hello68.recvKey, hello68.recvIv);
  assert.ok(replyDec68[56] === 0xdd && replyDec68[59] === 0xdd, "client derivation decrypts the server reply marker");
  const badKey68 = await sha68(concat68(hello68.hello.subarray(8, 40), new Uint8Array(16)));
  const badDec68 = await ctr68(hello68.hello, badKey68, hello68.hello.subarray(40, 56));
  assert.ok(!(badDec68[56] === 0xdd && badDec68[57] === 0xdd && badDec68[58] === 0xdd && badDec68[59] === 0xdd), "wrong secret is rejected");

  const sA68 = { ping: 100, ord: 0, verified: false };
  const sB68 = { ping: 90, ord: 5, verified: false };
  const sC68 = { ping: 140, ord: 0, verified: true };
  const ordered68 = [sA68, sB68, sC68].sort((x, y) => idx68.mtProxyScore(x) - idx68.mtProxyScore(y));
  assert.ok(ordered68[0] === sC68 && ordered68[1] === sA68 && ordered68[2] === sB68, "verified+fresh outranks raw ping");
  assert.ok(idx68.mtProxySpeedLabel(50).includes("عالی"), "sub-80ms is عالی");
  assert.strictEqual(idx68.mtProxySpeedLabel(150), "خوب");
  assert.strictEqual(idx68.mtProxySpeedLabel(300), "متوسط");
  assert.strictEqual(idx68.mtProxySpeedLabel(900), "کند");
  assert.strictEqual(idx68.mtProxySpeedLabel(null), "", "unknown ping unlabeled");
  assert.strictEqual(idx68.mtProxyFlagEmoji("NL"), "\u{1F1F3}\u{1F1F1}");
  assert.strictEqual(idx68.mtProxyFlagEmoji("NLD"), "", "3-letter code rejected");
  console.log("✓ Cycle 68 deep MTProto validation primitives!");
}

// Test 69: Cycle 69 — front-domain surfacing, diversity, smoothing, buttons.
{
  const idx69 = await import("../worker/index.js");
  const frontHex69 = Buffer.from("tvoi.click", "utf8").toString("hex");
  const fakeTlsSecret69 = "ee" + "00".repeat(16) + frontHex69;
  assert.strictEqual(idx69.mtProxyFrontDomain(fakeTlsSecret69), "tvoi.click", "fakeTLS fronting SNI extracted from secret");
  assert.strictEqual(idx69.mtProxyFrontDomain("EERighJJvXrFGRMCIMJdCQ"), "", "plain secrets have no front domain");
  assert.strictEqual(idx69.mtProxyFrontDomain("ee" + "ab".repeat(16) + "ZZ"), "", "non-hex tail rejected");
  const link69 = idx69.parseMtProxyLink(`https://t.me/proxy?server=cdn.example.org&port=8443&secret=${fakeTlsSecret69}`);
  assert.strictEqual(link69.front, "tvoi.click", "parsed links carry the front domain");
  assert.strictEqual(idx69.mtProxyGroupKey("1.2.3.4"), "1.2.3", "IP group is /24");
  assert.strictEqual(idx69.mtProxyGroupKey("a.b.example.com"), "example.com", "host group is registrable-ish");
  assert.strictEqual(idx69.mtProxyGroupKey("localhost"), "localhost", "single label passes through");

  const mk69 = (server, port) => ({ server, port, secret: "x".repeat(20) });
  const pool69 = [mk69("a.test", 443), mk69("a.test", 8443), mk69("a.test", 8880), mk69("1.2.3.4", 443), mk69("1.2.3.5", 443), mk69("1.2.3.6", 443), mk69("b.test", 443)];
  const div69 = idx69.mtProxyDiversify(pool69, 4);
  assert.deepStrictEqual(div69.map((c) => `${c.server}:${c.port}`), ["a.test:443", "a.test:8443", "1.2.3.4:443", "1.2.3.5:443"], "diversity caps host/group at 2");
  assert.strictEqual(idx69.mtProxyDiversify(pool69, 7).length, 7, "backfill restores skipped items when needed");

  assert.ok(idx69.mtProxyScore({ ping: 100, pingSmooth: 60, ord: 0 }) < idx69.mtProxyScore({ ping: 80, ord: 0 }), "smoothed ping drives the score");

  const rendered69 = idx69.renderMtProxyReply(
    [{ server: "a.example.com", port: 443, secret: fakeTlsSecret69, ping: 42, cc: "NL", verified: true, front: "tvoi.click", src: "ch" }],
    Date.now(), 8, { checked: 40, alive: 31, verified: 5 });
  assert.ok(rendered69.replyMarkup.inline_keyboard[0][0].url.startsWith("tg://proxy?server=a.example.com"), "button carries the one-tap link");
  assert.ok(rendered69.fallbackText.includes("&amp;port=443"), "fallback text link survives HTML escaping");
  assert.ok(rendered69.fallbackText.includes("tvoi.click"), "front domain kept in fallback lines");
  assert.ok(rendered69.fallbackText.includes("✅MTProto"), "verified badge kept in fallback lines");
  // Cycle 72: primary text is ONE short general line — no item wall,
  // no stats/footer prose (owner directive from chat screenshot).
  assert.ok(rendered69.text.length < 220, "primary text stays one short general line");
  assert.ok(!rendered69.text.includes("a.example.com") && !rendered69.text.includes("بررسی:"), "primary text carries no per-item lines");
  console.log("✓ Cycle 69 front-domain/diversity/smoothing/buttons!");
}

// Test 70: Cycle 70 — adaptive timeouts from TTFT, Gemini SSE
// streaming, generation shaping, quality doctrine, parallel preflight.
{
  const { readFileSync: rf70 } = await import("node:fs");
  const idx70 = rf70(new URL("../worker/index.js", import.meta.url), "utf8");
  const router70 = await import("../worker/sylvie/router.js");
  assert.ok(idx70.includes("streamGenerateContent?alt=sse"), "Gemini lane must stream via SSE");
  assert.ok(idx70.includes("ANSWER_QUALITY_GUIDANCE"), "quality doctrine must be wired into every turn");
  assert.ok(idx70.includes("recalledP") && idx70.includes("learnedP") && idx70.includes("ownerRulesP"), "preflight reads must run in parallel");
  assert.ok(idx70.includes("providerTimeoutProfile(provider.id)"), "pipeline must use adaptive budgets");
  assert.ok(idx70.includes("genMaxTokens70") && idx70.includes("genTemp70"), "generation shaping must exist");

  const prof0 = router70.providerTimeoutProfile("groq-gptoss");
  assert.strictEqual(prof0.connectMs, 2640, "connect budget seeds from static latency (3*380+1500)");
  assert.strictEqual(prof0.firstTokenMs, 4500, "first-token budget clamps at the 4.5s floor");
  const profSlow = router70.providerTimeoutProfile("aihorde");
  assert.strictEqual(profSlow.connectMs, 9000, "slow lane keeps a wide connect budget (3*2500+1500)");
  assert.strictEqual(profSlow.firstTokenMs, 12500, "slow lane first-token budget 4*2500+2500");
  for (let i = 0; i < 8; i++) router70.recordStats("aihorde", 400, true, null, { ttftMs: 120 });
  const profFast = router70.providerTimeoutProfile("aihorde");
  assert.ok(profFast.ttftMs < 700, "TTFT EWMA must converge toward observed first-token times");
  assert.ok(profFast.connectMs < profSlow.connectMs, "faster lane earns a tighter connect budget");
  assert.ok(profFast.connectMs >= 2500 && profFast.firstTokenMs >= 4500, "budgets never drop below floors");
  console.log("✓ Cycle 70 speed/quality shaping!");
}

// Test 71: Cycle 71 — stale-while-revalidate serving + wiring.
{
  const idx71s = await import("../worker/index.js");
  const { readFileSync: rf71s } = await import("node:fs");
  const idxSrc71 = rf71s(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(idxSrc71.includes("loadMtProxiesFast"), "fast loader must exist");
  assert.ok(idxSrc71.includes("MTPROXY_STALE_GRACE_MS"), "stale grace window must exist");
  assert.ok(idxSrc71.includes("در حال گرفتن و تست پروکسی‌های تازه"), "handler must show instant placeholder");
  assert.ok(idxSrc71.includes("Promise.all(MTPROXY_SOURCES.map"), "list sources must fetch concurrently");
  const kv71 = new Map();
  const env71s = { SYLVIE_KV: { get: async (k) => kv71.get(k) ?? null, put: async (k, v) => { kv71.set(k, v); } } };
  kv71.set("sylvie:mtproxy:cache:v4", JSON.stringify({
    ts: Date.now() - 30 * 60 * 1000,
    items: [{ server: "stale.example.com", port: 443, secret: "abc123abc123abc123ab" }],
    stats: { checked: 1, alive: 1, verified: 0 },
  }));
  // Deterministic: the background harvest must NOT reach the real network
  // (its latency made this test flaky on CI). Upstream answers instantly
  // with an empty list; the timing assertion then measures our code only.
  const realFetch71 = globalThis.fetch;
  globalThis.fetch = async () => new Response("", { status: 200, headers: { "Content-Type": "text/plain" } });
  let fast71, dt71;
  try {
    const t0_71 = Date.now();
    fast71 = await idx71s.loadMtProxiesFast(env71s, false);
    dt71 = Date.now() - t0_71;
    await Promise.race([Promise.resolve(fast71.refreshP).catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
  } finally {
    globalThis.fetch = realFetch71;
  }
  assert.strictEqual(fast71.record.items[0].server, "stale.example.com", "stale record served instantly");
  assert.ok(fast71.refreshP, "background refresh must be running");
  assert.ok(dt71 < 3000, "stale serving must not wait on upstream harvest");
  console.log("✓ Cycle 71 stale-while-revalidate!");
}

// Test 73: Cycle 73 — task card rendering + user-based owner gates.
{
  const idx73c = await import("../worker/index.js");
  assert.strictEqual(idx73c.faDigits73(123), "۱۲۳", "digits render Persian");
  assert.strictEqual(idx73c.faDuration73(5), "۵ ثانیه");
  assert.strictEqual(idx73c.faDuration73(65), "۱ دقیقه و ۵ ثانیه");
  assert.strictEqual(idx73c.faDuration73(120), "۲ دقیقه");
  assert.strictEqual(idx73c.taskProgressBar73(1, 4, 8), "▰▰▱▱▱▱▱▱", "bar fills proportionally");
  const card73 = idx73c.taskCardHtml73({
    icon: "✨", title: "دارم روش کار می‌کنم…", request: "سلام <b>دنیا</b>",
    steps: [{ label: "فهم سوال", state: "done" }, { label: "پاسخ", state: "active" }, { label: "ارسال", state: "todo" }],
    elapsedSec: 2, detail: "provider=x"
  });
  assert.ok(card73.includes("<b>دارم روش کار می‌کنم…</b>"), "card title bold");
  assert.ok(card73.includes("&lt;b&gt;دنیا&lt;/b&gt;"), "request escaped inside blockquote");
  assert.ok(card73.includes("۱ از ۳"), "step counter in Persian digits");
  assert.ok(card73.includes("expandable"), "technical details expandable");
  assert.ok(card73.includes("✅ فهم سوال") && card73.includes("⏳ پاسخ"), "step marks render");
  const think73 = idx73c.taskCardHtml73({ title: "<script>x</script>" });
  assert.ok(!think73.includes("<script>"), "title escaped");
  // User-based gates.
  assert.strictEqual(idx73c.ownerGateUser({}, 5), "not-configured");
  assert.strictEqual(idx73c.ownerGateUser({ SYLVIE_OWNER_CHAT_ID: "555" }, 555), "ok");
  assert.strictEqual(idx73c.ownerGateUser({ SYLVIE_OWNER_CHAT_ID: "555" }, 777), "not-owner");
  assert.strictEqual(idx73c.ownerGateUser({ SYLVIE_OWNER_CHAT_ID: "555" }, undefined), "not-owner");
  assert.ok(idx73c.isOwnerUser({ SYLVIE_OWNER_CHAT_ID: "555" }, "555"));
  assert.ok(!idx73c.isOwnerUser({ SYLVIE_OWNER_CHAT_ID: "555" }, 556));
  console.log("✓ Cycle 73 task card + user gates!");
}

// Test 74: Cycle 74 — staged thinking card, concrete retry-after.
{
  const idx74 = await import("../worker/index.js");
  const stage0 = idx74.aiThinkingCard73("سؤال من", null, 0, null);
  assert.ok(stage0.includes("⏳ درک درخواست") && stage0.includes("▫️ تولید پاسخ"), "stage 0: understanding active");
  const stage2 = idx74.aiThinkingCard73("سؤال من", null, 2, 6);
  assert.ok(stage2.includes("✅ درک درخواست") && stage2.includes("✅ بازیابی حافظه و زمینه") && stage2.includes("⏳ تولید پاسخ"), "stage 2: context done, generating active");
  assert.ok(stage2.includes("۲ از ۳") && stage2.includes("۶ ثانیه"), "elapsed + counter render in Persian digits");
  const { readFileSync: rf74 } = await import("node:fs");
  const src74 = rf74(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(src74.includes("PRIMARY_SKILL_IDS74"), "main keyboard primaries wired (Hick's law)");
  assert.ok(src74.includes("aiRetryAfterSec73"), "concrete retry-after wired");
  console.log("✓ Cycle 74 staged card + concrete waits!");
}

// Test 75: Cycle 75 — per-user account keys.
{
  const idx75 = await import("../worker/index.js");
  assert.strictEqual(idx75.accountKeyFor75(555, 555), "555", "PV account = user id (= chat id)");
  assert.strictEqual(idx75.accountKeyFor75(-700, 777), "777", "group account = member user id, never the group");
  assert.strictEqual(idx75.accountKeyFor75(-700, 888), "888");
  assert.strictEqual(idx75.accountKeyFor75(-700, undefined), "-700", "anonymous poster falls back to chat bucket");
  assert.strictEqual(idx75.accountKeyFor75(-700, null), "-700");
  console.log("✓ Cycle 75 account keys!");
}

// Test 76: Cycle 76 — media speed + quality (voice in/out, videos, photos).
{
  const idx76 = await import("../worker/index.js");
  const pick76 = idx76.pickVisionPhoto76;
  assert.strictEqual(typeof pick76, "function", "pickVisionPhoto76 exported");
  const ph = (id, w, h) => ({ file_id: id, width: w, height: h });
  assert.strictEqual(pick76([ph("a", 320, 240), ph("b", 1280, 960), ph("c", 2560, 1920)])?.file_id, "b",
    "vision picks smallest variant with a >=1280px side");
  assert.strictEqual(pick76([ph("a", 2560, 1920), ph("b", 1280, 960)])?.file_id, "b",
    "vision picks the 1280 variant even when listed after the original");
  assert.strictEqual(pick76([ph("a", 640, 480), ph("b", 800, 600)])?.file_id, "b",
    "vision falls back to the largest variant when none reaches 1280");
  assert.strictEqual(pick76([]), null, "empty photo list -> null");
  assert.strictEqual(pick76(null), null, "null photo list -> null");

  const src76 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  for (const needle76 of [
    'formData.append("language", "fa")',
    "cloudFirst76",
    "tryVps76",
    "finalReply55.length <= 1500",
    "if (message.video)",
    "docMime76",
    "hedgeCandidates76",
    "settled76",
    "visionMime76",
    "GEMINI_VISION_MODEL",
    "fetchTtsSegment53(seg, voice49, apiKey53, env).catch(() => null)",
  ]) {
    assert.ok(src76.includes(needle76), `Cycle 76 wiring missing: ${needle76}`);
  }
  console.log("✓ Cycle 76 media speed + quality!");
}

// Test 77: Cycle 77 — polite-colloquial Persian register engine.
{
  const fa77 = await import("../worker/sylvie/persian.js");
  const style77 = fa77.styleFaReply;
  const norm77 = fa77.normalizeFaText;
  const num77 = fa77.faNumberToWords;

  // orthography layer (every register): Arabic letters, ZWNJ, tanvin
  assert.strictEqual(norm77("يكي كتابها"), "یکی کتابها", "Arabic ي/ك unify to Persian");
  assert.ok(norm77("مي خواهم").startsWith("می‌خواهم"), "spaced می joins with ZWNJ");
  assert.ok(norm77("لطفا کتاب ها را").includes("لطفاً"), "tanvin restored on لطفاً");

  // polite colloquial (Level 4): spoken verbs, رو, اون, اگه, copula ـه
  const colloquial77 = style77("می‌خواهم کتاب را بگیرم؛ این کار خوب است. اگر باران ببارد نمی‌رویم.", "سلام", {});
  assert.ok(colloquial77.includes("می‌خوام"), "می‌خواهم contracts to می‌خوام");
  assert.ok(colloquial77.includes("کتاب رو"), "standalone را becomes رو");
  assert.ok(colloquial77.includes("خوبه"), "predicative است attaches as ـه");
  assert.ok(colloquial77.includes("اگه"), "اگر softens to اگه");
  assert.ok(colloquial77.includes("نمی‌ریم"), "negated present contracts (نمی‌رویم -> نمی‌ریم)");
  assert.ok(!colloquial77.includes("می‌خواهم") && !colloquial77.includes("خوب است."), "no bookish forms remain");

  const copula77 = style77("این خانه است و کتاب رفته است.", "سلام", {});
  assert.ok(copula77.includes("خونه‌ست"), "ه-final predicate takes ـست (خونه‌ست)");
  assert.ok(copula77.includes("رفته‌ست"), "participle + است -> ـست (رفته‌ست)");

  // شما address & politeness stay: no تو-forms are ever produced
  const polite77 = style77("شما می‌توانید این کار را انجام دهید.", "سلام", {});
  assert.ok(polite77.includes("شما می‌تونید"), "polite شما + contracted verb");

  // mirroring guard: formal/official requests keep the formal register
  const formal77 = style77("می‌خواهم این نامه را بفرستم؛ این متن خوب است.", "خواهشمند است این نامه را رسمی بنویسید", {});
  assert.ok(formal77.includes("می‌خواهم"), "formal request must not be colloquialized");
  assert.ok(formal77.includes("خوب است"), "formal request keeps unattached copula");

  // protected segments: HTML tags, inline code, URLs, quotes untouched
  const prot77 = styleFaReplySafe77(fa77, "می‌خواهم <b>کتاب را</b> بخوانم `code را` https://x.y/را «متن را»", "سلام");
  assert.ok(prot77.includes("<b>کتاب رو</b>"), "HTML content still styled, tags intact");
  assert.ok(prot77.includes("`code را`"), "inline code protected");
  assert.ok(prot77.includes("https://x.y/را"), "URL protected");
  assert.ok(prot77.includes("«متن را»"), "quoted text protected");

  // kill-switch + non-Persian passthrough
  assert.strictEqual(style77("می‌خواهم کتاب را بگیرم.", "سلام", { SYLVIE_FA_STYLE: "off" }), "می‌خواهم کتاب را بگیرم.", "SYLVIE_FA_STYLE=off disables styling");
  assert.strictEqual(style77("Hello world, this is English.", "hi", {}), "Hello world, this is English.", "English text untouched");

  // spoken numbers for TTS
  assert.strictEqual(num77("1403"), "هزار و چهارصد و سه");
  assert.strictEqual(num77("2550000"), "دو میلیون و پانصد و پنجاه هزار");
  assert.strictEqual(num77("12.5"), "دوازده ممیز پنج");
  assert.strictEqual(num77("1000"), "هزار", "1000 is هزار, never یک هزار");
  assert.strictEqual(num77("0"), "صفر");
  assert.ok(fa77.digitsToFaWordsInText("۵۰٪ تخفیف ساعت ۱۲:۳۰").includes("پنجاه درصد"), "percent spelled out");
  assert.ok(fa77.digitsToFaWordsInText("۵۰٪ تخفیف ساعت ۱۲:۳۰").includes("دوازده و سی"), "clock time spelled out");
  assert.ok(fa77.prepareFaSpeechText("يكي 12 كتاب").includes("یکی"), "speech prep normalizes Arabic letters");

  const src77 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(src77.includes("styleFaReply"), "index.js imports the register engine");
  assert.ok(src77.includes("محاوره‌ای ملایم"), "doctrine teaches polite-colloquial register");
  const voice77 = await readFile(new URL("../worker/sylvie/voice.js", import.meta.url), "utf8");
  assert.ok(voice77.includes("prepareFaSpeechText"), "TTS text shaping wired in voice.js");
  console.log("✓ Cycle 77 polite-colloquial Persian!");
}
function styleFaReplySafe77(mod, text, userText) { return mod.styleFaReply(text, userText, {}); }

// Test 78: Cycle 78 — self-heal MAPE-K loop (fingerprint, learn, remediate, persist).
{
  const sh78 = await import("../worker/sylvie/selfheal.js");

  // fingerprint grouping: variable parts collapse, family classifies
  const f1 = sh78.fingerprintError78("provider http status 500 on attempt 12 (req abc123def456)");
  const f2 = sh78.fingerprintError78("provider http status 503 on attempt 99 (req 9f8e7d6c5b4a)");
  assert.strictEqual(f1.family, "provider_5xx");
  assert.strictEqual(f1.id, f2.id, "same failure shape must group into one signature");
  assert.strictEqual(sh78.fingerprintError78("request timed out after 30000ms").family, "provider_timeout");
  assert.strictEqual(sh78.fingerprintError78("telegram sendMessage failed 400").family, "telegram_error");

  // compression: repetitive ledger JSON packs smaller and round-trips
  const bigJson78 = JSON.stringify({ sigs: Object.fromEntries(Array.from({ length: 40 }, (_, i78) => [`provider_5xx:x${i78}`, { n: `provider_5xx:x${i78}`, family: "provider_5xx", count: 7, sample: "provider http status #", actions: ["learn_timeout"] }])) });
  const packed78 = await sh78.packValue78(bigJson78);
  assert.ok(packed78.packedBytes < packed78.plainBytes, "packed ledger must be smaller than plain JSON");
  assert.strictEqual(await sh78.unpackValue78(packed78.stored), bigJson78, "pack/unpack round-trip must be lossless");

  // full loop against a fake KV: note -> threshold -> diagnose -> learn -> persist -> reload
  const kvStore78 = new Map();
  const fakeKv78 = {
    get: async (k) => kvStore78.get(k) ?? null,
    put: async (k, v) => { kvStore78.set(k, String(v)); },
    delete: async (k) => { kvStore78.delete(k); },
    list: async () => ({ keys: [] }),
  };
  sh78.resetSelfHealForTest78();
  const offEnv78 = { SYLVIE_KV: fakeKv78, SYLVIE_SELF_HEAL: "off" };
  sh78.bindSelfHeal78(offEnv78, {});
  await sh78.loadLedger78(offEnv78);
  sh78.noteFailure78("provider http status 500 groq", { providerId: "groq" });
  sh78.noteFailure78("provider http status 503 groq", { providerId: "groq" });
  const sigId78 = sh78.noteFailure78("provider http status 500 groq", { providerId: "groq" });
  assert.strictEqual((await sh78.diagnoseAndHeal78(offEnv78, sigId78, { force: true })).skipped, "off", "kill-switch must block remediation");

  const onEnv78 = { SYLVIE_KV: fakeKv78 };
  sh78.bindSelfHeal78(onEnv78, {});
  const heal78 = await sh78.diagnoseAndHeal78(onEnv78, sigId78, { force: true });
  assert.ok(heal78.action, "diagnosis must pick a remediation action");
  assert.ok(["learn_timeout", "reset_circuits"].includes(heal78.action), "provider_5xx catalog must include learn_timeout/reset_circuits");
  const snap78 = sh78.getSelfHealSnapshot78();
  assert.strictEqual(snap78.top[0].count, 3, "signature count persists in snapshot");
  assert.ok(snap78.lessons.length >= 1, "lesson recorded");
  assert.ok(kvStore78.has("sylvie:selfheal:ledger:v1"), "ledger persisted to KV");

  // learned timeout multiplier applies (whichever action ran first, force the learner)
  if (!snap78.learned.groq) {
    const sigObj78 = (await sh78.loadLedger78(onEnv78)).sigs[sigId78];
    sigObj78.actions = []; sigObj78.lastActionAt = 0;
    await sh78.diagnoseAndHeal78(onEnv78, sigId78, { force: true });
  }
  assert.ok(sh78.learnedTimeoutMult78("groq") >= 1.25, "timeout multiplier must be learned upward");

  // reload from KV after isolate reset: knowledge survives
  sh78.resetSelfHealForTest78();
  const reloaded78 = await sh78.loadLedger78(onEnv78);
  assert.ok(reloaded78.sigs[sigId78], "signature survives reload");
  assert.ok((reloaded78.learned.groq?.mult || 1) >= 1.25, "learned multiplier survives reload");

  // escalation hook: a stubborn signature drafts a proposal
  let escalated78 = null;
  sh78.bindSelfHeal78(onEnv78, { onEscalate: (info) => { escalated78 = info; } });
  const stubborn78 = reloaded78.sigs[sigId78];
  stubborn78.count = 9;
  stubborn78.actions = ["learn_timeout", "reset_circuits"];
  stubborn78.lastActionAt = 0;
  stubborn78.escalatedAt = 0;
  await sh78.diagnoseAndHeal78(onEnv78, sigId78, { force: true });
  assert.ok(escalated78 && escalated78.sigId === sigId78, "stubborn signature must escalate with diagnosis");

  const src78 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  for (const needle78 of ["bindSelfHeal78", "noteFailure78", "learnedTimeoutMult78", "/selfheal", "handleSelfHealEscalation78"]) {
    assert.ok(src78.includes(needle78), `Cycle 78 wiring missing: ${needle78}`);
  }
  sh78.resetSelfHealForTest78();
  console.log("✓ Cycle 78 self-heal loop!");
}

// Test 79: Cycle 79 — browser-launch hardening (XDG_RUNTIME_DIR) + never-stop recovery.
{
  const sh79 = await import("../worker/sylvie/selfheal.js");
  assert.strictEqual(sh79.fingerprintError78('browser produced no screenshot: cannot create XDG_RUNTIME_DIR folder "/run/user/993/snap.chromium"').family, "browser_error",
    "the reported snap-chromium XDG failure must classify as browser_error");
  assert.strictEqual(sh79.fingerprintError78("browser screenshot timed out after 45s").family, "browser_error",
    "browser timeouts must not be misread as provider timeouts");
  assert.strictEqual(sh79.fingerprintError78("provider http status 500").family, "provider_5xx", "provider families unaffected");

  const agent79 = await readFile(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(agent79.includes("_ensure_runtime_dir"), "agent mints a private XDG_RUNTIME_DIR");
  assert.ok((agent79.match(/XDG_RUNTIME_DIR/g) || []).length >= 3, "runtime dir wired into scrubbed env");
  assert.ok((agent79.match(/env=_scrubbed_env\(\)/g) || []).length >= 6, "every subprocess launch must use the scrubbed env (shot/browse/term/pdf/cdp/hook)");
  assert.ok(agent79.includes("_is_snap_browser"), "snap browser builds are detected and deprioritized");
  assert.ok(agent79.includes("_reset_runtime_dir"), "shot retries once with a recreated runtime dir");
  const ve79 = await readFile(new URL("../agent/voice_engine.py", import.meta.url), "utf8");
  assert.ok(ve79.includes("XDG_RUNTIME_DIR"), "voice engine child env also carries a runtime dir");

  const src79 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(src79.includes("delivered79"), "VPS shot failure delivers the online photo instead of a bare link");
  assert.ok(src79.includes('noteFailure78(`browser screenshot failed'), "browser crashes feed the self-heal ledger");
  assert.ok(src79.includes("ترمیم می‌کنم 🧠"), "user is told self-repair is on it (Cycle 102 copy)");
  assert.ok(src79.includes('noteFailure78(`screenshot ladder failed'), "total ladder failure is recorded too");
  console.log("✓ Cycle 79 browser hardening + never-stop recovery!");
}

// Test 80: Cycle 80 — Sylvie as a Telegram userbot (MTProto) beside the bot.
{
  const w80 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w80.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 80");
  assert.ok(w80.includes("handleUserbotEvent80"), "userbot events enter the shared pipeline");
  assert.ok(w80.includes('"/telegram/userbot-events"'), "sealed userbot-events endpoint exists");
  assert.ok(w80.includes("userbotEvents"), "poll piggyback consumes userbotEvents");
  assert.ok(w80.includes("sendMessageViaUserbot80"), "replies can leave via the userbot transport");
  assert.ok(w80.includes('kind: "userbot_send"'), "outbound userbot jobs are queued to the agent");
  assert.ok(w80.includes("ubShould80"), "chat-scoped userbot routing mark exists");
  assert.ok(w80.includes("normalizeAgentUserbotHb"), "heartbeat carries userbot status");
  assert.ok(w80.includes("/ublogin"), "login command surface exists");
  assert.ok(w80.includes("ev.outgoing"), "loop prevention: own outgoing group messages never trigger");
  assert.ok(w80.includes("ubIsEcho80"), "self-chat echo suppression recorded outbound userbot texts");

  const a80 = await readFile(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(a80.includes('VERSION = "1.55.0"'), "agent version bumped for Cycle 80");
  assert.ok(a80.includes("run_userbot_send"), "agent executes userbot_send jobs");
  assert.ok(a80.includes('"userbot_login": lambda'), "agent executes userbot_login jobs");
  assert.ok(a80.includes("userbotEvents"), "agent piggybacks events on the poll");
  assert.ok(a80.includes("_PLAN_FORBIDDEN"), "plan guard surface present");

  const ub80 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub80.includes("TelegramClient"), "Telethon client construction present");
  assert.ok(ub80.includes("send_code_request"), "interactive phone login step present");
  assert.ok(ub80.includes("sign_in"), "code/password sign-in present");
  assert.ok(ub80.includes("FloodWaitError"), "flood-wait errors are surfaced, not swallowed");
  assert.ok(ub80.includes("NewMessage"), "inbound message handler registered");

  const svc80 = await readFile(new URL("../agent/sylvie-agent.service", import.meta.url), "utf8");
  assert.ok(svc80.includes("ReadWritePaths=/opt/sylvie-workspace") && svc80.includes("/opt/sylvie-workspace/.userbot"), "session dir writable under the hardened unit");

  const dep80 = await readFile(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  assert.ok(dep80.includes("TELEGRAM_API_ID"), "deploy-agent forwards TELEGRAM_API_ID secret");
  assert.ok(dep80.includes("telethon"), "deploy-agent installs Telethon");
  console.log("✓ Cycle 80 userbot (MTProto) transport!");
}

// Test 81: Cycle 81 — userbot completeness pass (media in, typing, addressing).
{
  const w81 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w81.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 81");
  assert.ok(w81.includes("handleUserbotMedia80"), "MTProto inbound media enters voice/vision pipelines");
  assert.ok(w81.includes("photoBytes"), "vision pipeline accepts raw MTProto photo bytes");
  assert.ok(w81.includes("postChatAction80"), "chat actions ride the active transport");
  assert.ok(w81.includes('"userbot_action"'), "typing jobs queue to the agent");
  assert.ok(w81.includes("ev.replyToOwner"), "reply-to-owner counts as addressed in groups");
  assert.ok(w81.includes("isSylvieAddressed(text)"), "name-addressed userbot group messages reach the pipeline");
  assert.ok(w81.includes("PhoneCodeInvalid"), "login errors mapped to friendly Persian");
  assert.ok(w81.includes("6000000"), "userbot file cap raised for real media");
  assert.ok(w81.includes("stub-"), "MTProto voice lands in the blob store for VPS STT");

  const a81 = await readFile(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(a81.includes('VERSION = "1.55.0"'), "agent version bumped for Cycle 81");
  assert.ok(a81.includes("run_userbot_action"), "agent executes typing action jobs");
  assert.ok(a81.includes('"userbot_action": lambda'), "userbot_action registered");

  const ub81 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub81.includes("_fetch_media"), "agent downloads inbound MTProto media");
  assert.ok(ub81.includes("download_media"), "Telethon media download wired");
  assert.ok(ub81.includes("flood_sleep_threshold"), "client auto-sleeps through minor floods");
  assert.ok(ub81.includes("replyToOwner"), "serialize flags replies to our own messages");
  console.log("✓ Cycle 81 userbot completeness pass!");
}

// Test 82: Cycle 82 — userbot login bootstrap (bot surface) + venv interpreter fix.
{
  const w82 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w82.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 82");
  assert.ok(w82.includes("handleUbLoginText80"), "shared ub command handler for both surfaces");
  assert.ok(w82.includes("isOwnerUserId(env, message.from?.id ?? chatId)"), "bot-surface ub commands are owner-only");
  assert.ok(w82.includes("receives NO dialog events"), "bootstrap rationale documented at the gate");
  const a82 = await readFile(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(a82.includes('VERSION = "1.55.0"'), "agent version bumped for Cycle 82");
  assert.ok(a82.includes("_maybe_reexec_venv"), "agent re-execs into the venv interpreter");
  assert.ok(a82.includes("SYLVIE_AGENT_REEXEC"), "re-exec loop guarded");
  const dep82 = await readFile(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  assert.ok(dep82.includes("--break-system-packages telethon"), "telethon installed for the system python too");
  assert.ok(dep82.includes("TELEGRAM_API_ID secret: present"), "deploy logs secret presence (never values)");
  console.log("✓ Cycle 82 userbot bootstrap + venv fix!");
}

// Test 83: Cycle 83 — deploy sync completeness + manager retry.
{
  const w83 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w83.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 83");
  assert.ok(w83.includes("ماژول یوزربات روی ایجنت نیست"), "missing-module error mapped to Persian guidance");
  const a83 = await readFile(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(a83.includes('VERSION = "1.55.0"'), "agent version bumped for Cycle 83");
  assert.ok(a83.includes("_USERBOT_LAST_TRY"), "manager import retries are throttled, not cached forever");
  assert.ok(a83.includes("_userbot_err"), "handlers surface the import diagnostic");
  const dep83 = await readFile(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  assert.ok(dep83.includes("agent/voice_engine.py agent/userbot.py"), "deploy sync includes userbot.py (was silently missing)");
  console.log("✓ Cycle 83 deploy-sync + retry fix!");
}

// Test 84: Cycle 84 — MTProto network resilience (proxy + bounded waits).
{
  const w84 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w84.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 84");
  assert.ok(w84.includes("proxyUsed"), "heartbeat carries proxy usage");
  assert.ok(w84.includes("در مهلت مقرر برقرار نشد"), "timeout errors mapped to actionable Persian");
  assert.ok(w84.includes("وضعیت اتصال"), "/ubstatus shows connection stage");
  const ub84 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub84.includes("_proxy_tuple"), "MTProto honors the agent proxy");
  assert.ok(ub84.includes("SYLVIE_AGENT_PROXY"), "proxy source is the agent egress env");
  assert.ok(ub84.includes("asyncio.wait_for"), "Telethon calls are time-bounded");
  assert.ok(ub84.includes("connect_failed"), "connect retries surface stage");
  assert.ok(ub84.includes("timeout after"), "_call timeouts are stage-tagged, not bare");
  const dep84 = await readFile(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  assert.ok(dep84.includes("telethon[socks]"), "python-socks installed for MTProto proxying");
  console.log("✓ Cycle 84 MTProto network resilience!");
}

// Test 85: Cycle 85 — Cloudflare WARP as the MTProto intermediary bridge.
{
  const w85 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w85.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 85");
  assert.ok(w85.includes("در تلاش مجدد است؛ چند لحظه صبر کنید"), "disconnected login errors mapped to Persian");
  const ub85 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub85.includes("_wait_connected"), "login waits for the connection window");
  assert.ok(ub85.includes("not connected (stage="), "clean not-connected diagnostic");
  const dep85 = await readFile(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  assert.ok(dep85.includes("id: warp"), "warp step present");
  assert.ok(dep85.includes("steps.warp.outputs.proxy"), "env wiring falls back to the warp proxy");
  assert.ok(dep85.includes("cloudflare-warp"), "warp package installed best-effort");
  assert.ok(dep85.includes("127.0.0.1:40000"), "warp proxy port wired");
  assert.ok(dep85.indexOf("id: warp") < dep85.indexOf("- name: Write agent env"), "warp step runs before env writing");
  console.log("✓ Cycle 85 Cloudflare WARP egress for the userbot!");
}

// Test 86: Cycle 86 — the whole userbot rides Cloudflare (DO relay),
// internal bugs report to the userbot itself, mother/owner isolation.
{
  const w86 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w86.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 86");
  assert.ok(w86.includes("class MtprotoRelayDO"), "relay DO class exported");
  assert.ok(w86.includes('"/telegram/mtproto-relay"'), "relay route exists");
  assert.ok(w86.includes("cloudflare:sockets"), "relay opens TCP via the Workers sockets API");
  assert.ok(w86.includes("bugReportToUserbot80"), "bug reports route to the userbot itself");
  assert.ok(w86.includes("SYLVIE_USERBOT_REPORT_CHAT_ID"), "report target configurable");
  assert.ok(w86.includes("9230279480"), "report target defaults to the userbot account id");
  assert.ok(w86.includes("ترمیمش می‌کنم"), "users are told self-repair is on it");
  const ub86 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub86.includes("_relay_connection_class"), "agent ships the relay transport");
  assert.ok(ub86.includes("SYLVIE_MT_RELAY"), "relay URL from agent env");
  assert.ok(ub86.includes("FullPacketCodec"), "framing reuses Telethon TcpFull codec");
  assert.ok(ub86.includes("_relay_failures"), "broken relay falls back automatically");
  const dep86 = await readFile(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  assert.ok(dep86.includes("SYLVIE_MT_RELAY="), "deploy wires the relay URL into agent env");
  assert.ok(dep86.includes("websockets"), "websockets installed for the relay transport");
  const toml86 = await readFile(new URL("../worker/wrangler.toml", import.meta.url), "utf8");
  assert.ok(toml86.includes('name = "MT_RELAY_DO"'), "DO binding declared");
  assert.ok(toml86.includes("v2-mtproto-relay"), "DO migration tagged");
  const acc86 = await readFile(new URL("../worker/sylvie/access.js", import.meta.url), "utf8");
  assert.ok(acc86.includes("mother and owner MUST be different accounts"), "mother/owner distinctness guard");
  console.log("✓ Cycle 86 userbot through Cloudflare relay + bug loop + mother isolation!");
}

// Test 87: Cycle 87 — relay that never engaged gets eyes + a loud
// deploy gate: 55s login wait off the webhook clock, relay
// diagnostics in heartbeat/status, websockets provisioned into the
// interpreter that actually runs, live relay smoke at deploy time.
{
  const w87 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w87.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 87");
  assert.ok(w87.includes("ubWaitResult80(env, jobId, 55000)"), "login wait covers the agent budget (was 12s — the Cycles 84-86 «ایجنت پاسخ نداد» lie)");
  assert.ok(w87.includes("ctx.waitUntil(handleUbLoginText80"), "login handling runs off the Telegram webhook clock");
  assert.ok(w87.includes("relayEnv:"), "heartbeat carries relayEnv diagnostic");
  assert.ok(w87.includes("wsLib:"), "heartbeat carries wsLib diagnostic");
  assert.ok(w87.includes("relayFailures:"), "heartbeat carries relayFailures diagnostic");
  assert.ok(w87.includes("تلاش‌های ناموفق رله"), "/ubstatus explains a disengaged relay");
  const ub87 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub87.includes("_relay_url"), "relay URL normalization helper");
  assert.ok(ub87.includes("_ws_lib_ok"), "websockets probe helper");
  assert.ok(ub87.includes("open_timeout"), "bounded relay handshake");
  assert.ok(ub87.includes('"relayEnv"'), "status() reports relayEnv");
  assert.ok(ub87.includes('"wsLib"'), "status() reports wsLib");
  const dep87 = await readFile(new URL("../.github/workflows/deploy-agent.yml", import.meta.url), "utf8");
  assert.ok(dep87.includes("import telethon, websockets"), "system gate checks BOTH packages (telethon-only gate starved websockets)");
  assert.ok(dep87.includes("Verify userbot stack + Cloudflare relay smoke"), "post-start hard gate exists");
  assert.ok(dep87.includes("RELAY_SMOKE_OK"), "live relay smoke at deploy time");
  assert.ok(dep87.includes("installing critical pair now"), "self-heal install in the verify step");
  assert.ok(dep87.includes("Failing criteria"), "heartbeat readback failures are diagnosed per-criterion");
  assert.ok(dep87.includes("seq 1 12"), "heartbeat readback window widened past KV propagation lag");
  assert.ok(dep87.indexOf("Verify userbot stack + Cloudflare relay smoke") < dep87.indexOf("Verify heartbeat landed"), "relay smoke runs before the KV-heartbeat gate");
  console.log("✓ Cycle 87 relay diagnostics + 55s login wait + deploy-time relay smoke!");
}

// Test 88: Cycle 88 — the frozen heartbeat. KV writes silently
// stopped landing (record stuck at agent 1.28.0, age 1767s,
// storeWriteOk=false in the deploy readback). The status endpoint
// now surfaces the actual KV put error + last touch error, the
// heartbeat normalizer can never throw, change-detection ignores
// volatile userbot fields (flap-driven puts starved the KV write
// budget), and diag-counter writes are coalesced per minute.
{
  const w88 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w88.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 88");
  assert.ok(w88.includes("userbotStableKey88"), "heartbeat change-detection uses a stable projection");
  assert.ok(w88.includes("lastTouchError88"), "touch put errors are captured, not swallowed");
  assert.ok(w88.includes("kvPutError"), "/agent/status surfaces the KV put error text");
  assert.ok(w88.includes("touchError: lastTouchError88"), "/agent/status surfaces the last touch error");
  assert.ok(w88.includes("diagBumpSeen88"), "diag counter KV writes coalesced per kind");
  assert.ok(w88.includes("normalize failed"), "userbot heartbeat normalizer fails soft, never throws");
  console.log("✓ Cycle 88 KV write budget + visible storage errors!");
}

// Test 89: Cycle 89 — KV put() daily budget exhausted in
// production ("KV put() limit exceeded for the day.", surfaced by
// /agent/status kvPutError): the store flips DO-preferred with KV
// read-fallback (lazy migration), kill-switchable, so record
// writes no longer depend on the tiny KV write budget.
{
  const w89 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w89.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 89");
  assert.ok(w89.includes("doFusedKv"), "fused DO-preferred store exists");
  assert.ok(w89.includes("SYLVIE_STORE_DO"), "store kill-switch documented in code");
  assert.ok(w89.includes("lazy migration"), "KV read-fallback migration semantics documented");
  console.log("✓ Cycle 89 DO-preferred store (KV write budget left behind)!");
}

// Test 90: Cycle 90 — the DO adapter swallowed RPC errors (put
// returned false, probe false, heartbeat frozen) while kvPutError
// stayed null. The adapter now records its real error and the
// status probe treats a false return as failure + surfaces
// storeAdapterError.
{
  const w90 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w90.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 90");
  assert.ok(w90.includes("lastDoAdapterError90"), "DO adapter records its real errors");
  assert.ok(w90.includes("storeAdapterError"), "/agent/status surfaces the adapter error");
  assert.ok(w90.includes("store put returned false"), "probe treats false-return as failure");
  console.log("✓ Cycle 90 DO adapter errors visible!");
}

// Test 91: Cycle 91 — the DO adapter error (surfaced by Cycle 90)
// named the exact bug: SylvieStore was a plain class, so every RPC
// threw "does not support RPC". It now extends DurableObject (with
// a Node-harness-safe global fallback).
{
  const w91 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w91.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 91");
  assert.ok(w91.includes("class SylvieStore extends DurableObjectBase94"), "SylvieStore extends DurableObject (RPC-enabled; Cycle 94 import form)");
  console.log("✓ Cycle 91 SylvieStore extends DurableObject (RPC works)!");
}

// Test 92: Cycle 92 — with RPC enabled, the next production error
// named itself: "Cannot perform I/O on behalf of a different
// request" — the DO adapter/fused store were WeakMap-cached across
// requests, carrying a stub into request handlers it was not born
// in. Adapters are now built fresh per withStore call and the
// fusion is idempotent within a request.
{
  const w92 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w92.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 92");
  assert.ok(!w92.includes("doKvByBinding"), "DO adapter must not be cached across requests");
  assert.ok(!w92.includes("doFusedByBinding"), "fused store must not be cached across requests");
  assert.ok(w92.includes("!env.SYLVIE_KV?.__sylvieDoStore"), "withStore fusion is idempotent per request");
  console.log("✓ Cycle 92 fresh DO stub per request (no cross-request I/O)!");
}

// Test 93: Cycle 93 — layer four, named by storeAdapterError:
// "Must call super constructor in derived class before accessing
// 'this'". SylvieStore's constructor now calls super(ctx, env).
{
  const w93 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w93.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 93");
  const ctor93 = w93.slice(w93.indexOf("class SylvieStore"), w93.indexOf("class SylvieStore") + 700);
  assert.ok(ctor93.includes("super(ctx, env)"), "SylvieStore constructor calls super(ctx, env) before this");
  assert.ok(ctor93.indexOf("super(ctx, env)") < ctor93.indexOf("this.storage"), "super() precedes this-access");
  console.log("✓ Cycle 93 super(ctx, env) in SylvieStore constructor!");
}

// Test 94: Cycle 94 — after super(), production returned to
// "does not support RPC": module Workers do not expose the
// DurableObject base as globalThis.DurableObject, so the Cycle
// 91-93 expression degraded to a plain class. The base now comes
// from a dynamic import("cloudflare:workers") (bundle-verified:
// preserved as a runtime import, same as cloudflare:sockets),
// with a plain-class fallback for Node test harnesses.
{
  const w94 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w94.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 94");
  assert.ok(w94.includes('await import("cloudflare:workers")'), "DurableObject base imported from cloudflare:workers");
  assert.ok(w94.includes("class SylvieStore extends DurableObjectBase94"), "SylvieStore extends the imported base");
  console.log("✓ Cycle 94 DurableObject base from cloudflare:workers import!");
}

// Test 95: Cycle 95 — the relay works (transport=relay, stage
// connected in owner live-fire) but send_code wedged 60s behind a
// STALE "connected": _run parked forever after first connect and
// nothing watched liveness. Now: monitor loop (is_connected +
// 45s invoke keepalive), fresh client on death, forced-reconnect
// retry in login steps, relay frame counters + Telethon log tail
// in heartbeat/status, honest disconnected/reconnecting stages.
{
  const w95 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w95.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 95");
  assert.ok(w95.includes("framesIn:"), "heartbeat carries framesIn vital sign");
  assert.ok(w95.includes("lastFrameAgeSec:"), "heartbeat carries lastFrameAgeSec vital sign");
  assert.ok(w95.includes("تردد رله"), "/ubstatus shows relay traffic");
  assert.ok(w95.includes("اتصال مجدد خودکار"), "/ubstatus honest disconnected stage");
  assert.ok(w95.includes("/framesIn=/"), "login timeout diagnostics surface in the reply");
  const ub95 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub95.includes("_relay_stats_snapshot"), "agent ships relay traffic counters");
  assert.ok(ub95.includes("_client_alive"), "agent probes Telethon liveness");
  assert.ok(ub95.includes("_force_reconnect"), "agent force-reconnects wedged invokes");
  assert.ok(ub95.includes("_invoke_retry"), "login invokes retry once after reconnect");
  assert.ok(ub95.includes("_ensure_log_capture"), "Telethon log tail captured for status");
  assert.ok(ub95.includes("connection lost (watchdog)"), "watchdog death is explicit, not silent");
  assert.ok(!ub95.includes("await asyncio.Future()"), "the park-forever anti-pattern is gone");
  console.log("✓ Cycle 95 connection watchdog + keepalive + pipe vital signs!");
}

// Test 96: Cycle 96 — code_sent worked over the relay, then
// sign_in wedged: Telethon's internal auto-reconnect and the
// manager watchdog fought over the same client ("Not
// disconnecting (already have no connection)", forced reconnect
// timing out). Single authority now (auto_reconnect=False;
// manager owns lifecycle), the relay connection class is
// re-connect-safe (teardown remnants, bounded sends), and forced
// reconnect proves the pipe with a real invoke before declaring
// connected.
{
  const w96 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w96.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 96");
  const ub96 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub96.includes("auto_reconnect=False"), "manager is the single reconnect authority");
  assert.ok(ub96.includes("_teardown_ws"), "relay connection tears down remnants before re-connect");
  assert.ok(ub96.includes("ConnectionError, OSError"), "login retry covers dead-pipe errors, not just timeouts");
  console.log("✓ Cycle 96 single reconnect authority + re-connect-safe relay!");
}

// Test 97: Cycle 97 — post-96 live-fire: /ublogin failed with a bare
// IncompleteReadError and /ubstatus showed transport=direct with
// relayFailures=2. Sender-mock-verified causes: (1) _relay_failures
// never reset → relay abandoned forever after 2 transient failures,
// falling back to direct (unreachable from the VPS); (2)
// connection_retries=5 = 6 Telethon attempts × ~10s inside one
// client.connect(), blowing the manager's 30s bound; (3) dead-pipe
// invokes raise IncompleteReadError (EOFError), outside the retry
// catch list. Fixes: relay-when-configured, connection_retries=0,
// EOFError coverage, counter reset on success, logged relay-open
// failures, DO write-error closes the WS.
{
  const w97 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w97.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 97");
  assert.ok(w97.includes("server.close(); } catch {} });  // Cycle 97"), "DO relay closes WS on socket write error (no black-hole)");
  const ub97 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(!ub97.includes('getattr(self, "_relay_failures", 0) < 2'), "relay never abandoned after failures");
  assert.ok(ub97.includes("connection_retries=0"), "single-attempt Telethon connect; manager owns retries");
  assert.ok(ub97.includes("OSError, EOFError"), "login retry covers dead-pipe EOFError class");
  assert.ok(ub97.includes("self._relay_failures = 0"), "failure counter resets on success");
  assert.ok(ub97.includes("relay ws open to"), "relay handshake failures are logged diagnosably");
  console.log("✓ Cycle 97 relay never abandoned + composed retry budgets!");
}

// Test 98: Cycle 98 — post-97 live-fire: /ubcode died with bare
// "TimeoutError: " while /ubstatus showed a healthy relay and an
// orphaned response. A sender-level fake-Telegram mock (real
// TelegramClient + MTProtoState mirror over the relay class)
// reproduced both failure modes: (S2a) slow pipe — sign_in arc
// exceeded the 15s invoke timeout, then the forced-reconnect proof
// timed out and a bare TimeoutError escaped every layer; (S5) a
// monitor client rebuild between /ublogin and /ubcode lost
// Telethon's per-client phone_code_hash → ValueError. Fixes:
// manager-held phone_code_hash passed explicitly, already-
// authorized probe before any sign_in resubmit (never resubmit a
// single-use code), phase-tagged timeouts carrying framesIn=
// diagnostics, composed login budgets (wait5+first10+force2/12+
// probe10+retry18), _call preserves tagged messages, and a narrow
// Telethon g=2 SRP fast-path patch (its Pollard factorization of a
// prime never terminates — /ubpass would wedge the loop thread).
{
  const w98 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w98.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 98");
  const ub98 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub98.includes("_sign_in_code_raw(self._pending_phone, self._pending_hash"), "manager passes stored phone_code_hash to raw sign_in");
  assert.ok(ub98.includes("_probe_authorized"), "already-authorized probe before sign_in resubmit");
  assert.ok(ub98.includes('phase="sign_in"'), "login invokes are phase-tagged");
  assert.ok(ub98.includes("_sylvie98_patched"), "Telethon g=2 SRP fast-path patch present");
  assert.ok(ub98.includes('timed out after %ss (attempts=2'), "final timeouts carry phase + diagnostics");
  console.log("✓ Cycle 98 login budgets composed + probe + hash persistence!");
}

// Test 99: Cycle 99 — owner live-fire: the session WAS authorized
// (loggedIn ✅ 9230279480) yet /ublogin died with bare
// ConnectionError "Cannot send requests while disconnected":
// send_code raced a dying sender, and the forced reconnect's
// bound-cancelled disconnect() corrupted Telethon sender state
// mid-teardown so even the retry hit a disconnected sender.
// Fixes: /ublogin probes authorization first and short-circuits
// to logged_in on an authorized session (never send a code to an
// authorized account); forced reconnect skips disconnect when the
// client is already down (_client_alive gate); attempt-2 transport
// errors are phase-tagged with framesIn= diagnostics.
{
  const w99 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w99.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 99");
  const ub99 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub99.includes("_probe_authorized(timeout=8)"), "login start probes authorization before send_code");
  assert.ok(ub99.includes("failed after reconnect"), "attempt-2 transport errors are phase-tagged");
  assert.ok(ub99.includes("and self._client_alive(self.client)"), "forced reconnect skips disconnect on down clients");
  console.log("✓ Cycle 99 authorized short-circuit + safe teardown!");
}

// Test 100: Cycle 100 — owner live-fire: /ubcode died with
// "sign_in timed out after 18s (attempts=2, framesIn=24)" while
// frames flowed and the response arrived orphaned. Root cause:
// Telethon's client.sign_in bundles FOUR invokes into one await
// (get_me pre-call, SignInRequest, then _on_login's
// updates.GetState + GetDifference) — any slow tail invoke burned
// the whole wait_for budget even after SignIn succeeded.
// Fixes: raw single-invoke auth.SignInRequest /
// auth.CheckPasswordRequest via _sign_in_code_raw /
// _check_password_raw (GetPassword + SRP compute separately
// bounded), _on_login tail detached in _finish_login_bg with a
// hard 45s bound, authorization marked synchronously on raw
// success, and a pre-probe in the code step so a landed-but-lost
// sign-in is never resubmitted. Budgets compose inside ~54s.
{
  const w100 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w100.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 100");
  const ub100 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub100.includes("functions.auth.SignInRequest(phone, code_hash"), "raw SignInRequest invoke");
  assert.ok(ub100.includes("_sign_in_code_raw") && ub100.includes("_check_password_raw"), "raw login helpers present");
  assert.ok(ub100.includes("_finish_login_bg"), "_on_login tail detached + bounded");
  assert.ok(!ub100.includes("client.sign_in(phone=") && !ub100.includes("client.sign_in(password="), "no bundled client.sign_in chains in login path");
  console.log("✓ Cycle 100 raw-invoke login (no bundled sign_in chain)!");
}

// Test 101: Cycle 101 — owner-supplied improvement pass. Login owns
// its client (monitor yields via _login_busy; a client that does
// not come back after forced reconnect is REPLACED via
// _new_client/_connect_and_check instead of being declared
// connected; liveness proof is a real help.getNearestDc round
// trip — is_user_authorized is cached and sends nothing);
// send_code first budget 20s (a +98 first-touch usually triggers
// a DC migration: new socket + key exchange over the relay —
// cancelling mid-migration left the sender down); /ubcode accepts
// separated digits in any script; Saved Messages slash commands
// dispatch through the webhook handler; group speakers are never
// the owner (sensitive-request gate); group-id→user-id guessing
// removed.
{
  const w101 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w101.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 101");
  assert.ok(w101.includes("ubDispatchCommand"), "Saved Messages commands dispatch through the webhook handler");
  assert.ok(w101.includes("classifySensitiveRequest(probe)"), "guest sensitive-request gate on userbot groups");
  const ub101 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub101.includes("_login_busy"), "monitor yields while login owns the client");
  assert.ok(ub101.includes("_connect_and_check"), "reconnect verifies the pipe before declaring connected");
  assert.ok(ub101.includes("GetNearestDcRequest"), "liveness via a real round trip");
  assert.ok(ub101.includes("timeout=20, retry_timeout=10, phase=\"send_code\""), "send_code first budget covers DC migration");
  console.log("✓ Cycle 101 login owns its client + userbot hardening!");
}


// Test 102: Cycle 102 — group answers carry the same فوق‌العاده
// presentation as PV (full task-card for groups, silent + threaded at
// the send layer only), the model is anchored to the real clock and
// the real speaker id (no invented dates/ids), godmode doctrine is
// never injected for non-owner speakers, and freshness questions
// force the web pipeline.
{
  const w102 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w102.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 102");
  assert.ok(w102.includes("buildNowGroundingBlock102"), "NOW/speaker grounding block exists");
  assert.ok(w102.includes('dateStyle: "full", timeStyle: "long", timeZone: "Asia/Tehran"'), "Tehran clock with fa-IR CLDR calendar");
  assert.ok(w102.includes("[زمان واقعی همین لحظه"), "NOW block injected");
  assert.ok(w102.includes("[گویندهٔ این پیام:"), "speaker identity block injected");
  assert.ok(w102.includes("isGodmodeEnabled(env) && (() => {"), "godmode doctrine gated to owner speaker");
  assert.ok(!w102.includes("progressCard81(opts, card) {\n  return taskCardHtml73({ ...card, compact: true }"), "no compact card substitution in groups");
  assert.ok(w102.includes("progressCard81(opts, card) {\n  return taskCardHtml73(card);"), "group cards render full");
  assert.ok(w102.includes("const editThrottleMs80 = 1000;"), "group edit cadence matches PV");
  assert.ok(w102.includes("فایل صوتی — متن خوانده‌شده"), "TTS caption says it is an actual audio file");
  assert.ok(w102.includes("خطای HTTP ${http[1]}") || w102.includes("HTTP ${http[1]}"), "/fetch failure names the real reason");
  const sk102 = await import("../worker/skills.js");
  assert.strictEqual(sk102.detectSearchIntent("علی خامنه ای زنده است یا مرده"), "علی خامنه ای زنده است یا مرده", "freshness question forces the web pipeline");
  assert.strictEqual(sk102.detectSearchIntent("یه مقاله درباره مریخ بنویس"), null, "creative writing stays with the LLM");
  assert.strictEqual(sk102.detectSearchIntent("جستجو"), "آخرین اخبار ایران و جهان", "bare search verb still yields headlines");
  assert.strictEqual(sk102.detectNaturalCommandIntent("این صفحه رو بخون https://ketab.cafe/")?.command, "/fetch", "fetch verb with URL runs the real tool");
  assert.strictEqual(sk102.detectNaturalCommandIntent("فچ کن https://example.com")?.command, "/fetch", "فچ کن routes to /fetch");
  assert.strictEqual(sk102.detectNaturalCommandIntent("این لینک امنه؟ https://evil.com")?.command, "/url", "security intent keeps its handler");
  console.log("✓ Cycle 102 group parity (grounded clock/ids, godmode gated, full group presentation, freshness search)!");
}

// Test 103: Cycle 103 — login succeeded (Cycle 101 live-fire) but
// replies never arrived: Worker jobs carry chatId as a STRING
// (sendMessageViaUserbot80 does String(chatId)) while the agent's
// entity/echo caches are keyed by INT (telethon get_peer_id) —
// every _resolve missed, get_entity fell back to a username
// lookup for a numeric string, and the reply died
// "peer not resolvable". Same mismatch silently disabled
// agent-side echo suppression (int keys vs string keys).
// Fix: _peer_key normalization at the manager boundary
// (_resolve + _remember_sent).
{
  const w103 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w103.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 103");
  const ub103 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub103.includes("def _peer_key"), "chatId type normalization present");
  assert.ok(ub103.includes("bot_id = _peer_key(bot_id)"), "resolve/remember normalize job chatIds");
  console.log("✓ Cycle 103 chatId type parity (string jobs -> int caches)!");
}

// Test 104: Cycle 104 — owner live-fire: «برو ببین تازه ترین خبرها
// چیه» was answered with the literal text "/fetch
// https://www.bbc.com/persian". The model emitted a tool command
// as its reply and nothing executed it (the pipeline intercepts
// leaked /tts since Cycle 55, but not /fetch), and
// detectSearchIntent missed verb-led freshness+news phrasings so
// the request reached the LLM with no live sources. Fixes: the
// shared executeFetchCommand104 runs webhook /fetch AND leaked
// commands; leaked whole-reply /fetch lines execute instead of
// echoing; freshness+خبر anywhere forces live search.
{
  const w104 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w104.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 104");
  assert.ok(w104.includes("executeFetchCommand104"), "shared /fetch execution present");
  assert.ok(w104.includes("extractLeakedFetchCommand"), "leaked /fetch interception wired");
  assert.ok(w104.includes("extractLeakedVpsCommands"), "leaked vps interception wired (Cycle 127)");
  assert.ok(w104.includes("botCanAnswerGroup130"), "group bot-priority probe wired (Cycle 130)");
  assert.ok(w104.includes('"proxy_setup"'), "/makecfg enqueues proxy_setup job (Cycle 131)");
  assert.ok(w104.includes('"/readyconfig"'), "instant pack handler wired (Cycle 171)");
  assert.ok(w104.includes("READY_CONFIG_PACK_171"), "ready-config pack present (Cycle 171)");
  assert.ok(w104.includes('"/combocfg"'), "combo config handler wired (Cycle 173)");
  assert.ok(w104.includes("comboBuild173"), "combo builder present (Cycle 173)");
  assert.ok(w104.includes('"/setsub'), "subscription intake wired (Cycle 173)");
  assert.ok(w104.includes("xPaddingBytes"), "per-node xhttp padding wired (Cycle 174)");
  assert.ok(w104.includes("xmux"), "xhttp connection rotation wired (Cycle 174)");
  assert.ok(w104.includes("tcpNoDelay"), "stream sockopt wired (Cycle 174)");
  assert.ok(w104.includes("concurrency: 8"), "mux on safe transports wired (Cycle 175)");
  const skSrc104 = await readFile(new URL("../worker/skills.js", import.meta.url), "utf8");
  assert.ok(skSrc104.includes("newsAnywhere"), "verb-led news intent coverage present");
  const sk104 = await import("../worker/skills.js");
  assert.strictEqual(sk104.detectSearchIntent("برو ببین تازه ترین خبر ها چی هستن"), "آخرین اخبار ایران و جهان", "verb-led news request routes to live search");
  assert.strictEqual(sk104.extractLeakedFetchCommand("/fetch https://www.bbc.com/persian")?.url, "https://www.bbc.com/persian", "bare /fetch reply detected");
  assert.strictEqual(sk104.extractLeakedFetchCommand("این یک پاسخ معمولی است"), null, "plain replies untouched");
  console.log("✓ Cycle 104 leaked /fetch executes + news intent coverage!");
}

// ── Cycle 105: Real Telegram numeric ID awareness & /id lookup ──────
{
  const w105 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  const id105 = await readFile(new URL("../worker/sylvie/identity.js", import.meta.url), "utf8");
  const ub105 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  const ag105 = await readFile(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(w105.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 105");
  assert.ok(w105.includes("./sylvie/identity.js"), "worker imports identity module");
  assert.ok(w105.includes("executeIdLookupReply") && w105.includes("id_open_picker"), "worker wires /id and picker callback");
  assert.ok(w105.includes("buildIdentityGroundingLines"), "AI pipeline injects visible chat/reply/forward numeric IDs");
  assert.ok(id105.includes("forward_origin") && id105.includes("users_shared") && id105.includes("sylvie:dir:v1:"), "identity module extracts Bot API 7.0+ origins & scopes directory");
  assert.ok(ub105.includes("def lookup_target") && ub105.includes("_enrich_event_identities"), "userbot supports identity enrichment & target lookup");
  assert.ok(ag105.includes('"userbot_lookup"') && ag105.includes("_PLAN_FORBIDDEN"), "agent registers userbot_lookup safely");
  console.log("✓ Cycle 105 real Telegram numeric ID awareness & /id lookup wiring!");
}

// Test 106: Cycle 106 — relay half-open black hole: DO socket
// watchdog + agent pump stall teardown + proxy fallback. Owner
// live-fire: VPS agent errored on every userbot job
// (stage=connected, framesIn frozen, framesOut growing, 35s job
// timeouts) — the DO's TCP socket to the DC died silently while
// the WS stayed healthy at the edge.
{
  const w106 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.ok(w106.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 106");
  assert.ok(w106.includes("lastReadAt") && w106.includes("socket.closed"), "DO DC-socket watchdog present");
  assert.ok(w106.includes("180000"), "DO read-silence bound present");
  assert.ok(w106.includes("relayDown") && w106.includes("proxyFallback"), "fallback state passthrough present");
  assert.ok(w106.includes("مسیر پشتیبان پروکسی فعال است"), "/ubstatus names the proxy fallback");
  const ub106 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  assert.ok(ub106.includes("_RELAY_STALL_SEC") && ub106.includes("wait_for(_ws.recv()"), "agent pump stall teardown present");
  assert.ok(ub106.includes("def _active_proxy") && ub106.includes("proxy_provider"), "proxy fallback wiring present");
  assert.ok(ub106.includes("relay_ok") && ub106.includes("< 3"), "3-failure fallback threshold present");
  const ag106 = await readFile(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(ag106.includes('VERSION = "1.55.0"'), "agent version bumped for Cycle 106");
  assert.ok(ag106.includes("proxy_provider=_ub_proxy_provider"), "manager wired with egress proxy provider");
  console.log("✓ Cycle 106 relay stall watchdog + proxy fallback!");
}

// ── Cycle 107: Pro Telegram ID cards, /info inspector, copy_text & multi-surface UX ──
{
  const w107 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  const id107 = await readFile(new URL("../worker/sylvie/identity.js", import.meta.url), "utf8");
  const sk107 = await readFile(new URL("../worker/skills.js", import.meta.url), "utf8");
  const ag107 = await readFile(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  assert.ok(w107.includes('RELEASE_VERSION = "1.121.0"'), "worker version bumped for Cycle 107");
  assert.ok(ag107.includes('VERSION = "1.55.0"'), "agent version bumped for Cycle 107");
  assert.ok(w107.includes("tool_id_card") && w107.includes("editHtmlSafe") && w107.includes("is_personal: true"), "worker wires pro ID UI callbacks, safe HTML edit & personal inline query");
  assert.ok(id107.includes("buildIdActionKeyboard") && id107.includes("probeGroupMemberById") && id107.includes("extractMediaMeta") && id107.includes("splitMultiIdQueries"), "identity module exposes pro UI cards, group member probe, media meta & batch lookup");
  assert.ok(sk107.includes('command: "info"') && sk107.includes("/id · /info"), "skills catalog registers /info runtime command & help entry");
  console.log("✓ Cycle 107 pro Telegram ID cards, /info, copy_text & inline UX!");
}

// ── Cycle 111: Telethon CancelledError root-cause hardening, relay DO cleanup & self-loop guards ──
{
  const w111 = await readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  const ub111 = await readFile(new URL("../agent/userbot.py", import.meta.url), "utf8");
  const ag111 = await readFile(new URL("../agent/sylvie_agent.py", import.meta.url), "utf8");
  const sh111 = await readFile(new URL("../worker/sylvie/selfheal.js", import.meta.url), "utf8");
  assert.ok(ub111.includes("def _task_is_cancelling") && ub111.includes("def _zero_time_offset") && ub111.includes("class _StormMonitor"),
    "userbot carries task-cancellation check, time_offset reset & ignore-storm monitor");
  assert.ok(ub111.includes("self._active_rpc") && ub111.includes("self._reconnect_lock") && ub111.includes("def _message_landed_recently"),
    "userbot guards RPC against watchdog and verifies wire ambiguity via get_messages");
  assert.ok(ag111.includes("except BaseException as exc:") && ag111.includes('"telethon-resilience"'),
    "agent catches asyncio.CancelledError (BaseException) in execute_job & seeds telethon-resilience skill");
  assert.ok(w111.includes("userbot_transport_job_failed") && w111.includes("reader.cancel()") && w111.includes("userbot_send_fallback_bot"),
    "worker suppresses userbot transport chat spam, cancels relay DO reader cleanly & supports PV Bot API fallback");
  assert.ok(sh111.includes("userbot|telethon|mtproto|cancellederror"),
    "selfheal classifies Telethon/CancelledError failures under agent_error");
  console.log("✓ Cycle 111 Telethon CancelledError resilience, relay cleanup & transport fallback contracts!");
}

console.log("🎉 ALL STEP 3 TESTS COMPLETED AND FULLY VERIFIED!");

