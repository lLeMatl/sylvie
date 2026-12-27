"""Vision: image and video understanding through multimodal providers.

Images go inline as data URLs. Videos are sampled into a few frames (ffmpeg) and
described in one call per frame, then merged — honest about what was sampled.
"""
from __future__ import annotations

import base64
import tempfile
from pathlib import Path

from . import ffmpeg

MIME = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif",
        ".webp": "image/webp", ".bmp": "image/bmp"}

MAX_IMAGE = 12 * 1024 * 1024


def sniff_mime(data: bytes) -> str:
    if data.startswith(b"\x89PNG"):
        return "image/png"
    if data.startswith(b"\xff\xd8"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    return "application/octet-stream"


def data_url(data: bytes, mime: str = "") -> str:
    if not mime or mime == "application/octet-stream":
        mime = sniff_mime(data)
    if mime == "application/octet-stream":
        raise ValueError("unsupported image type")
    if len(data) > MAX_IMAGE:
        raise ValueError("image larger than 12 MB")
    return f"data:{mime};base64," + base64.b64encode(data).decode()


def describe_image(router, image: bytes, mime: str = "", question: str = "") -> str:
    return router.describe_image(image, mime or sniff_mime(image), question).text


def describe_image_file(router, path: str | Path, question: str = "") -> str:
    data = Path(path).read_bytes()
    mime = MIME.get(Path(path).suffix.lower(), "") or sniff_mime(data)
    return router.describe_image(data, mime, question).text


def describe_video(router, path: str | Path, question: str = "", frames: int = 5) -> dict:
    """Sample frames, describe each, merge into one answer. Needs ffmpeg + a vision model."""
    src = Path(path)
    if not ffmpeg.available():
        raise RuntimeError("ffmpeg is not installed: apt install ffmpeg")
    info = ffmpeg.probe(src)
    duration = float(info.get("format", {}).get("duration", 0) or 0)
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "frames"
        picked = ffmpeg.extract_frames(src, out, max(int(frames), 2))
        step = duration / (len(picked) + 1) if duration else 0
        parts = [f"Video {src.name}: {duration:.1f}s, sampled {len(picked)} frames."]
        for i, frame in enumerate(picked, 1):
            when = f" at ~{i * step:.0f}s" if step else ""
            answer = router.describe_image(frame.read_bytes(), "image/jpeg",
                                           f"{question or 'Describe this frame.'} Answer in one sentence.").text
            parts.append(f"- frame {i}{when}: {answer.strip()}")
        summary = router.chat([
            {"role": "system", "content": "Merge frame descriptions into one coherent video summary. "
             "State what is unverified because frames were sampled."},
            {"role": "user", "content": "\n".join(parts)}], "general").text
        return {"summary": summary, "frames": len(picked), "duration_s": round(duration, 1),
                "details": parts}
