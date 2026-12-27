"""Universal Learning Engine: detect type → extract → scan → chunk → store → verify retrieval."""
from __future__ import annotations

import csv
import io
import json
import shutil
import stat
import subprocess
import tempfile
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from xml.etree import ElementTree

from ..security.injection import scan
from .code import CodeAnalyzer, LANGUAGES
from .netguard import check_url

MAX_FILE = 25 * 1024 * 1024
MAX_UNZIPPED = 200 * 1024 * 1024
TEXT_EXT = {".txt", ".md", ".rst", ".log", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".env.example"} | set(LANGUAGES)


class UnsupportedSource(ValueError):
    pass


class _TextHTML(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "template"}
    BLOCK = {"p", "div", "h1", "h2", "h3", "h4", "li", "tr", "section", "article", "br", "pre"}

    def __init__(self):
        super().__init__()
        self.parts: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self._skip += 1
        elif tag in self.BLOCK:
            self.parts.append("\n\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self._skip:
            self._skip -= 1

    def handle_data(self, data):
        if not self._skip:
            self.parts.append(data)


def html_to_text(html: str) -> str:
    parser = _TextHTML()
    parser.feed(html)
    return "\n".join(line.strip() for line in "".join(parser.parts).splitlines() if line.strip() or True).strip()


def _xml(data: bytes) -> ElementTree.Element:
    if b"<!DOCTYPE" in data[:4096] or b"<!ENTITY" in data:
        raise UnsupportedSource("XML with DTD/entities is rejected")
    return ElementTree.fromstring(data)


def _office(path: Path) -> str:
    with zipfile.ZipFile(path) as z:
        if sum(i.file_size for i in z.infolist()) > MAX_UNZIPPED:
            raise UnsupportedSource("document too large when decompressed")
        if path.suffix == ".docx":
            root = _xml(z.read("word/document.xml"))
            return "\n\n".join("".join(t.text or "" for t in p.iter() if t.tag.endswith("}t"))
                               for p in root.iter() if p.tag.endswith("}p"))
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            shared = ["".join(t.text or "" for t in si.iter() if t.tag.endswith("}t"))
                      for si in _xml(z.read("xl/sharedStrings.xml")) if si.tag.endswith("}si")]
        lines = []
        for name in sorted(n for n in z.namelist() if n.startswith("xl/worksheets/sheet")):
            for row in (e for e in _xml(z.read(name)).iter() if e.tag.endswith("}row")):
                values = []
                for cell in row:
                    v = next((c.text for c in cell if c.tag.endswith("}v")), "") or ""
                    values.append(shared[int(v)] if cell.get("t") == "s" and v else v)
                lines.append(" | ".join(values))
        return "\n".join(lines)


def extract_text(path: Path) -> str:
    if path.stat().st_size > MAX_FILE:
        raise UnsupportedSource("file exceeds 25 MB limit")
    ext = path.suffix.lower()
    if ext in (".docx", ".xlsx"):
        return _office(path)
    if ext == ".pdf":
        try:
            from pypdf import PdfReader  # optional dependency
        except ImportError:
            raise UnsupportedSource("PDF support needs: pip install pypdf") from None
        return "\n\n".join(page.extract_text() or "" for page in PdfReader(str(path)).pages)
    raw = path.read_bytes()
    if ext in (".html", ".htm"):
        return html_to_text(raw.decode("utf-8", "replace"))
    if ext == ".xml":
        return "\n".join(f"{e.tag}: {e.text.strip()}" for e in _xml(raw).iter() if e.text and e.text.strip())
    if ext == ".json":
        return json.dumps(json.loads(raw), ensure_ascii=False, indent=1)
    if ext == ".csv":
        rows = csv.reader(io.StringIO(raw.decode("utf-8-sig", "replace")))
        return "\n".join(" | ".join(r) for r in rows)
    if b"\x00" in raw[:8000]:
        raise UnsupportedSource(f"binary file type '{ext}' is not supported (images/audio/video need an API model)")
    return raw.decode("utf-8", "replace")


def safe_unzip(archive: Path, target: Path) -> None:
    with zipfile.ZipFile(archive) as z:
        infos = z.infolist()
        if len(infos) > 5000 or sum(i.file_size for i in infos) > MAX_UNZIPPED:
            raise UnsupportedSource("archive too large (possible zip bomb)")
        root = target.resolve()
        for info in infos:
            dest = (root / info.filename).resolve()
            if not dest.is_relative_to(root) or stat.S_ISLNK(info.external_attr >> 16):
                raise UnsupportedSource(f"unsafe path in archive: {info.filename}")
        z.extractall(root)


def chunk(text: str, size: int = 1400) -> list[str]:
    chunks, current = [], ""
    for para in text.split("\n\n"):
        if current and len(current) + len(para) > size:
            chunks.append(current)
            current = ""
        while len(para) > size:
            cut = para.rfind("\n", 0, size)
            cut = cut if cut > size // 2 else size
            chunks.append(para[:cut])
            para = para[cut:]
        current = f"{current}\n\n{para}" if current else para
    if current.strip():
        chunks.append(current)
    return chunks


class LearningEngine:
    def __init__(self, memory, web=None):
        self.memory, self.web = memory, web

    def learn(self, source: str, project: str = "global") -> dict:
        """Learn from a URL, git repository, directory, archive or file."""
        if source.startswith("https://") and (source.endswith(".git") or
                                              source.split("/")[2] in ("github.com", "gitlab.com")
                                              and len(source.rstrip("/").split("/")) == 5):
            return self.learn_repo(source, project)
        if source.startswith(("http://", "https://")):
            if not self.web:
                raise UnsupportedSource("web access is not available")
            text = self.web.fetch_text(source)
            return self.learn_text(text, source, project, "web", confidence=0.5)
        path = Path(source)
        if path.is_dir():
            return self.learn_code(path, project, path.name)
        if not path.is_file():
            raise FileNotFoundError(source)
        if path.suffix.lower() == ".zip":
            with tempfile.TemporaryDirectory() as tmp:
                safe_unzip(path, Path(tmp))
                return self.learn_code(Path(tmp), project, path.stem)
        return self.learn_text(extract_text(path), path.name, project, path.suffix.lstrip(".") or "text")

    def learn_text(self, text: str, source: str, project: str, source_type: str, confidence: float = 0.6) -> dict:
        pieces = chunk(text)
        if not pieces:
            raise UnsupportedSource("no readable content")
        stats = self.memory.sync_source(pieces, source, project, layer="semantic",
                                        source_type=source_type, confidence=confidence)
        return {"source": source, "type": source_type, "chunks": len(pieces), **stats,
                "injection_flags": scan(text), "retrieval_check": self._verify(pieces[0], source, project)}

    def learn_code(self, root: Path, project: str, name: str) -> dict:
        profile = CodeAnalyzer(root).analyze()
        notes = CodeAnalyzer.to_notes(profile, name)
        stats = self.memory.sync_source(notes, f"code:{name}", project, layer="project",
                                        source_type="code", confidence=0.8, validation="static-analysis")
        return {"source": name, "type": "code", "chunks": len(notes), **stats,
                "languages": profile["languages"], "files": profile["file_count"],
                "endpoints": len(profile["endpoints"]), "issues": len(profile["issues"]),
                "license": profile["license"], "injection_flags": sorted(profile["injection_flags"])}

    def learn_repo(self, url: str, project: str) -> dict:
        check_url(url)  # no clones from private or loopback addresses
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "repo"
            subprocess.run(["git", "clone", "--depth", "1", "--no-tags", "-c", "core.hooksPath=/dev/null",
                            "-c", "protocol.file.allow=never", "--", url, str(target)],
                           check=True, capture_output=True, timeout=180)
            shutil.rmtree(target / ".git", ignore_errors=True)
            return self.learn_code(target, project, url.rstrip("/").split("/")[-1].removesuffix(".git"))

    def _verify(self, sample: str, source: str, project: str) -> bool:
        """Quality gate: the new knowledge must be retrievable by its own key terms."""
        return any(r["source"] == source for r in self.memory.search(sample[:200], project, limit=10))
