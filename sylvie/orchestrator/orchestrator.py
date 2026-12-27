"""Decides whether to answer directly or split the goal across specialists, then reviews and merges."""
from __future__ import annotations

import json
import re
from pathlib import Path

from ..agents.registry import AGENTS, AgentRunner
from ..security.injection import wrap_untrusted
from ..tools.registry import Context

PERSONAS = json.loads((Path(__file__).parent.parent / "config" / "personas.json").read_text(encoding="utf-8"))


def is_complex(prompt: str) -> bool:
    markers = re.findall(r"(?i)\b(and then|then|also|step by step|project|architecture|full)\b|سپس|بعد از|پروژه|کامل|معماری|مرحله", prompt)
    return len(prompt) > 500 or len(markers) >= 2


class Orchestrator:
    def __init__(self, router, memory, skills, tools, classifier, persona: str = "default"):
        self.router, self.memory, self.skills, self.classifier = router, memory, skills, classifier
        self.runner = AgentRunner(router, tools)
        self.persona = persona if persona in PERSONAS else "default"

    def set_persona(self, name: str) -> None:
        if name not in PERSONAS:
            raise KeyError(f"personas: {', '.join(PERSONAS)}")
        self.persona = name

    def system_prompt(self) -> str:
        p = PERSONAS[self.persona]
        return (f"You are {p['name']}, an AI agent system. Motto: «یا باید راهی پیدا کنم یا راهی بسازم». "
                f"Tone: {p['tone']}. Values: {'; '.join(p['values'])}. "
                "You are an AI and never claim to be human. Never claim an action or test succeeded unless a tool "
                "result shows it. Say what you do not know. Reply in the user's language.")

    def handle(self, prompt: str, *, user: str, role: str, project: str = "global", cancel=None,
               progress=lambda m: None, conversation: str | None = None) -> tuple[str, str]:
        kind = self.classifier.predict(prompt)
        complex_task = is_complex(prompt)
        context = self._context(prompt, project, complex_task)
        ctx = Context(user, role, project, cancel)
        history = self.memory.history(conversation) if conversation else []
        messages = [*history, {"role": "user", "content": context + prompt}]
        if complex_task:
            answer = self._multi_agent(prompt, messages, context, ctx, progress)
        else:
            progress(f"agent: {kind}")
            answer = self.runner.run(AGENTS.get(kind, AGENTS["general"]), messages, self.system_prompt(), ctx, progress)
        if conversation:
            self.memory.add_message(conversation, "user", prompt)
            self.memory.add_message(conversation, "assistant", answer)
        return answer, kind

    def _context(self, prompt: str, project: str, complex_task: bool) -> str:
        parts = []
        recalled = self.memory.search(prompt, project, limit=6)
        if recalled:
            text = "\n---\n".join(f"[{m['source']}, confidence {m['confidence']:.1f}] {m['content'][:900]}"
                                  for m in recalled)
            parts.append(wrap_untrusted(text, "long-term memory"))
        for skill in self.skills.match(prompt, complex_task):
            parts.append(f"Approved skill '{skill['name']}':\n{self.skills.load(skill)}")
        return "\n\n".join(parts) + ("\n\nRequest:\n" if parts else "")

    def plan(self, prompt: str) -> list[dict]:
        names = ", ".join(a for a in AGENTS if a != "qa")
        reply = self.router.chat([
            {"role": "system", "content": f"Split the goal into at most 4 steps. Agents: {names}. Reply ONLY with JSON: "
             "[{\"agent\": \"name\", \"instruction\": \"...\"}]"},
            {"role": "user", "content": prompt}], "planning").text
        try:
            steps = json.loads(re.search(r"\[.*\]", reply, re.S).group(0))
            valid = [s for s in steps if s.get("agent") in AGENTS and s.get("instruction")]
        except (AttributeError, ValueError):
            valid = []
        return valid[:4] or [{"agent": "general", "instruction": prompt}]

    def _multi_agent(self, prompt, messages, context, ctx, progress) -> str:
        progress("planning")
        results = []
        for i, step in enumerate(self.plan(prompt), 1):
            progress(f"step {i}: {step['agent']}")
            previous = wrap_untrusted("\n\n".join(results), "previous steps") if results else ""
            msg = [{"role": "user", "content": f"{context}Goal: {prompt}\n\nYour step: {step['instruction']}\n{previous}"}]
            output = self.runner.run(AGENTS[step["agent"]], msg, self.system_prompt(), ctx, progress)
            results.append(f"## {step['agent']}\n{output}")
        progress("review")
        return self.router.chat([
            {"role": "system", "content": self.system_prompt() + " Act as QA: verify the step outputs against the goal, "
             "merge them into one final answer and list anything unfinished or unverified."},
            {"role": "user", "content": f"Goal: {prompt}\n\n" + "\n\n".join(results)}], "review", 4096).text
