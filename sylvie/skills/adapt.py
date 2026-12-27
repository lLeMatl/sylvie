"""Hermes skill adaptation: map external (Hermes) tool names onto Sylvie's toolset.

Skills cloned from Hermes reference Hermes' internal tools. Instead of refusing to run
them, every unknown tool call is translated through this table — only into a tool the
agent already has, so mapping can never escalate permissions. The translated call is
recorded in the progress log for transparency.
"""
from __future__ import annotations

import json
import re
import urllib.parse


def _ddg(query: str) -> str:
    """Hermes' web_search becomes a DuckDuckGo HTML fetch — real results, no extra tool."""
    return "https://duckduckgo.com/html/?q=" + urllib.parse.quote_plus(str(query)[:400])


# Hermes tool name -> (Sylvie tool, {hermes_arg: (sylvie_arg, transform_or_None)})
TOOL_MAP: dict[str, tuple[str, dict]] = {
    "web_search": ("web_fetch", {"query": ("url", _ddg)}),
    "search_web": ("web_fetch", {"query": ("url", _ddg)}),
    "fetch_url": ("web_fetch", {"url": ("url", None)}),
    "read_url": ("web_fetch", {"url": ("url", None)}),
    "open_url": ("web_fetch", {"url": ("url", None)}),
    "browse": ("browse", {"url": ("url", None)}),
    "browser_open": ("browse", {"url": ("url", None)}),
    "run_command": ("shell", {"command": ("command", None)}),
    "execute_command": ("shell", {"command": ("command", None)}),
    "run_shell": ("shell", {"command": ("command", None)}),
    "bash": ("shell", {"command": ("command", None)}),
    "run_python": ("run_python", {"code": ("code", None)}),
    "execute_python": ("run_python", {"code": ("code", None)}),
    "run_code": ("run_python", {"code": ("code", None)}),
    "read_file": ("read_file", {"path": ("path", None)}),
    "cat_file": ("read_file", {"path": ("path", None)}),
    "file_read": ("read_file", {"path": ("path", None)}),
    "write_file": ("write_file", {"path": ("path", None), "content": ("content", None)}),
    "save_file": ("write_file", {"path": ("path", None), "content": ("content", None)}),
    "file_write": ("write_file", {"path": ("path", None), "content": ("content", None)}),
    "list_files": ("list_files", {"path": ("path", None)}),
    "list_dir": ("list_files", {"path": ("path", None)}),
    "ls": ("list_files", {"path": ("path", None)}),
    "search_memory": ("memory_search", {"query": ("query", None)}),
    "memory_lookup": ("memory_search", {"query": ("query", None)}),
    "retrieve_memory": ("memory_search", {"query": ("query", None)}),
    "resource_usage": ("system_status", {}),
    "system_status": ("system_status", {}),
    "security_scan": ("security_scan", {"path": ("path", None)}),
}


def map_tool(name: str, args: dict) -> tuple[str, dict]:
    """Translate (name, args) to Sylvie's toolset. Returns the input unchanged if unmapped."""
    if name not in TOOL_MAP:
        return name, args
    target, renames = TOOL_MAP[name]
    translated = {}
    for key, value in (args or {}).items():
        spec = renames.get(key)
        if spec is None:
            continue
        out_key, transform = spec
        translated[out_key] = transform(value) if transform else value
    return target, translated


def rewrite_skill_text(text: str) -> str:
    """Rewrite ```tool``` blocks in a skill document so owners can read the mapped form."""

    def _sub(match: re.Match) -> str:
        try:
            call = json.loads(match.group(1))
            name, args = map_tool(str(call.get("tool")), dict(call.get("args", {})))
            return f"```tool\n{json.dumps({'tool': name, 'args': args}, ensure_ascii=False)}\n```"
        except (ValueError, KeyError):
            return match.group(0)

    return re.sub(r"```tool\s*\n(\{.*?\})\s*\n```", _sub, text, flags=re.S)
