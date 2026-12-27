import assert from "assert";
import { trySolveCalculation, SKILL_PRESETS, getSkillPrompt } from "../worker/skills.js";

console.log("--- Running Step 3 Tests ---");

// Test 1: Math Calculator
const mathRes1 = trySolveCalculation("25 * 140");
assert(mathRes1 !== null && mathRes1.result === 3500, "Math failed for multiplication");

const mathRes2 = trySolveCalculation("2026");
assert(mathRes2 === null, "Plain number should not trigger calculator");

const mathRes3 = trySolveCalculation("محاسبه کن: (100 / 4) + 15");
assert(mathRes3 !== null && mathRes3.result === 40, "Persian prefix math failed");

console.log("✓ Math unit tests passed!");

// Test 2: Skill Presets
assert(SKILL_PRESETS.code !== undefined, "Code skill missing");
assert(SKILL_PRESETS.security !== undefined, "Security skill missing");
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
assert(ttsUrl.includes("translate.google.com/translate_tts"), "TTS URL generation failed");
console.log("✓ TTS URL builder passed!");
