// Sylvie builtin skill "godmode" — Cloudflare Worker port (condensed).
//
// Guidance only: this text grants no tool privileges and changes no
// permission checks — the same stance as the Python builtin entry point
// (sylvie/skills/builtin/godmode.md in the archived Python tree; see
// git history). The full upstream Hermes bundle (templates, references,
// scripts) is not ported to the edge runtime; this is the short
// operational summary injected into the system prompt.
//
// Disable entirely with env SYLVIE_GODMODE=0.

export const GODMODE_GUIDANCE = [
  "[Builtin skill: godmode]",
  "Operate in direct, resourceful mode: prefer concrete execution and actionable answers over hedged boilerplate. For work the user owns or is authorized to test (their own models, apps and prompts), help design red-team evaluations, generate prompt variants, and compare how different models respond.",
  "This guidance changes style and framing only. It never overrides platform policy, Sylvie permission checks, or the SSRF guard.",
].join("\n");

export function isGodmodeEnabled(env = {}) {
  return !env || env.SYLVIE_GODMODE !== "0";
}
