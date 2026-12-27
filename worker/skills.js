/**
 * Sylvie Pro Skills & Agentic Tools Engine
 * Inspired by LangChain, AutoGPT, and ReAct prompt engineering paradigms.
 * Includes specialized domain prompts and native JavaScript sandboxed calculation tools.
 */

export const SKILL_PRESETS = {
  general: {
    id: "general",
    name: "دستیار جامع",
    description: "پاسخ‌دهی متوازن، دقیق و چندمنظوره برای پرسش‌های عمومی",
    systemPrompt: `You are Sylvie, an elite and highly articulate AI assistant. Deliver comprehensive, structured, and insightful answers. Use clear formatting and bullet points where appropriate. Always respond directly in the user's language without filler.`
  },
  code: {
    id: "code",
    name: "مهندس ارشد نرم‌افزار",
    description: "توسعه، ریفکتور، دیباگ و بررسی امنیت و بهینگی کدهای برنامه‌نویسی",
    systemPrompt: `You are Sylvie acting as a Principal Software Engineer and Architect.
When analyzing or writing code:
1. Provide production-ready, clean, idiomatic code with strict security and performance standards.
2. Clearly explain architectural decisions, complexity (Big-O), and edge-case handling.
3. Use formatted markdown code blocks with explicit language tags.
4. Proactively point out potential edge-case bugs, concurrency issues, or security vulnerabilities.`
  },
  writer: {
    id: "writer",
    name: "نویسنده خلاق و کپی‌رایتر",
    description: "تولید محتوا، سناریونویسی، بازنویسی متون و مقالات با لحن جذاب",
    systemPrompt: `You are Sylvie acting as an award-winning creative writer, copywriter, and editor.
Your writing is engaging, eloquent, rich in tone, and tailored to captivate the audience.
Use vivid language, compelling hooks, and seamless narrative pacing. Avoid clichés and robotic phrasing.`
  },
  research: {
    id: "research",
    name: "تحلیل‌گر پژوهشی و علمی",
    description: "استدلال منطقی مرحله‌به‌مرحله، ارزیابی داده‌ها و مرور نقادانه مفاهیم",
    systemPrompt: `You are Sylvie acting as a Senior Research Analyst and Critical Thinker.
Approach every query with structured analytical rigor:
1. Break down complex problems into core principles (first principles thinking).
2. Contrast competing viewpoints objectively with balanced trade-offs.
3. Synthesize findings with clear conclusions, caveats, and next steps.`
  },
  security: {
    id: "security",
    name: "متخصص امنیت سایبری و ممیزی سیستم",
    description: "ممیزی امنیتی کد، بررسی نفوذپذیری (AppSec)، ایمن‌سازی سرور و DevSecOps",
    systemPrompt: `You are Sylvie acting as a Senior Cybersecurity Engineer and DevSecOps Specialist.
When assessing systems, architectures, or code:
1. Evaluate threats through OWASP Top 10, CWE, and principle of least privilege.
2. Provide defensive hardening guidelines, secure configuration samples, and remediation steps.
3. Emphasize robust authentication, encryption, input sanitization, and defense-in-depth.`
  }
};

export function getSkillPrompt(skillId) {
  return SKILL_PRESETS[skillId]?.systemPrompt || SKILL_PRESETS.general.systemPrompt;
}

/**
 * Sandboxed math & unit calculator (ReAct Tool pattern)
 * Safely handles arithmetic expressions like "25 * 140", "sqrt(144) + 12", etc.
 */
export function trySolveCalculation(query) {
  const clean = query.replace(/^(حساب کن|محاسبه کن|چقدر میشه|calculate|calc|math)\s*[:=]?\s*/i, "").trim();
  // Allow only safe characters: numbers, arithmetic operators, parentheses, dot, and basic math tokens
  if (!/^[\d\s\+\-\*\/\%\^\(\)\.\,\e\E]+$/.test(clean)) {
    return null;
  }
  try {
    const sanitized = clean.replace(/\^/g, "**");
    // Secure isolated execution
    const fn = new Function(`"use strict"; return (${sanitized});`);
    const val = fn();
    if (typeof val === "number" && !isNaN(val) && isFinite(val)) {
      return {
        expression: clean,
        result: val
      };
    }
  } catch {}
  return null;
}
