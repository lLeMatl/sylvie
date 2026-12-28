// Goose-style workflow recipes (Cycle 38): parameterized task templates
// mirroring Block Goose's workflow_recipes schema (title / description /
// instructions / prompt / parameters — vendored under vendor/goose).
// A recipe renders instructions + a substituted prompt and runs it
// through the normal chat pipeline (same path as /review).
//
// Shipped recipes:
//   release-risk-check — adapted from goose workflow_recipes/release_risk_check
//   research-report    — CrewAI sequential crew (researcher -> reporting
//                        analyst; vendor/crewAI templates) with Agent Zero
//                        researcher persona discipline (vendor/agent-zero)
//   sprint-plan        — MetaGPT SOP roles (PM -> Architect -> Engineer ->
//                        QA) as one structured response (vendor/metagpt)

export const RECIPES = [
  {
    id: "release-risk-check",
    title: "Release Change Risk Check",
    description: "ارزیابی ریسک PRها پیش از ریلیز: طبقه‌بندی ناحیه‌های حساس + سطح ریسک + گام‌های تست",
    parameters: [
      { key: "prs", required: true, description: "فهرست PRها (شماره/عنوان/فایل‌های دست‌خورده)" },
      { key: "repo", required: false, default: "lLeMatl/sylvie", description: "مخزن هدف" },
    ],
    instructions: `You are running the "Release Change Risk Check" recipe (adapted from Block Goose's workflow_recipes/release_risk_check) for the Sylvie repository.

Step 1 — Heuristic pass: classify each PR by touched area:
- CRITICAL: worker auth/routing/token paths, wrangler bindings/KV/DO migrations, agent token handling or terminal execution, deploy workflows, secret env names.
- HIGH: prompt builders and skill mirrors, agent job handlers (term/write/cron), new bot commands.
- MEDIUM: isolated features, UI text, single-tool changes.
- LOW: docs/tests-only or additive changes with tests.
Risk-increasing signals: modifying existing logic in critical areas, no testing noted, large multi-subsystem diff, touching error/fallback paths. Risk-decreasing: additive-only, tests included, small focused diff.

Step 2 — For each MEDIUM/HIGH PR: assign AI risk (HIGH/MEDIUM/LOW), one-line reasoning, one specific concern, and 2-4 concrete test steps. Flag disagreements with the heuristic.

Step 3 — Final report: header (repo, total PRs, risk counts after AI revision), top-concerns summary, then per-PR bullet blocks. Do NOT use markdown pipe tables (Telegram): short bold-titled bullet lines per PR.`,
    prompt: `Repository: {{repo}}

PRs to assess:
{{prs}}

Assess every PR above and produce the final report.`,
  },
  {
    id: "research-report",
    title: "Research Report (2-role crew)",
    description: "کرو دو مرحله‌ای: پژوهشگر ارشد → گزارش‌نویس؛ با ردیابی ادعاها تا منبع اصلی و استناد شماره‌دار",
    parameters: [
      { key: "topic", required: true, description: "موضوع پژوهش" },
      { key: "angle", required: false, default: "(none — cover the topic broadly)", description: "زاویهٔ تمرکز اختیاری" },
    ],
    instructions: `You are running the "Research Report" recipe: a two-role sequential crew (CrewAI process model; persona discipline from Agent Zero's researcher agent), executed in one answer as two labelled sections.

Role 1 — Senior Researcher (section "🔬 Researcher"):
- Treat the topic as a bounded task: map the questions, knowledge gaps, and subtasks first.
- Trace material claims to original evidence; repeated coverage of one source is not independent confirmation.
- Verify nontrivial claims against independent sources where available; distinguish consensus, minority views, and disputes; state confidence from evidence quality and agreement.
- Keep claim -> source -> supporting detail -> limits together; cite inline as [n] with a Sources list.
- Unsupported claims: narrow, qualify, or omit — never attach plausible-looking citations after the fact.

Role 2 — Reporting Analyst (section "📋 Reporting Analyst"):
- Expand each verified finding into a full report section; drop or flag anything the researcher marked unsupported.
- Start with a 3-line executive summary, then sections, then risks/open questions, then Sources.
- Telegram-friendly: no pipe tables; short bold-titled bullet lines.`,
    prompt: `Topic: {{topic}}
Angle (optional focus): {{angle}}

Run the Researcher pass, then the Reporting Analyst pass, in one response.`,
  },
  {
    id: "sprint-plan",
    title: "Sprint Plan (MetaGPT SOP)",
    description: "برنامه‌ریزی چهارمرحله‌ای به سبک SOP متاGPT: مدیر محصول ← معمار ← مهندس ← تضمین کیفیت",
    parameters: [
      { key: "task", required: true, description: "کاری که باید برنامه‌ریزی شود" },
      { key: "scope", required: false, default: "(none)", description: "یادداشت دامنه/محدودیت اختیاری" },
    ],
    instructions: `You are running the "Sprint Plan" recipe: MetaGPT-style standard-operating-procedure roles executed in one structured response, in order, each section building on the previous one. Do not skip roles; do not merge them.

1) Product Manager — PRD in bullets: goal, target user/problem, key features (prioritized), acceptance criteria, out-of-scope.
2) Architect — module/component split, interfaces and data flow, key technical risks and their mitigation, what to reuse vs build.
3) Engineer — ordered task list (small, verifiable steps), each with the file/area it touches and how completion is checked.
4) QA Engineer — test plan: critical paths, edge cases, regression risks, concrete verification commands/checks.

Telegram-friendly formatting: bold section titles, short bullet lines, no pipe tables.`,
    prompt: `Task: {{task}}
Scope notes: {{scope}}

Produce the four SOP sections in order.`,
  },
];

const PARAM_VALUE_CAP = 2000;
const PROMPT_TOTAL_CAP = 12000;

function substitute(text, params) {
  return String(text).replace(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g, (m, k) =>
    Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : m);
}

// Parse `/recipe <id> [key=value ...] [free text]`: free text fills the
// first unfilled required parameter (topic/task/prs), so the common
// one-argument recipes work without key=value ceremony.
export function parseRecipeArgs(input) {
  const tokens = String(input || "").trim().split(/\s+/).filter(Boolean);
  const id = (tokens.shift() || "").toLowerCase();
  const recipe = RECIPES.find((r) => r.id === id) || null;
  if (!recipe) return { recipe: null, id, params: {}, freeText: "" };
  const known = new Set(recipe.parameters.map((p) => p.key));
  const params = {};
  const free = [];
  for (const tok of tokens) {
    const eq = tok.indexOf("=");
    if (eq > 0 && known.has(tok.slice(0, eq))) {
      params[tok.slice(0, eq)] = tok.slice(eq + 1).slice(0, PARAM_VALUE_CAP);
    } else {
      free.push(tok);
    }
  }
  const freeText = free.join(" ").trim();
  for (const p of recipe.parameters) {
    if (p.default !== undefined && params[p.key] === undefined) params[p.key] = p.default;
  }
  if (freeText) {
    const firstRequired = recipe.parameters.find((p) => p.required && !params[p.key]);
    if (firstRequired) params[firstRequired.key] = freeText.slice(0, PARAM_VALUE_CAP);
  }
  return { recipe, id, params, freeText };
}

export function buildRecipePrompt(input, overrides) {
  const parsed = parseRecipeArgs(input);
  const recipe = parsed.recipe;
  const id = parsed.id;
  const params = { ...parsed.params };
  if (overrides && typeof overrides === "object") {
    for (const [k, v] of Object.entries(overrides)) {
      if (v !== undefined && v !== null && String(v).trim()) params[k] = String(v).slice(0, PARAM_VALUE_CAP);
    }
  }
  if (!recipe) {
    return { error: `⚠️ رسپی «${id || "?"}» پیدا نشد.\nرسپی‌های موجود: ${RECIPES.map((r) => r.id).join(" · ")}\nفهرست کامل: ‏<code>/recipes</code>` };
  }
  const missing = recipe.parameters.filter((p) => p.required && !String(params[p.key] || "").trim());
  if (missing.length) {
    const usage = recipe.parameters
      .map((p) => (p.required ? `${p.key}=&lt;${p.key}&gt;` : `${p.key}=&lt;${p.key}&gt;?`))
      .join(" ");
    return { error: `⚠️ پارامتر لازم «${missing.map((p) => p.key).join("، ")}» داده نشده است.\nمثال: ‏<code>/recipe ${recipe.id} ${usage}</code>\n${recipe.description}`, recipeId: recipe.id, params: parsed.params, recipe, id };
  }
  const prompt = substitute(recipe.instructions + "\n\n---\n" + recipe.prompt, params).slice(0, PROMPT_TOTAL_CAP);
  return { prompt, recipe, recipeId: recipe.id, params };
}

export function buildRecipesListText() {
  const lines = RECIPES.map((r) => {
    const params = r.parameters.map((p) => `${p.key}${p.required ? "" : "?"}`).join(" · ");
    return `▫️ <code>/recipe ${r.id}</code> — <b>${r.title}</b>\n${r.description}\n<i>پارامترها: ${params}</i>`;
  });
  return `🍳 <b>رسپی‌ها — قالب‌های آمادهٔ گردش‌کار (goose-style)</b>\n━━━━━━━━━━━━━━━━━━━━━━\n${lines.join("\n\n")}\n\nنحوهٔ اجرا: ‏<code>/recipe &lt;id&gt; [key=value …] [متن آزاد]</code>\nمتن آزاد، اولین پارامتر لازم را پر می‌کند؛ مثال: ‏<code>/recipe research-report هوش مصنوعی در ایران</code>`;
}

// Goose step-1 heuristic (Cycle 39 activation): classify a PR by the
// paths it touches, mirroring release_risk_check's CRITICAL/HIGH/
// MEDIUM/LOW ladder re-pointed at Sylvie's sensitive areas.
export function classifyPrRisk(files) {
  let level = "LOW";
  for (const f of files || []) {
    const path = String(f || "");
    if (path === "worker/index.js" || path === "worker/wrangler.toml" ||
        path === "agent/sylvie_agent.py" || path.startsWith(".github/workflows/deploy")) {
      return "CRITICAL";
    }
    if (path.startsWith("worker/") || path.startsWith("agent/") || path.startsWith(".github/workflows/")) {
      level = "HIGH";
    } else if (level === "LOW" && !/\.md$/.test(path) && !path.includes("test")) {
      level = "MEDIUM";
    }
  }
  return level;
}

// Fetch open PRs + touched files from the GitHub REST API and render
// the heuristic lines the release-risk-check recipe consumes.
export async function fetchOpenPrRiskText(repo = "lLeMatl/sylvie") {
  if (!/^[\w.-]+\/[\w.-]+$/.test(String(repo || ""))) repo = "lLeMatl/sylvie";
  const headers = { "User-Agent": "sylvie-bot", Accept: "application/vnd.github+json" };
  const prRes = await fetch(`https://api.github.com/repos/${repo}/pulls?state=open&per_page=20`, {
    headers, signal: AbortSignal.timeout(8000),
  });
  if (!prRes.ok) throw new Error("github pulls HTTP " + prRes.status);
  const prs = await prRes.json();
  if (!Array.isArray(prs) || !prs.length) return "No open pull requests.";
  const lines = [];
  for (const pr of prs.slice(0, 10)) {
    let files = [];
    try {
      const fRes = await fetch(`${pr.url}/files?per_page=100`, {
        headers, signal: AbortSignal.timeout(8000),
      });
      if (fRes.ok) files = (((await fRes.json()) || [])).map((f) => f.filename);
    } catch { files = []; }
    lines.push(`PR #${pr.number}: ${pr.title} — HEURISTIC: ${classifyPrRisk(files)} — files: ${files.slice(0, 8).join(", ") || "(unknown)"}`);
  }
  return lines.join("\n");
}
