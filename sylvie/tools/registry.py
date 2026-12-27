"""Controlled Tool Registry: every call is permission-checked, audited and measured."""
from __future__ import annotations

import json
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from ..permissions.engine import Level


@dataclass
class Tool:
    name: str
    description: str
    args: str
    level: Level
    func: Callable
    untrusted_output: bool = True


@dataclass
class Context:
    user: str
    role: str
    project: str
    cancel: object = None


class ToolRegistry:
    def __init__(self, permissions, audit, metrics):
        self.permissions, self.audit, self.metrics = permissions, audit, metrics
        self.tools: dict[str, Tool] = {}

    def register(self, tool: Tool) -> None:
        self.tools[tool.name] = tool

    def describe(self, names: list[str]) -> str:
        return "\n".join(f"- {t.name}({t.args}): {t.description}" for n in names if (t := self.tools.get(n)))

    def execute(self, name: str, args: dict, ctx: Context) -> str:
        tool = self.tools.get(name)
        if not tool:
            raise KeyError(f"unknown tool: {name}")
        self.permissions.require(ctx.user, ctx.role, tool.level, f"tool:{name}",
                                 json.dumps(args, ensure_ascii=False, sort_keys=True)[:500])
        started = time.monotonic()
        try:
            result = tool.func(ctx, **args)
        finally:
            self.metrics.record("tool.latency", time.monotonic() - started, name)
        return result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, default=str)


def workspace_path(root: Path, project: str, rel: str) -> Path:
    base = (root / "".join(c for c in project if c.isalnum() or c in "-_") ).resolve()
    base.mkdir(parents=True, exist_ok=True)
    target = (base / rel).resolve()
    if not target.is_relative_to(base):
        raise PermissionError("path escapes the project workspace")
    return target


def register_builtin(registry: ToolRegistry, *, memory, web, browser, sandbox, broker, workspace: Path, health,
                     router=None, data_dir: Path | None = None, knowledge=None) -> None:
    def read_file(ctx, path: str):
        return workspace_path(workspace, ctx.project, path).read_text(encoding="utf-8", errors="replace")[:20000]

    def write_file(ctx, path: str, content: str):
        target = workspace_path(workspace, ctx.project, path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return f"written {len(content)} characters to {path}"

    def list_files(ctx, path: str = "."):
        base = workspace_path(workspace, ctx.project, path)
        return [p.name + ("/" if p.is_dir() else "") for p in sorted(base.iterdir())][:200]

    def run_python(ctx, code: str):
        r = sandbox.run_python(code, cancel=ctx.cancel)
        return {"exit": r.code, "stdout": r.stdout[:4000], "stderr": r.stderr[:2000],
                "timed_out": r.timed_out, "isolation": r.isolation}

    def scan_workspace(ctx, path: str = "."):
        from ..learning.code import CodeAnalyzer
        return CodeAnalyzer(workspace_path(workspace, ctx.project, path)).analyze()["issues"] or ["no findings"]

    def media_convert(ctx, source: str, output: str, preset: str):
        from ..media import ffmpeg
        return str(ffmpeg.process(workspace_path(workspace, ctx.project, source),
                                  workspace_path(workspace, ctx.project, output), preset))

    def make_subtitles(ctx, source: str, output: str, translate_to: str = ""):
        if router is None:
            raise RuntimeError("no model router configured")
        from ..media import subtitles
        return subtitles.make(router, workspace_path(workspace, ctx.project, source),
                              workspace_path(workspace, ctx.project, output), translate_to=translate_to)

    def describe_media(ctx, path: str, question: str = ""):
        if router is None:
            raise RuntimeError("no model router configured")
        from ..media import vision
        target = workspace_path(workspace, ctx.project, path)
        if target.suffix.lower() in (".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"):
            return vision.describe_video(router, target, question)
        return vision.describe_image_file(router, target, question)

    def generate_image(ctx, prompt: str, output: str = "generated.png"):
        if router is None or data_dir is None:
            raise RuntimeError("no model router configured")
        from ..media import generative
        path = generative.generate(router, prompt, data_dir / "workspace" / "generated")
        target = workspace_path(workspace, ctx.project, output)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(path.read_bytes())
        path.unlink(missing_ok=True)
        return str(target)

    def speak_text(ctx, text: str, output: str = "speech.mp3", voice: str = ""):
        if router is None or data_dir is None:
            raise RuntimeError("no model router configured")
        from ..media import generative
        path = generative.speak(router, text, voice or "alloy", data_dir / "files")
        target = workspace_path(workspace, ctx.project, output)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(path.read_bytes())
        path.unlink(missing_ok=True)
        return str(target)

    def kg_lookup(ctx, entity: str = ""):
        if knowledge is None:
            raise RuntimeError("knowledge graph unavailable")
        if entity:
            return knowledge.neighbors(entity, ctx.project, depth=1)
        return knowledge.stats(ctx.project)

    for tool in (
        Tool("memory_search", "search learned knowledge", "query", Level.READ,
             lambda ctx, query: [{"source": m["source"], "text": m["content"][:700], "confidence": m["confidence"]}
                                 for m in memory.search(query, ctx.project)]),
        Tool("web_fetch", "read a public web page", "url", Level.ANALYZE, lambda ctx, url: web.fetch_text(url)[:12000]),
        Tool("browse", "open a page in the browser agent", "url", Level.ANALYZE, lambda ctx, url: browser.visit(url)),
        Tool("read_file", "read a workspace file", "path", Level.READ, read_file),
        Tool("list_files", "list workspace files", "path", Level.READ, list_files),
        Tool("write_file", "write a workspace file", "path, content", Level.MODIFY, write_file),
        Tool("run_python", "run Python in the sandbox (no network)", "code", Level.EXECUTE, run_python),
        Tool("security_scan", "static scan of workspace code", "path", Level.ANALYZE, scan_workspace),
        Tool("system_status", "CPU, RAM, disk status", "", Level.READ, lambda ctx: health.snapshot()),
        Tool("shell", "run a server command (read-only allowlist, else approval)", "command", Level.READ,
             lambda ctx, command: broker.run(command, ctx.user, ctx.role)),
        Tool("media_convert", "ffmpeg convert (presets: compress/audio/denoise/frame/resize)",
             "source, output, preset", Level.EXECUTE, media_convert),
        Tool("make_subtitles", "generate SRT subtitles from audio/video (needs ffmpeg)",
             "source, output, translate_to(optional)", Level.EXECUTE, make_subtitles),
        Tool("describe_media", "describe an image (inline) or video (sampled frames)", "path, question(optional)",
             Level.EXECUTE, describe_media),
        Tool("generate_image", "generate an image from a prompt (needs SYLVIE_IMAGE_MODEL)",
             "prompt, output(optional)", Level.EXECUTE, generate_image),
        Tool("speak", "text-to-speech into an audio file (needs SYLVIE_TTS_MODEL)",
             "text, output(optional), voice(optional)", Level.EXECUTE, speak_text),
        Tool("kg_lookup", "knowledge graph stats or one entity's neighbourhood", "entity(optional)",
             Level.READ, kg_lookup),
    ):
        registry.register(tool)
