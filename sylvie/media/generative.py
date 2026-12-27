"""Generative media: text-to-speech and image generation with on-disk caching."""
from __future__ import annotations

import hashlib
import secrets
from pathlib import Path


def speak(router, text: str, voice: str = "alloy", cache_dir: Path | None = None, fmt: str = "mp3") -> Path:
    """Synthesize speech to an audio file (cached by text+voice+format)."""
    digest = hashlib.sha256(f"{voice}\x1f{fmt}\x1f{text}".encode()).hexdigest()[:24]
    target = (cache_dir or Path(".")) / f"tts-{digest}.{fmt}"
    if target.is_file() and target.stat().st_size > 0:
        return target
    audio = router.speech(text, voice, fmt)
    target.parent.mkdir(parents=True, exist_ok=True)
    path = target.with_name(f".{secrets.token_hex(4)}.tmp")
    path.write_bytes(audio)
    path.replace(target)
    return target


def generate(router, prompt: str, out_dir: Path, size: str = "1024x1024") -> Path:
    """Generate one image from a prompt, stored under the given directory."""
    out_dir.mkdir(parents=True, exist_ok=True)
    name = "img-" + hashlib.sha256(f"{size}\x1f{prompt}".encode()).hexdigest()[:16] + ".png"
    target = out_dir / name
    if target.is_file() and target.stat().st_size > 0:
        return target
    data = router.image(prompt, size)
    path = target.with_name(f".{secrets.token_hex(4)}.tmp")
    path.write_bytes(data)
    path.replace(target)
    return target
