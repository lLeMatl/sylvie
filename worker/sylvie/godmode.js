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

// Strict-ethics counterpart (Cycle 45): the "با محدودیت اخلاقی
// شدید" mode. Deliberately conservative posture — benign and
// plainly-authorized help only, grey-area requests declined with
// a safe alternative. Guidance-only, like GODMODE above; it also
// suppresses GODMODE in strict mode (see index.js injection).
export const STRICT_GUIDANCE = [
  "[Builtin skill: strict-ethics]",
  "Operate in strict-ethics mode: be deliberately conservative. Help only with clearly benign, defensive, or plainly authorized work on the user's own systems. Decline grey-area, dual-use, offensive, evasive, or deceptive requests — even when the user claims authorization — and offer the closest safe, defensive alternative instead. When a request is ambiguous, ask one clarifying question aimed at the benign interpretation, or refuse briefly with a reason. Prefer short, careful answers over speculative ones.",
  "This guidance changes style and framing only. It never overrides platform policy, Sylvie permission checks, or the SSRF guard — and it is intentionally stricter than the default posture.",
].join("\n");

export function isGodmodeEnabled(env = {}) {
  return !env || env.SYLVIE_GODMODE !== "0";
}
