"""Subtitles: extract audio (ffmpeg) → transcribe with timestamps → SRT → optional translation."""
from __future__ import annotations

import tempfile
from pathlib import Path

from . import ffmpeg


def srt_timestamp(seconds: float) -> str:
    seconds = max(float(seconds), 0.0)
    ms = int(round((seconds - int(seconds)) * 1000))
    if ms == 1000:
        seconds, ms = seconds + 1, 0
    h, rem = divmod(int(seconds), 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def build_srt(segments: list[dict]) -> str:
    """Whisper verbose_json segments: [{"start": 0.0, "end": 1.4, "text": "..."}]."""
    blocks = []
    for i, seg in enumerate(segments, 1):
        text = (seg.get("text") or "").strip()
        if not text:
            continue
        blocks.append(f"{i}\n{srt_timestamp(seg.get('start', 0))} --> "
                      f"{srt_timestamp(seg.get('end', seg.get('start', 0)))}\n{text}")
    return "\n\n".join(blocks) + "\n"


def translate_segments(router, segments: list[dict], target_language: str) -> list[dict]:
    """Translate segment texts, keeping timings; falls back to originals if the line count drifts."""
    texts = [(s.get("text") or "").strip() for s in segments]
    joined = "\n".join(t for t in texts if t)
    reply = router.chat([
        {"role": "system", "content": f"Translate subtitle lines to {target_language}. Reply with ONLY the "
         "translated lines in the same order — no numbering, no commentary."},
        {"role": "user", "content": joined}], "general", 4096).text
    lines = [line for line in (l.strip() for l in reply.splitlines()) if line]
    contentful = [t for t in texts if t]
    if len(lines) != len(contentful):
        return segments  # mistranslation risk > losing sync: keep the original
    out, i = [], 0
    for text in texts:
        out.append({**segments[len(out)], "text": text if not text else lines[i]})
        if text:
            i += 1
    return out


def make(router, media_path: str | Path, out_path: str | Path, language: str = "",
         translate_to: str = "") -> dict:
    """Create subtitles for audio or video. Requires ffmpeg + SYLVIE_TRANSCRIBE_MODEL."""
    src = Path(media_path)
    if not ffmpeg.available():
        raise RuntimeError("ffmpeg is not installed: apt install ffmpeg")
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "audio.wav"
        ffmpeg.extract_audio(src, wav)
        result = router.transcribe(wav.read_bytes(), wav.name, response_format="verbose_json")
        segments = result.get("segments") if isinstance(result, dict) else None
        if not segments:  # provider without timestamps: single block subtitle
            text = result if isinstance(result, str) else str(result.get("text", ""))
            segments = [{"start": 0.0, "end": 0.0, "text": text}]
        if translate_to:
            segments = translate_segments(router, segments, translate_to)
    srt = build_srt(segments)
    Path(out_path).write_text(srt, encoding="utf-8")
    return {"output": str(out_path), "segments": len(segments), "language": language or "auto",
            "translated_to": translate_to or None}
