#!/usr/bin/env python3
"""Extract every Hermes reference out of the deployed Sylvie bundle.

The Worker that hosts Hermes is stored by Cloudflare as one bundled module
(27 MB, minified). That bundle is the authoritative record of what runs, but it
is not readable, so this script does three things and nothing else:

  1. indexes every place the bundle mentions Hermes - byte offset, line, and the
     surrounding snippet - into extracted/references.json;
  2. lifts the structures that *are* self-contained (the engine registry entry,
     the Hermes skill map, the ACP launch block) into extracted/*.json and
     extracted/snippets/;
  3. writes extracted/SUMMARY.md, the human-readable index.

Run it again after a new download; the output is deterministic apart from the
download timestamp it copies from the bundle.

    python3 cloudflare/hermes/tools/extract-hermes.py
"""

from __future__ import annotations

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
BUNDLE = ROOT / "workers" / "sylvie" / "code" / "worker.js"
OUT = ROOT / "extracted"

# Ordered: the first pattern that matches a region wins for the index, the rest
# still get counted in the histogram.
PATTERNS = [
    ("engine registry entry", re.compile(rb"hermes:\{id:\"hermes\"[^}]{0,400}\}")),
    ("engine metadata", re.compile(rb"\{id:\"hermes\",name:\"Hermes Agent\"[^\x00]{0,600}?envBin:\"[A-Z_]+\"")),
    ("ACP launch block", re.compile(rb"function acpLaunch\([\s\S]{0,160}?id2===\"hermes\"[\s\S]{0,1400}")),
    ("skill map", re.compile(rb"HERMES_SKILLS=new Map\(\[[\s\S]{0,400}?\]\)")),
    ("active skill lookup", re.compile(rb"async function activeHermesSkills\(\)\{[^}]{0,200}\}")),
    ("python env", re.compile(rb"HERMES_PYTHON[^\"',;)]{0,60}")),
    ("home env", re.compile(rb"HERMES_HOME[^\"',;)]{0,80}")),
    ("skills env", re.compile(rb"HERMES_SKILLS[^\"',;)]{0,60}")),
    ("ephemeral prompt", re.compile(rb"HERMES_EPHEMERAL_SYSTEM_PROMPT[^\"',;)]{0,120}")),
    ("config file", re.compile(rb"hermes/config\.yaml")),
    ("vendor path", re.compile(rb"agents/hermes-agent[^\"',;)]{0,80}")),
    ("model id", re.compile(rb"hermes-4-405b[^\"',;)]{0,40}")),
    ("case-insensitive mention", re.compile(rb"[Hh]ermes")),
]

SNIPPET = 320


def line_of(data: bytes, offset: int) -> int:
    return data.count(b"\n", 0, offset) + 1


def text(raw: bytes) -> str:
    return raw.decode("utf8", "replace")


def main() -> int:
    if not BUNDLE.is_file():
        print(f"missing bundle: {BUNDLE}", file=sys.stderr)
        return 2
    data = BUNDLE.read_bytes()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "snippets").mkdir(exist_ok=True)

    entries = []
    seen = set()
    for label, rx in PATTERNS:
        for match in rx.finditer(data):
            key = (label, match.start())
            if key in seen:
                continue
            seen.add(key)
            start = max(0, match.start() - SNIPPET // 2)
            end = min(len(data), match.end() + SNIPPET // 2)
            entries.append(
                {
                    "kind": label,
                    "byte_offset": match.start(),
                    "byte_end": match.end(),
                    "line": line_of(data, match.start()),
                    "file": str(BUNDLE.relative_to(ROOT)),
                    "match": text(match.group(0))[:600],
                    "context": text(data[start:end]),
                }
            )
    entries.sort(key=lambda e: (e["byte_offset"], e["kind"]))

    (OUT / "references.json").write_text(
        json.dumps(
            {
                "bundle": str(BUNDLE.relative_to(ROOT)),
                "bundle_bytes": len(data),
                "bundle_sha256": __import__("hashlib").sha256(data).hexdigest(),
                "count": len(entries),
                "references": entries,
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n"
    )

    # --- the self-contained structures -----------------------------------
    engine = None
    m = re.search(rb"hermes:\{id:\"hermes\"[^}]{0,700}\}", data)
    if m:
        engine = text(m.group(0))
        (OUT / "hermes-engine.js").write_text(engine + "\n")

    # The ACP launch block is one function; take it whole rather than trying to
    # bracket it with a regex over minified control flow.
    launch_at = data.find(b"function acpLaunch(")
    if launch_at >= 0:
        (OUT / "snippets" / "acpLaunch-hermes.js").write_text(
            "// byte offset "
            + str(launch_at)
            + " in workers/sylvie/code/worker.js\n"
            + text(data[launch_at : launch_at + 2600])
            + "\n"
        )

    skills = re.search(rb"HERMES_SKILLS=new Map\(\[([\s\S]{0,400}?)\]\)", data)
    skill_list = []
    if skills:
        for name, path in re.findall(rb"\[\"([^\"]+)\",\"([^\"]+)\"\]", skills.group(1)):
            skill_list.append({"skill": text(name), "package_path": text(path)})
        (OUT / "hermes-skills.json").write_text(
            json.dumps({"source": "HERMES_SKILLS", "skills": skill_list}, indent=2) + "\n"
        )

    model_ids = sorted(
        {text(x).rstrip("\\`\"'") for x in re.findall(rb"hermes-4-405b[^\"',;)\\s]{0,20}", data)}
    )
    (OUT / "hermes-models.json").write_text(json.dumps({"model_ids": model_ids}, indent=2) + "\n")

    # --- the human index --------------------------------------------------
    kinds: dict[str, int] = {}
    for e in entries:
        kinds[e["kind"]] = kinds.get(e["kind"], 0) + 1
    lines = [
        "# What the bundle says about Hermes",
        "",
        f"Source: `{BUNDLE.relative_to(ROOT)}` ({len(data):,} bytes, sha256 in `references.json`).",
        "",
        "## Counts",
        "",
        "| kind | occurrences |",
        "| --- | --- |",
    ]
    for kind, n in sorted(kinds.items(), key=lambda kv: -kv[1]):
        lines.append(f"| {kind} | {n} |")
    lines += [
        "",
        "## The engine, as registered",
        "",
        "```js",
        (engine or "(not found)")[:1200],
        "```",
        "",
        "## The Hermes skill map",
        "",
        "```json",
        json.dumps({"skills": skill_list}, indent=2),
        "```",
        "",
        "## Model ids mentioned",
        "",
        "```json",
        json.dumps({"model_ids": model_ids}, indent=2),
        "```",
        "",
        "## Every reference",
        "",
        "| line | byte | kind | match |",
        "| --- | --- | --- | --- |",
    ]
    for e in entries:
        snippet = e["match"].replace("|", "\\|").replace("\n", " ")[:120]
        lines.append(f"| {e['line']} | {e['byte_offset']} | {e['kind']} | `{snippet}` |")
    lines += [
        "",
        "Offsets are byte positions in the bundle, stable for this exact download;",
        "`references.json` carries the full context around each one.",
        "",
    ]
    (OUT / "SUMMARY.md").write_text("\n".join(lines))
    print(f"{len(entries)} references, {len(skill_list)} skills, engine={'yes' if engine else 'no'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
