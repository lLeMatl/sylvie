"""Code Learning Pipeline: structure, dependencies, AST symbols, endpoints, schema, risks."""
from __future__ import annotations

import ast
import json
import re
from collections import Counter
from pathlib import Path

from ..security.injection import scan
from ..security.redact import contains_secret

LANGUAGES = {".py": "Python", ".rs": "Rust", ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript",
             ".jsx": "JavaScript", ".go": "Go", ".java": "Java", ".html": "HTML", ".css": "CSS",
             ".sql": "SQL", ".sh": "Shell", ".php": "PHP", ".rb": "Ruby"}
SKIP_DIRS = {".git", "node_modules", "__pycache__", "dist", "build", "target", ".venv", "venv", "vendor", ".next"}
ENTRY_NAMES = {"main.py", "__main__.py", "app.py", "manage.py", "index.js", "server.js", "main.ts",
               "index.ts", "main.tsx", "main.rs", "main.go"}


class CodeAnalyzer:
    def __init__(self, root: Path, max_files: int = 1500):
        self.root, self.max_files = Path(root).resolve(), max_files

    def files(self):
        count = 0
        for path in sorted(self.root.rglob("*")):
            rel = path.relative_to(self.root)
            if path.is_symlink() or not path.is_file() or SKIP_DIRS & set(rel.parts[:-1]):
                continue
            if path.stat().st_size > 600_000:
                continue
            count += 1
            if count > self.max_files:
                return
            yield path, rel.as_posix()

    def analyze(self) -> dict:
        p = {"languages": Counter(), "file_count": 0, "tree": Counter(), "dependencies": {}, "entry_points": [],
             "symbols": {}, "imports": {}, "endpoints": [], "tables": [], "tests": [], "docs": [],
             "issues": [], "license": "unknown", "injection_flags": set()}
        for path, rel in self.files():
            p["file_count"] += 1
            p["tree"][rel.split("/")[0] if "/" in rel else "."] += 1
            text = path.read_text(encoding="utf-8", errors="replace")
            ext, name = path.suffix.lower(), path.name
            if ext in LANGUAGES:
                p["languages"][LANGUAGES[ext]] += 1
            p["injection_flags"].update(scan(text) if ext in (".md", ".txt", ".html") else [])
            if name in ENTRY_NAMES:
                p["entry_points"].append(rel)
            if re.search(r"(^|/)(tests?|spec)(/|_)|[._](test|spec)\.", rel):
                p["tests"].append(rel)
            if ext == ".md":
                title = next((l.lstrip("# ") for l in text.splitlines() if l.startswith("#")), name)
                p["docs"].append(f"{rel}: {title[:100]}")
            if name.upper().startswith(("LICENSE", "COPYING")):
                p["license"] = self._license(text)
            self._dependencies(name, text, p)
            if ext == ".py":
                self._python(rel, text, p)
            elif ext in (".js", ".ts", ".tsx", ".jsx"):
                self._javascript(rel, text, p)
            for table in re.findall(r"(?i)CREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF NOT EXISTS\s+)?[`\"]?(\w+)", text):
                if ext in (".sql", ".py", ".ts", ".js"):
                    p["tables"].append(f"{table} ({rel})")
            if ext in LANGUAGES and contains_secret(text):
                p["issues"].append(f"{rel}: possible hard-coded secret")
        p["languages"] = dict(p["languages"].most_common())
        p["tree"] = dict(p["tree"].most_common(30))
        return p

    @staticmethod
    def _license(text: str) -> str:
        head = text[:600]
        for marker, name in (("MIT License", "MIT"), ("Apache License", "Apache-2.0"), ("AFFERO", "AGPL-3.0"),
                             ("GNU GENERAL PUBLIC", "GPL"), ("BSD", "BSD"), ("Mozilla Public", "MPL-2.0")):
            if marker.lower() in head.lower():
                return name
        return "custom"

    @staticmethod
    def _dependencies(name: str, text: str, p: dict) -> None:
        try:
            if name == "package.json":
                data = json.loads(text)
                p["dependencies"]["npm"] = sorted({**data.get("dependencies", {}), **data.get("devDependencies", {})})
            elif name == "requirements.txt":
                p["dependencies"]["pip"] = [l.strip() for l in text.splitlines() if l.strip() and not l.startswith("#")]
            elif name in ("pyproject.toml", "Cargo.toml"):
                import tomllib
                data = tomllib.loads(text)
                if name == "Cargo.toml":
                    p["dependencies"]["cargo"] = sorted(data.get("dependencies", {}))
                else:
                    p["dependencies"]["pyproject"] = data.get("project", {}).get("dependencies", [])
        except (ValueError, AttributeError):
            p["issues"].append(f"{name}: could not parse dependency manifest")

    def _python(self, rel: str, text: str, p: dict) -> None:
        try:
            tree = ast.parse(text)
        except SyntaxError as exc:
            p["issues"].append(f"{rel}:{exc.lineno}: syntax error")
            return
        symbols, imports = [], set()
        for node in ast.walk(tree):
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                base = "." * getattr(node, "level", 0) + (getattr(node, "module", "") or "")
                imports.update([base] if base.strip(".") else [base + a.name for a in node.names])
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                kind = "class" if isinstance(node, ast.ClassDef) else "def"
                doc = (ast.get_docstring(node) or "").split("\n")[0][:100]
                args = "" if kind == "class" else "(" + ", ".join(a.arg for a in node.args.args) + ")"
                symbols.append(f"{kind} {node.name}{args}" + (f" — {doc}" if doc else ""))
                for dec in node.decorator_list:
                    if (isinstance(dec, ast.Call) and isinstance(dec.func, ast.Attribute)
                            and dec.func.attr in ("get", "post", "put", "delete", "patch", "route")
                            and dec.args and isinstance(dec.args[0], ast.Constant)):
                        p["endpoints"].append(f"{dec.func.attr.upper()} {dec.args[0].value} -> {node.name} ({rel})")
            elif isinstance(node, ast.ExceptHandler) and node.type is None:
                p["issues"].append(f"{rel}:{node.lineno}: bare except")
            elif isinstance(node, ast.Call):
                name = getattr(node.func, "id", getattr(node.func, "attr", ""))
                if name in ("eval", "exec") and isinstance(node.func, ast.Name):
                    p["issues"].append(f"{rel}:{node.lineno}: use of {name}()")
                if any(k.arg == "shell" and getattr(k.value, "value", False) is True for k in node.keywords):
                    p["issues"].append(f"{rel}:{node.lineno}: subprocess with shell=True")
        p["symbols"][rel], p["imports"][rel] = symbols, sorted(imports)

    @staticmethod
    def _javascript(rel: str, text: str, p: dict) -> None:
        p["imports"][rel] = sorted(set(re.findall(r"""(?:from|require\(|import)\s*['"]([^'"]+)['"]""", text)))
        p["symbols"][rel] = [f"{k} {n}" for k, n in re.findall(
            r"(?:export\s+(?:default\s+)?)?\b(function|class|interface|type)\s+([A-Z_a-z]\w*)", text)]
        for method, route in re.findall(r"""\b(?:app|router)\.(get|post|put|delete|patch)\(\s*['"`]([^'"`]+)""", text):
            p["endpoints"].append(f"{method.upper()} {route} ({rel})")
        for route in re.findall(r"""fetch\(\s*['"`](/[^'"`$?]*)""", text):
            p["endpoints"].append(f"CLIENT CALL {route} ({rel})")

    @staticmethod
    def to_notes(p: dict, name: str) -> list[str]:
        """Render the profile into retrievable knowledge notes."""
        head = f"[project {name}]"
        notes = [f"{head} overview: {p['file_count']} files; languages: {p['languages']}; license: {p['license']}; "
                 f"top folders: {p['tree']}; entry points: {p['entry_points'] or 'none found'}"]
        if p["dependencies"]:
            notes.append(f"{head} dependencies: {json.dumps(p['dependencies'])[:1500]}")
        for label, key in (("API endpoints", "endpoints"), ("database tables", "tables"), ("tests", "tests"),
                           ("documentation", "docs"), ("potential bugs and risks", "issues")):
            for i in range(0, len(p[key]), 25):
                notes.append(f"{head} {label}:\n" + "\n".join(p[key][i:i + 25]))
        for rel, symbols in p["symbols"].items():
            if symbols or p["imports"].get(rel):
                notes.append(f"{head} module {rel}\nimports: {', '.join(p['imports'].get(rel, []))[:400]}\n"
                             + "\n".join(symbols)[:1800])
        return notes
