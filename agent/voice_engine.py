#!/usr/bin/env python3
"""Self-hosted Speech Engine for the Sylvie VPS agent.

Provides offline/self-hosted Text-to-Speech via Piper (`piper-tts` /
OHF-Voice/piper1-gpl) and Speech-to-Text via `whisper.cpp` (`whisper-cli`
/ `pywhispercpp`), with `ffmpeg` OGG/Opus voice-bubble encoding and
Persian-aware TTS text normalization.

Upstream Persian Piper voice truth (verified on HuggingFace):
  * `fa_IR-mana-medium` (MahtaFetrat/Mana-Persian-Piper, MIT / CC0 Mana-TTS)
    is a natural single-speaker FEMALE Iranian Persian voice (default).
  * `fa_IR-magnoliasis-medium` (rhasspy/piper-voices) is an official
    catalog female-sounding Persian voice.
  * `fa_IR-gyro-medium` (gyroing/Persian-Piper-Model-gyro & rhasspy/piper-voices,
    MIT) is trained on `persian-tts-dataset-male` (MALE speaker). Selecting
    `gyro-female` explicitly applies a formant/pitch filter on `gyro` when
    requested, while `mana` / `magnoliasis` remain true native female models.
"""

from __future__ import annotations

import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import wave
from pathlib import Path
from typing import Any, Callable

# ---------------------------------------------------------------------------
# Voice & Model Catalogs
# ---------------------------------------------------------------------------

PIPER_VOICES: dict[str, dict[str, Any]] = {
    "fa_IR-mana-medium": {
        "id": "fa_IR-mana-medium",
        "language": "fa",
        "gender": "female",
        "label": "Mana (زن · فارسی طبیعی)",
        "license": "MIT (Mana-TTS CC0)",
        "onnx_url": "https://huggingface.co/MahtaFetrat/Mana-Persian-Piper/resolve/main/fa_IR-mana-medium.onnx",
        "json_url": "https://huggingface.co/MahtaFetrat/Mana-Persian-Piper/resolve/main/fa_IR-mana-medium.onnx.json",
    },
    "fa_IR-magnoliasis-medium": {
        "id": "fa_IR-magnoliasis-medium",
        "language": "fa",
        "gender": "female",
        "label": "Magnoliasis (زن · فارسی رسمی Piper)",
        "license": "Upstream dataset license unspecified (non-commercial safe)",
        "onnx_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/fa/fa_IR/magnoliasis/medium/fa_IR-magnoliasis-medium.onnx",
        "json_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/fa/fa_IR/magnoliasis/medium/fa_IR-magnoliasis-medium.onnx.json",
    },
    "fa_IR-gyro-medium": {
        "id": "fa_IR-gyro-medium",
        "language": "fa",
        "gender": "male",
        "label": "Gyro (مرد · فارسی)",
        "license": "MIT",
        "onnx_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/fa/fa_IR/gyro/medium/fa_IR-gyro-medium.onnx",
        "json_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/fa/fa_IR/gyro/medium/fa_IR-gyro-medium.onnx.json",
        "fallback_onnx_url": "https://huggingface.co/gyroing/Persian-Piper-Model-gyro/resolve/main/fa_IR-gyro-medium.onnx",
        "fallback_json_url": "https://huggingface.co/gyroing/Persian-Piper-Model-gyro/resolve/main/fa_IR-gyro-medium.onnx.json",
    },
    "fa_IR-amir-medium": {
        "id": "fa_IR-amir-medium",
        "language": "fa",
        "gender": "male",
        "label": "Amir (مرد · فارسی)",
        "license": "MIT",
        "onnx_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/fa/fa_IR/amir/medium/fa_IR-amir-medium.onnx",
        "json_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/fa/fa_IR/amir/medium/fa_IR-amir-medium.onnx.json",
    },
    "en_US-hfc_female-medium": {
        "id": "en_US-hfc_female-medium",
        "language": "en",
        "gender": "female",
        "label": "HFC Female (English)",
        "license": "MIT",
        "onnx_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx",
        "json_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx.json",
    },
    "en_US-lessac-medium": {
        "id": "en_US-lessac-medium",
        "language": "en",
        "gender": "female",
        "label": "Lessac (English Female)",
        "license": "MIT",
        "onnx_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx",
        "json_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json",
    },
    "en_US-ryan-medium": {
        "id": "en_US-ryan-medium",
        "language": "en",
        "gender": "male",
        "label": "Ryan (English Male)",
        "license": "MIT",
        "onnx_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx",
        "json_url": "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json",
    },
}

VOICE_ALIASES: dict[str, tuple[str, bool]] = {
    # alias -> (canonical_model_id, pitch_feminize_gyro)
    "auto": ("fa_IR-mana-medium", False),
    "female": ("fa_IR-mana-medium", False),
    "fa-female": ("fa_IR-mana-medium", False),
    "nova": ("fa_IR-mana-medium", False),
    "mana": ("fa_IR-mana-medium", False),
    "fa_ir-mana-medium": ("fa_IR-mana-medium", False),
    "magnoliasis": ("fa_IR-magnoliasis-medium", False),
    "fa_ir-magnoliasis-medium": ("fa_IR-magnoliasis-medium", False),
    "male": ("fa_IR-gyro-medium", False),
    "fa-male": ("fa_IR-gyro-medium", False),
    "onyx": ("fa_IR-gyro-medium", False),
    "gyro": ("fa_IR-gyro-medium", False),
    "fa_ir-gyro-medium": ("fa_IR-gyro-medium", False),
    "gyro-female": ("fa_IR-gyro-medium", True),
    "gyro_female": ("fa_IR-gyro-medium", True),
    "amir": ("fa_IR-amir-medium", False),
    "fa_ir-amir-medium": ("fa_IR-amir-medium", False),
    "en": ("en_US-hfc_female-medium", False),
    "en-female": ("en_US-hfc_female-medium", False),
    "hfc_female": ("en_US-hfc_female-medium", False),
    "en_us-hfc_female-medium": ("en_US-hfc_female-medium", False),
    "lessac": ("en_US-lessac-medium", False),
    "en_us-lessac-medium": ("en_US-lessac-medium", False),
    "en-male": ("en_US-ryan-medium", False),
    "ryan": ("en_US-ryan-medium", False),
    "en_us-ryan-medium": ("en_US-ryan-medium", False),
}

WHISPER_MODELS: dict[str, dict[str, Any]] = {
    "persian-v3-turbo-q5_0": {
        "id": "persian-v3-turbo-q5_0",
        "filename": "ggml-persian-v3-turbo-v6-q5_0.bin",
        "size_mb": 574,
        "min_ram_mb": 2400,
        "no_fallback": True,
        "language": "fa",
        "license": "CC-BY-4.0 (givia / ferkapola)",
        "url": "https://huggingface.co/ferkapola/whisper-large-v3-turbo-persian-v6-ggml/resolve/main/ggml-persian-v3-turbo-v6-q5_0.bin",
        "fallback_url": "https://huggingface.co/pejmans21/whisper-large-v3-turbo-persian-ggml/resolve/main/ggml-large-v3-turbo-persian-q5_0.bin",
    },
    "persian-v3-turbo-q8_0": {
        "id": "persian-v3-turbo-q8_0",
        "filename": "ggml-persian-v3-turbo-v6-q8_0.bin",
        "size_mb": 874,
        "min_ram_mb": 3400,
        "no_fallback": True,
        "language": "fa",
        "license": "CC-BY-4.0 (givia / ferkapola)",
        "url": "https://huggingface.co/ferkapola/whisper-large-v3-turbo-persian-v6-ggml/resolve/main/ggml-persian-v3-turbo-v6-q8_0.bin",
        "fallback_url": "https://huggingface.co/Hrt-freeman/whisper-large-v3-turbo-persian-ggml/resolve/main/ggml-persian-v3-turbo-q8_0.bin",
    },
    "persian-base-q8_0": {
        "id": "persian-base-q8_0",
        "filename": "ggml-base-persian-q8_0.bin",
        "size_mb": 82,
        "min_ram_mb": 512,
        "no_fallback": False,
        "language": "fa",
        "license": "Apache-2.0 (armantee)",
        "url": "https://huggingface.co/armantee/whisper-base-persian-ggml/resolve/main/ggml-base-persian-q8_0.bin",
    },
    "small-q5_1": {
        "id": "small-q5_1",
        "filename": "ggml-small-q5_1.bin",
        "size_mb": 190,
        "min_ram_mb": 900,
        "no_fallback": False,
        "language": "auto",
        "license": "MIT (ggml-org/whisper.cpp)",
        "url": "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin",
    },
    "base-q5_1": {
        "id": "base-q5_1",
        "filename": "ggml-base-q5_1.bin",
        "size_mb": 60,
        "min_ram_mb": 384,
        "no_fallback": False,
        "language": "auto",
        "license": "MIT (ggml-org/whisper.cpp)",
        "url": "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin",
    },
}

# ---------------------------------------------------------------------------
# Persian & Bilingual TTS Text Normalization
# ---------------------------------------------------------------------------

_TECH_PHONETIC_FA: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bHTTPS\b", re.IGNORECASE), "اِچ تی تی پی اِس"),
    (re.compile(r"\bHTTP\b", re.IGNORECASE), "اِچ تی تی پی"),
    (re.compile(r"\bAPI\b", re.IGNORECASE), "اِی پی آی"),
    (re.compile(r"\bTTS\b", re.IGNORECASE), "تی تی اِس"),
    (re.compile(r"\bSTT\b", re.IGNORECASE), "اِس تی تی"),
    (re.compile(r"\bVPS\b", re.IGNORECASE), "وی پی اِس"),
    (re.compile(r"\bURL\b", re.IGNORECASE), "یو آر اِل"),
    (re.compile(r"\bCLI\b", re.IGNORECASE), "سی اِل آی"),
    (re.compile(r"\bSSH\b", re.IGNORECASE), "اِس اِس اِچ"),
    (re.compile(r"\bDNS\b", re.IGNORECASE), "دی اِن اِس"),
    (re.compile(r"\bPDF\b", re.IGNORECASE), "پی دی اِف"),
    (re.compile(r"\bSQL\b", re.IGNORECASE), "اِس کیو اِل"),
    (re.compile(r"\bJSON\b", re.IGNORECASE), "جِی‌سون"),
    (re.compile(r"\bYAML\b", re.IGNORECASE), "یَمِل"),
    (re.compile(r"\bHTML\b", re.IGNORECASE), "اِچ تی اِم اِل"),
    (re.compile(r"\bCSS\b", re.IGNORECASE), "سی اِس اِس"),
    (re.compile(r"\bCPU\b", re.IGNORECASE), "سی پی یو"),
    (re.compile(r"\bGPU\b", re.IGNORECASE), "جی پی یو"),
    (re.compile(r"\bRAM\b", re.IGNORECASE), "رَم"),
    (re.compile(r"\bLLM\b", re.IGNORECASE), "اِل اِل اِم"),
    (re.compile(r"\bSDK\b", re.IGNORECASE), "اِس دی کِی"),
    (re.compile(r"\bJWT\b", re.IGNORECASE), "جِی دابلیو تی"),
    (re.compile(r"\bVPN\b", re.IGNORECASE), "وی پی اِن"),
    (re.compile(r"\bONNX\b", re.IGNORECASE), "اونیکس"),
    (re.compile(r"\bAI\b"), "اِی آی"),
    (re.compile(r"\bIP\b"), "آی پی"),
    (re.compile(r"\bUI\b"), "یو آی"),
    (re.compile(r"\bUX\b"), "یو اِکس"),
    (re.compile(r"\bQR\b"), "کیو آر"),
    (re.compile(r"\bGitHub\b", re.IGNORECASE), "گیت‌هاب"),
    (re.compile(r"\bPython\b", re.IGNORECASE), "پایتون"),
    (re.compile(r"\bJavaScript\b", re.IGNORECASE), "جاوااسکریپت"),
    (re.compile(r"\bTypeScript\b", re.IGNORECASE), "تایپ‌اسکریپت"),
    (re.compile(r"\bNode\.?js\b", re.IGNORECASE), "نود جِی‌اِس"),
    (re.compile(r"\bDocker\b", re.IGNORECASE), "داکر"),
    (re.compile(r"\bLinux\b", re.IGNORECASE), "لینوکس"),
    (re.compile(r"\bUbuntu\b", re.IGNORECASE), "اوبونتو"),
    (re.compile(r"\bTelegram\b", re.IGNORECASE), "تلگرام"),
    (re.compile(r"\bCloudflare\b", re.IGNORECASE), "کلودفلر"),
    (re.compile(r"\bWhisper\.?cpp\b", re.IGNORECASE), "ویسپر سی‌پلاس‌پلاس"),
    (re.compile(r"\bWhisper\b", re.IGNORECASE), "ویسپر"),
    (re.compile(r"\bPiper\b", re.IGNORECASE), "پایپر"),
    (re.compile(r"\bSylvie\b", re.IGNORECASE), "سیلوی"),
    (re.compile(r"\bGroq\b", re.IGNORECASE), "گراک"),
    (re.compile(r"\bGemini\b", re.IGNORECASE), "جمینای"),
    (re.compile(r"\bOpenAI\b", re.IGNORECASE), "اوپِن اِی‌آی"),
]

_FA_PERSIAN_RE = re.compile(r"[\u0600-\u06FF]")
_LATIN_RE = re.compile(r"[A-Za-z]")
_TRANS_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
_TRANS_ARABIC = str.maketrans({
    "\u064a": "\u06cc",  # ي -> ی
    "\u0649": "\u06cc",  # ى -> ی
    "\u0643": "\u06a9",  # ك -> ک
    "\u0629": "\u0647",  # ة -> ه
    "\u0623": "\u0627",  # أ -> ا
    "\u0625": "\u0627",  # إ -> ا
    "\u0624": "\u0648",  # ؤ -> و
})


def detect_tts_language(text: str) -> str:
    s = str(text or "")
    fa_count = len(_FA_PERSIAN_RE.findall(s))
    en_count = len(_LATIN_RE.findall(s))
    if fa_count == 0 and en_count > 0:
        return "en"
    if en_count > fa_count * 4 and fa_count < 4:
        return "en"
    return "fa"


def normalize_tts_text(text: str, lang: str = "auto") -> str:
    """Clean Markdown/HTML/symbols and normalize Persian punctuation for Piper."""
    s = html.unescape(str(text or ""))
    # Remove fenced code blocks (keep brief marker rather than reading raw syntax)
    s = re.sub(r"```[a-zA-Z0-9_-]*\n?[\s\S]*?```", " . ", s)
    # Strip HTML tags while separating block boundaries
    s = re.sub(r"<br\s*/?>|</(?:p|div|li|blockquote|h[1-6])>", "\n", s, flags=re.IGNORECASE)
    s = re.sub(r"<[^>]+>", " ", s)
    # Markdown links -> label
    s = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1", s)
    # Bare URLs -> spoken placeholder or removed
    detected_lang = detect_tts_language(s) if lang == "auto" else lang
    s = re.sub(r"https?://\S+", " لینک " if detected_lang == "fa" else " link ", s)
    # Inline markdown syntax
    s = re.sub(r"`([^`\n]{1,60})`", r"\1", s)
    s = re.sub(r"`[^`\n]+`", " ", s)
    s = re.sub(r"[*_~]+", "", s)
    s = re.sub(r"^\s{0,3}(?:#{1,6}|>|[-•▪▫️])\s*", "", s, flags=re.MULTILINE)
    s = re.sub(r"[━─═_=]{3,}", ". ", s)

    # Fold Arabic letters & Persian/Arabic digits
    s = s.translate(_TRANS_ARABIC).translate(_TRANS_DIGITS)
    s = s.replace("\u0640", "")  # tatweel
    s = s.replace("\u06c0", "\u0647\u0654")  # ۀ -> هٔ
    # Strip invisible smuggling chars while preserving Persian ZWNJ (U+200C)
    s = re.sub(r"[\u200b\u200d\ufeff\u2060\u00ad]", "", s)

    if detected_lang == "fa":
        # Expand symbols cleanly in Persian
        s = re.sub(r"(\d+(?:\.\d+)?)\s*°\s*[cC]\b", r"\1 درجه سانتی‌گراد", s)
        s = re.sub(r"(\d+(?:\.\d+)?)\s*%", r"\1 درصد", s)
        s = s.replace("%", " درصد ")
        s = re.sub(r"\$\s*(\d+(?:[.,]\d+)?)", r"\1 دلار", s)
        s = re.sub(r"€\s*(\d+(?:[.,]\d+)?)", r"\1 یورو", s)
        s = s.replace(" & ", " و ")
        for pat, repl in _TECH_PHONETIC_FA:
            s = pat.sub(repl, s)
    else:
        s = re.sub(r"(\d+(?:\.\d+)?)\s*%", r"\1 percent", s)
        s = s.replace(" & ", " and ")

    # Normalize Persian punctuation -> ASCII punctuation expected by Piper Persian phoneme maps
    s = (
        s.replace("،", ",")
        .replace("؟", "?")
        .replace("؛", ";")
        .replace("«", '"')
        .replace("»", '"')
        .replace("…", ". ")
        .replace("—", ", ")
        .replace("–", ", ")
    )
    # Strip decorative symbols/emojis, keeping letters, combining marks, digits, ZWNJ, and punctuation
    s = re.sub(r"[^\w\s\u0600-\u06FF\u200c.,!?;:\"'()\-+]", " ", s)
    s = re.sub(r"\s*\n+\s*", ". ", s)
    s = re.sub(r"\s{2,}", " ", s)
    s = re.sub(r"([.,!?;:])\s*\1+", r"\1", s)
    s = s.strip(" .,;:")
    if s and s[-1] not in ".!?":
        s += "."
    return s


def split_tts_chunks(text: str, max_chars: int = 900) -> list[str]:
    """Split normalized speech text at sentence boundaries."""
    clean = str(text or "").strip()
    if not clean:
        return []
    if len(clean) <= max_chars:
        return [clean]
    parts = re.split(r"(?<=[.!?؟؛\n])\s+", clean)
    chunks: list[str] = []
    cur = ""
    for part in parts:
        part = part.strip()
        if not part:
            continue
        if len(part) > max_chars:
            if cur:
                chunks.append(cur)
                cur = ""
            words = part.split(" ")
            for w in words:
                if not w:
                    continue
                if len(cur) + len(w) + 1 > max_chars:
                    if cur:
                        chunks.append(cur)
                    cur = w[:max_chars]
                else:
                    cur = f"{cur} {w}".strip()
        elif not cur:
            cur = part
        elif len(cur) + len(part) + 1 <= max_chars:
            cur = f"{cur} {part}"
        else:
            chunks.append(cur)
            cur = part
    if cur:
        chunks.append(cur)
    return chunks


# ---------------------------------------------------------------------------
# Whisper Hallucination Cleanup
# ---------------------------------------------------------------------------

_WHISPER_NOISE_LINE_RE = re.compile(
    r"^\s*(?:\[(?:music|موسیقی|آهنگ|blank_audio|silence|سکوت|applause|laughter|noise|inaudible|صدا|خنده)\]"
    r"|\((?:music|موسیقی|آهنگ|silence|سکوت|applause)\)"
    r"|♪+"
    r"|sous-?titres.*|amara\.org.*"
    r"|thanks? for watching\.?|please subscribe\.?"
    r"|.*(?:سابسکرایب کنید|کانال.*دنبال کنید).*)\s*$",
    re.IGNORECASE,
)


def clean_whisper_transcript(raw: str) -> str:
    """Remove known Whisper silence/music hallucinations and trailing loops."""
    text = str(raw or "").strip()
    if not text:
        return ""
    lines = []
    for ln in text.splitlines():
        s = re.sub(r"\[(?:MUSIC|BLANK_AUDIO|SILENCE|APPLAUSE|NOISE|موسیقی|آهنگ|سکوت)\]", "", ln, flags=re.IGNORECASE).strip()
        if not s or _WHISPER_NOISE_LINE_RE.match(s):
            continue
        lines.append(s)
    joined = re.sub(r"\s{2,}", " ", " ".join(lines)).strip()
    if not joined:
        return ""
    # Collapse pathological 3+ identical phrase repetitions sometimes emitted on tail silence
    joined = re.sub(r"\b([\u0600-\u06FFA-Za-z0-9_ ]{3,40}?)(?:\s+\1){2,}\b", r"\1", joined)
    return joined.strip()


# ---------------------------------------------------------------------------
# Engine Discovery, Model Download & Audio Execution
# ---------------------------------------------------------------------------

def _read_total_ram_mb() -> int:
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as fh:
            for line in fh:
                if line.startswith("MemTotal:"):
                    kb = int(line.split()[1])
                    return max(256, kb // 1024)
    except Exception:
        pass
    return 2048


def _safe_id(value: str, fallback: str = "") -> str:
    s = re.sub(r"[^A-Za-z0-9_.-]", "", str(value or "").strip())
    if not s or ".." in s:
        return fallback
    return s


_RT_DIR_CACHE = None


def _ensure_rt_dir() -> str:
    """Private XDG_RUNTIME_DIR (Cycle 79, mirrors sylvie_agent): a
    service user has no logind dir; snap-confined helpers die
    without one. Reuse a real session dir when present."""
    global _RT_DIR_CACHE
    if _RT_DIR_CACHE and os.path.isdir(_RT_DIR_CACHE):
        return _RT_DIR_CACHE
    existing = os.environ.get("XDG_RUNTIME_DIR", "")
    if existing and os.path.isdir(existing):
        _RT_DIR_CACHE = existing
        return existing
    d = tempfile.mkdtemp(prefix="sylvie-xdg-")
    try:
        os.chmod(d, 0o700)
    except Exception:
        pass
    _RT_DIR_CACHE = d
    return d


def _child_env(home_dir: Path | None = None) -> dict[str, str]:
    """Minimal safe env matching sylvie_agent.py's secret scrubbing."""
    env = {
        "PATH": os.environ.get("PATH", "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"),
        "LANG": os.environ.get("LANG", "C.UTF-8"),
        "LC_ALL": os.environ.get("LC_ALL", "C.UTF-8"),
    }
    env["XDG_RUNTIME_DIR"] = _ensure_rt_dir()
    for k in ("HOME", "XDG_CACHE_HOME", "TMPDIR", "LD_LIBRARY_PATH", "ESPEAK_DATA_PATH"):
        if os.environ.get(k):
            env[k] = os.environ[k]
    if home_dir is not None:
        # Ensure writable HOME/cache under systemd ProtectHome=true
        cur_home = env.get("HOME", "")
        if not cur_home or cur_home.startswith(("/home/", "/root")):
            env["HOME"] = str(home_dir)
        env.setdefault("XDG_CACHE_HOME", str(home_dir / ".cache"))
    return env


def _concat_wav_files(wav_paths: list[Path], out_path: Path, pause_sec: float = 0.18) -> float:
    """Concatenate compatible PCM WAV files into one WAV and return duration (sec)."""
    if not wav_paths:
        raise ValueError("no wav chunks to concatenate")
    total_frames = 0
    framerate = 22050
    params = None
    with wave.open(str(out_path), "wb") as out_w:
        for idx, p in enumerate(wav_paths):
            with wave.open(str(p), "rb") as in_w:
                cur_params = (in_w.getnchannels(), in_w.getsampwidth(), in_w.getframerate())
                if params is None:
                    params = cur_params
                    framerate = cur_params[2]
                    out_w.setnchannels(cur_params[0])
                    out_w.setsampwidth(cur_params[1])
                    out_w.setframerate(cur_params[2])
                elif cur_params != params:
                    raise ValueError(f"incompatible wav params: {cur_params} != {params}")
                frames = in_w.readframes(in_w.getnframes())
                out_w.writeframes(frames)
                total_frames += in_w.getnframes()
                if idx + 1 < len(wav_paths) and pause_sec > 0:
                    silence_frames = int(framerate * pause_sec)
                    out_w.writeframes(b"\x00" * (silence_frames * params[0] * params[1]))
                    total_frames += silence_frames
    return round(total_frames / max(1, framerate), 2)


class VoiceEngine:
    """Self-hosted Piper TTS + whisper.cpp STT manager for the VPS agent."""

    def __init__(
        self,
        workspace: Path,
        proxy: str = "",
        opener: Any = None,
        logger: Callable[..., None] | None = None,
    ) -> None:
        self.workspace = Path(workspace).resolve()
        self.proxy = str(proxy or "").strip()
        self.opener = opener
        self.log = logger or (lambda *a: None)
        self.voice_root = Path(os.environ.get("SYLVIE_VOICE_DIR", str(self.workspace / ".sylvie-voice"))).resolve()
        self.piper_dir = Path(os.environ.get("SYLVIE_PIPER_MODELS_DIR", str(self.voice_root / "piper"))).resolve()
        self.whisper_dir = Path(os.environ.get("SYLVIE_WHISPER_MODELS_DIR", str(self.voice_root / "whisper"))).resolve()
        self.bin_dir = (self.voice_root / "bin").resolve()
        self._bin_cache: dict[str, tuple[float, dict[str, str] | None, str]] = {}

    def ensure_dirs(self) -> None:
        self.piper_dir.mkdir(parents=True, exist_ok=True)
        self.whisper_dir.mkdir(parents=True, exist_ok=True)
        self.bin_dir.mkdir(parents=True, exist_ok=True)

    # --- Binary discovery ---

    def find_ffmpeg(self) -> str | None:
        env_bin = os.environ.get("SYLVIE_FFMPEG_BIN", "").strip()
        if env_bin and Path(env_bin).is_file():
            return env_bin
        return shutil.which("ffmpeg")

    def find_piper(self) -> dict[str, str] | None:
        """Return {'mode': 'bin'|'python', 'cmd': path, 'module': 'piper_tts'|'piper'}."""
        import time as _t
        env_bin = os.environ.get("SYLVIE_PIPER_BIN", "").strip()
        env_py = os.environ.get("SYLVIE_VOICE_PYTHON", "").strip()
        sig = f"{env_bin}|{env_py}"
        cached = self._bin_cache.get("piper")
        if cached and (_t.monotonic() - cached[0]) < 60.0 and cached[2] == sig:
            res = cached[1]
            if res is None or Path(res["cmd"]).is_file():
                return res
        found = self._probe_piper(env_bin, env_py)
        self._bin_cache["piper"] = (_t.monotonic(), found, sig)
        return found

    def _probe_piper(self, env_bin: str, env_py: str) -> dict[str, str] | None:
        if env_bin and Path(env_bin).is_file():
            return {"mode": "bin", "cmd": env_bin}
        for cand in (
            "/opt/sylvie-agent/venv/bin/piper",
            str(self.bin_dir / "piper"),
            shutil.which("piper"),
        ):
            if cand and Path(cand).is_file():
                # Avoid unrelated python-piper GPIO/mouse binary if it isn't voice piper
                try:
                    proc = subprocess.run([cand, "--help"], capture_output=True, text=True, timeout=5, env=_child_env())
                    help_txt = (proc.stdout + proc.stderr).lower()
                    if "onnx" in help_txt or "model" in help_txt or "length_scale" in help_txt or "length-scale" in help_txt:
                        return {"mode": "bin", "cmd": cand}
                except Exception:
                    pass
        py_candidates = [c for c in (env_py, "/opt/sylvie-agent/venv/bin/python3", sys.executable) if c]
        for py in py_candidates:
            if not Path(py).exists():
                continue
            for mod in ("piper_tts", "piper"):
                try:
                    proc = subprocess.run(
                        [py, "-c", f"import {mod}; from {mod} import PiperVoice; print('OK')"],
                        capture_output=True, text=True, timeout=8, env=_child_env(),
                    )
                    if proc.returncode == 0 and "OK" in proc.stdout:
                        return {"mode": "python", "cmd": py, "module": mod}
                except Exception:
                    continue
        return None

    def find_whisper(self) -> dict[str, str] | None:
        """Return {'mode': 'cli'|'pywhispercpp', 'cmd': path}."""
        import time as _t
        env_bin = os.environ.get("SYLVIE_WHISPER_BIN", "").strip()
        env_py = os.environ.get("SYLVIE_VOICE_PYTHON", "").strip()
        sig = f"{env_bin}|{env_py}"
        cached = self._bin_cache.get("whisper")
        if cached and (_t.monotonic() - cached[0]) < 60.0 and cached[2] == sig:
            res = cached[1]
            if res is None or Path(res["cmd"]).is_file():
                return res
        found = self._probe_whisper(env_bin, env_py)
        self._bin_cache["whisper"] = (_t.monotonic(), found, sig)
        return found

    def _probe_whisper(self, env_bin: str, env_py: str) -> dict[str, str] | None:
        for cand in (
            env_bin,
            "/usr/local/bin/whisper-cli",
            "/opt/sylvie-agent/bin/whisper-cli",
            str(self.bin_dir / "whisper-cli"),
            shutil.which("whisper-cli"),
            shutil.which("whisper-cpp"),
        ):
            if cand and Path(cand).is_file():
                return {"mode": "cli", "cmd": cand}
        for py in [c for c in (env_py, "/opt/sylvie-agent/venv/bin/python3", sys.executable) if c]:
            if not Path(py).exists():
                continue
            try:
                proc = subprocess.run(
                    [py, "-c", "import pywhispercpp; print('OK')"],
                    capture_output=True, text=True, timeout=8, env=_child_env(),
                )
                if proc.returncode == 0 and "OK" in proc.stdout:
                    return {"mode": "pywhispercpp", "cmd": py}
            except Exception:
                continue
        return None

    # --- Model lookup & downloading ---

    def _download_file(self, url: str, dest: Path, min_bytes: int = 1024, timeout: int = 240, max_bytes: int = 1_500_000_000) -> bool:
        if not str(url or "").lower().startswith("https://"):
            self.log("voice download rejected non-https url:", str(url)[:120])
            return False
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_name(dest.name + ".part")
        req = urllib.request.Request(url, headers={"User-Agent": "SylvieAgent-Voice/1.0"})
        try:
            if self.opener is not None:
                resp_ctx = self.opener.open(req, timeout=timeout)
            else:
                if self.proxy:
                    handler = urllib.request.ProxyHandler({"http": self.proxy, "https": self.proxy})
                    resp_ctx = urllib.request.build_opener(handler).open(req, timeout=timeout)
                else:
                    resp_ctx = urllib.request.urlopen(req, timeout=timeout)
            total = 0
            with resp_ctx as resp, open(tmp, "wb") as out:
                while True:
                    buf = resp.read(65536)
                    if not buf:
                        break
                    total += len(buf)
                    if total > max_bytes:
                        raise ValueError("download exceeded max_bytes safety cap")
                    out.write(buf)
            if tmp.stat().st_size < min_bytes:
                tmp.unlink(missing_ok=True)
                return False
            os.replace(tmp, dest)
            return True
        except Exception as exc:
            self.log("voice download failed:", url, type(exc).__name__, str(exc)[:160])
            tmp.unlink(missing_ok=True)
            return False

    def resolve_voice(self, requested: str, text: str = "") -> tuple[str, bool]:
        raw = str(requested or "auto").strip().lower()
        model_id, pitch_fem = VOICE_ALIASES.get(raw, ("", False))
        if not model_id:
            cand = _safe_id(requested)
            if cand in PIPER_VOICES:
                model_id = cand
            else:
                model_id = "fa_IR-mana-medium"
        # Auto-select English voice when text is purely English and caller didn't force a Persian speaker
        if raw in ("auto", "female", "male") and detect_tts_language(text) == "en":
            model_id = "en_US-ryan-medium" if raw == "male" else "en_US-hfc_female-medium"
            pitch_fem = False
        return model_id, pitch_fem

    def installed_piper_voices(self) -> list[str]:
        if not self.piper_dir.is_dir():
            return []
        found = []
        for p in sorted(self.piper_dir.glob("*.onnx")):
            if p.stat().st_size > 1024 * 100 and Path(str(p) + ".json").is_file():
                found.append(p.stem)
        return found

    def ensure_piper_voice(self, model_id: str, auto_download: bool = True) -> tuple[Path, Path] | None:
        self.ensure_dirs()
        onnx_path = self.piper_dir / f"{model_id}.onnx"
        json_path = self.piper_dir / f"{model_id}.onnx.json"
        if onnx_path.is_file() and json_path.is_file() and onnx_path.stat().st_size > 100_000:
            return onnx_path, json_path
        meta = PIPER_VOICES.get(model_id)
        if not meta or not auto_download:
            return None
        ok_json = self._download_file(meta["json_url"], json_path, min_bytes=200, timeout=45)
        if not ok_json and meta.get("fallback_json_url"):
            ok_json = self._download_file(meta["fallback_json_url"], json_path, min_bytes=200, timeout=45)
        if not ok_json:
            return None
        ok_onnx = self._download_file(meta["onnx_url"], onnx_path, min_bytes=1_000_000, timeout=240)
        if not ok_onnx and meta.get("fallback_onnx_url"):
            ok_onnx = self._download_file(meta["fallback_onnx_url"], onnx_path, min_bytes=1_000_000, timeout=240)
        if ok_onnx and ok_json:
            return onnx_path, json_path
        return None

    def installed_whisper_models(self) -> list[str]:
        if not self.whisper_dir.is_dir():
            return []
        by_fname = {m["filename"]: mid for mid, m in WHISPER_MODELS.items()}
        found = []
        for p in sorted(self.whisper_dir.glob("*.bin")):
            if p.stat().st_size > 10 * 1024 * 1024:
                found.append(by_fname.get(p.name, p.stem))
        return found

    def select_whisper_model(self, preferred: str = "") -> str:
        pref = str(preferred or os.environ.get("SYLVIE_WHISPER_MODEL", "")).strip()
        if pref in WHISPER_MODELS:
            return pref
        installed = self.installed_whisper_models()
        ram_mb = _read_total_ram_mb()
        order = (
            ["persian-v3-turbo-q8_0", "persian-v3-turbo-q5_0", "small-q5_1", "persian-base-q8_0", "base-q5_1"]
            if ram_mb >= 3600 else
            ["persian-v3-turbo-q5_0", "small-q5_1", "persian-base-q8_0", "base-q5_1"]
            if ram_mb >= 2400 else
            ["persian-base-q8_0", "small-q5_1", "base-q5_1"]
        )
        for mid in order:
            if mid in installed:
                return mid
        return "persian-v3-turbo-q5_0" if ram_mb >= 2400 else "persian-base-q8_0"

    def ensure_whisper_model(self, model_id: str, auto_download: bool = True) -> tuple[Path, dict[str, Any]] | None:
        self.ensure_dirs()
        meta = WHISPER_MODELS.get(model_id)
        if not meta:
            return None
        path = self.whisper_dir / meta["filename"]
        if path.is_file() and path.stat().st_size > 10 * 1024 * 1024:
            return path, meta
        if not auto_download:
            return None
        ok = self._download_file(meta["url"], path, min_bytes=10_000_000, timeout=360)
        if not ok and meta.get("fallback_url"):
            ok = self._download_file(meta["fallback_url"], path, min_bytes=10_000_000, timeout=360)
        return (path, meta) if ok else None

    # --- Status & Health ---

    def status(self) -> dict[str, Any]:
        piper = self.find_piper()
        whisper = self.find_whisper()
        ffmpeg = self.find_ffmpeg()
        installed_tts = self.installed_piper_voices()
        installed_stt = self.installed_whisper_models()
        ram_mb = _read_total_ram_mb()
        return {
            "piper": bool(piper),
            "piperMode": piper["mode"] if piper else None,
            "whisper": bool(whisper),
            "whisperMode": whisper["mode"] if whisper else None,
            "ffmpeg": bool(ffmpeg),
            "installedTts": installed_tts,
            "installedStt": installed_stt,
            "defaultTts": installed_tts[0] if installed_tts else "fa_IR-mana-medium",
            "defaultStt": self.select_whisper_model(),
            "ramMb": ram_mb,
            "piperReady": bool(piper and installed_tts),
            "whisperReady": bool(whisper and installed_stt),
        }

    # --- TTS Synthesis ---

    def _sub_env(self) -> dict[str, str]:
        return _child_env(self.voice_root)

    def _run_piper_chunk(
        self,
        piper_info: dict[str, str],
        onnx_path: Path,
        json_path: Path,
        chunk: str,
        wav_path: Path,
        length_scale: float = 1.0,
    ) -> None:
        if piper_info["mode"] == "bin":
            cmd = [
                piper_info["cmd"],
                "--model", str(onnx_path),
                "--config", str(json_path),
                "--output_file", str(wav_path),
                "--length_scale", f"{length_scale:.3f}",
                "--sentence_silence", "0.22",
            ]
            proc = subprocess.run(
                cmd,
                input=chunk,
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=45,
                env=self._sub_env(),
            )
            if proc.returncode != 0 or not wav_path.is_file() or wav_path.stat().st_size < 100:
                raise RuntimeError(f"piper cli failed ({proc.returncode}): {(proc.stderr or proc.stdout)[:180]}")
            return

        py_code = (
            "import json, sys, wave\n"
            f"from {piper_info['module']} import PiperVoice, SynthesisConfig\n"
            "onnx_p, json_p, out_p, ls = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4])\n"
            "txt = sys.stdin.read()\n"
            "voice = PiperVoice.load(onnx_p, config_path=json_p)\n"
            "syn = SynthesisConfig(length_scale=ls, sentence_silence=0.22)\n"
            "with wave.open(out_p, 'wb') as wf:\n"
            "    voice.synthesize_wav(txt, wf, syn_config=syn)\n"
        )
        proc = subprocess.run(
            [piper_info["cmd"], "-c", py_code, str(onnx_path), str(json_path), str(wav_path), f"{length_scale:.3f}"],
            input=chunk,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=60,
            env=self._sub_env(),
        )
        if proc.returncode != 0 or not wav_path.is_file() or wav_path.stat().st_size < 100:
            raise RuntimeError(f"piper python failed ({proc.returncode}): {(proc.stderr or proc.stdout)[:180]}")

    def synthesize(
        self,
        text: str,
        voice: str = "auto",
        speed: float = 1.0,
        output_format: str = "ogg",
    ) -> dict[str, Any]:
        """Synthesize text with Piper TTS and encode to OGG/Opus for Telegram sendVoice."""
        piper = self.find_piper()
        if not piper:
            return {"ok": False, "error": "piper-tts is not installed on the VPS"}
        raw_text = str(text or "").strip()
        if not raw_text:
            return {"ok": False, "error": "empty TTS text"}

        model_id, pitch_fem = self.resolve_voice(voice, raw_text)
        voice_lang = PIPER_VOICES.get(model_id, {}).get("language", "fa")
        normalized = normalize_tts_text(raw_text, lang=voice_lang)
        if not normalized:
            return {"ok": False, "error": "nothing speakable after text normalization"}

        paths = self.ensure_piper_voice(model_id, auto_download=True)
        # Fallback chain if primary voice download fails offline
        if not paths and model_id != "fa_IR-mana-medium":
            for alt in self.installed_piper_voices():
                paths = self.ensure_piper_voice(alt, auto_download=False)
                if paths:
                    model_id = alt
                    pitch_fem = False
                    break
        if not paths:
            return {"ok": False, "error": f"Piper voice '{model_id}' is unavailable and could not be downloaded"}
        onnx_path, json_path = paths

        clamped_speed = max(0.65, min(1.6, float(speed or 1.0)))
        length_scale = round(1.0 / clamped_speed, 3)
        chunks = split_tts_chunks(normalized[:3600], max_chars=750)
        if not chunks:
            return {"ok": False, "error": "empty chunks after normalization"}

        ffmpeg = self.find_ffmpeg()
        with tempfile.TemporaryDirectory(prefix="sylvie-tts-") as tmp:
            tmp_dir = Path(tmp)
            chunk_wavs: list[Path] = []
            for idx, chunk in enumerate(chunks):
                w_out = tmp_dir / f"chunk_{idx}.wav"
                self._run_piper_chunk(piper, onnx_path, json_path, chunk, w_out, length_scale=length_scale)
                chunk_wavs.append(w_out)
            merged_wav = tmp_dir / "merged.wav"
            duration_sec = _concat_wav_files(chunk_wavs, merged_wav)

            if output_format == "ogg" and ffmpeg:
                out_ogg = tmp_dir / "voice.ogg"
                filters = []
                if pitch_fem:
                    with wave.open(str(merged_wav), "rb") as wf:
                        sr = wf.getframerate() or 22050
                    filters.append(f"asetrate={int(sr * 1.22)},aresample={sr},atempo=0.8197,highpass=f=85")
                cmd = [ffmpeg, "-y", "-i", str(merged_wav)]
                if filters:
                    cmd += ["-af", ",".join(filters)]
                cmd += ["-c:a", "libopus", "-b:a", "32k", "-vbr", "on", "-application", "voip", "-ar", "24000", "-ac", "1", str(out_ogg)]
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=45, env=self._sub_env())
                if proc.returncode == 0 and out_ogg.is_file() and out_ogg.stat().st_size > 64:
                    return {
                        "ok": True,
                        "bytes": out_ogg.read_bytes(),
                        "file_name": "voice.ogg",
                        "mime": "audio/ogg",
                        "duration_sec": max(1, int(round(duration_sec))),
                        "voice_id": model_id,
                        "pitch_feminized": pitch_fem,
                        "normalized_text": normalized,
                    }
            # Fallback to WAV if ffmpeg missing or format='wav'
            return {
                "ok": True,
                "bytes": merged_wav.read_bytes(),
                "file_name": "voice.wav",
                "mime": "audio/wav",
                "duration_sec": max(1, int(round(duration_sec))),
                "voice_id": model_id,
                "pitch_feminized": pitch_fem,
                "normalized_text": normalized,
            }

    # --- STT Transcription ---

    def transcribe(
        self,
        audio_bytes: bytes,
        file_name: str = "voice.ogg",
        language: str = "fa",
        model: str = "",
    ) -> dict[str, Any]:
        """Transcribe audio/voice/video_note bytes via whisper.cpp."""
        whisper = self.find_whisper()
        if not whisper:
            return {"ok": False, "error": "whisper.cpp is not installed on the VPS"}
        if not audio_bytes or len(audio_bytes) < 64:
            return {"ok": False, "error": "empty audio payload"}

        model_id = self.select_whisper_model(model)
        resolved = self.ensure_whisper_model(model_id, auto_download=True)
        if not resolved:
            for alt in self.installed_whisper_models():
                resolved = self.ensure_whisper_model(alt, auto_download=False)
                if resolved:
                    model_id = alt
                    break
        if not resolved:
            return {"ok": False, "error": f"whisper model '{model_id}' is unavailable and could not be downloaded"}
        model_path, meta = resolved

        ext = Path(str(file_name or "voice.ogg")).suffix.lower()
        if not re.fullmatch(r"\.[a-z0-9]{1,5}", ext):
            ext = ".ogg"
        lang = str(language or meta.get("language") or "fa").strip().lower()
        if lang not in ("fa", "en", "auto"):
            lang = "fa"

        ffmpeg = self.find_ffmpeg()
        with tempfile.TemporaryDirectory(prefix="sylvie-stt-") as tmp:
            tmp_dir = Path(tmp)
            in_path = tmp_dir / f"input{ext}"
            in_path.write_bytes(audio_bytes)
            wav_path = tmp_dir / "audio_16k.wav"

            if ffmpeg:
                ff_proc = subprocess.run(
                    [ffmpeg, "-y", "-i", str(in_path), "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(wav_path)],
                    capture_output=True, text=True, timeout=60, env=self._sub_env(),
                )
                if ff_proc.returncode != 0 or not wav_path.is_file() or wav_path.stat().st_size < 100:
                    return {"ok": False, "error": f"ffmpeg decode failed: {(ff_proc.stderr or '')[:180]}"}
            elif ext == ".wav":
                wav_path.write_bytes(audio_bytes)
            else:
                return {"ok": False, "error": "ffmpeg is required on the VPS to decode non-WAV audio"}

            threads = str(min(4, max(1, os.cpu_count() or 2)))
            if whisper["mode"] == "cli":
                out_prefix = tmp_dir / "transcript"
                cmd = [
                    whisper["cmd"],
                    "-m", str(model_path),
                    "-l", lang,
                    "-f", str(wav_path),
                    "-t", threads,
                    "-nt",
                    "--no-prints",
                    "-otxt",
                    "-of", str(out_prefix),
                ]
                if meta.get("no_fallback"):
                    cmd.append("-nf")
                proc = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=180,
                    env=self._sub_env(),
                )
                if proc.returncode != 0:
                    return {"ok": False, "error": f"whisper-cli failed ({proc.returncode}): {(proc.stderr or proc.stdout)[:200]}"}
                txt_file = Path(str(out_prefix) + ".txt")
                raw_text = txt_file.read_text(encoding="utf-8", errors="replace") if txt_file.is_file() else (proc.stdout or "")
            else:
                py_code = (
                    "import sys\n"
                    "from pywhispercpp.model import Model\n"
                    "m_path, wav_p, lng = sys.argv[1], sys.argv[2], sys.argv[3]\n"
                    "kwargs = {'language': lng} if lng != 'auto' else {}\n"
                    "m = Model(m_path, print_realtime=False, print_progress=False)\n"
                    "segs = m.transcribe(wav_p, **kwargs)\n"
                    "print('\\n'.join(s.text.strip() for s in segs if getattr(s, 'text', '').strip()))\n"
                )
                proc = subprocess.run(
                    [whisper["cmd"], "-c", py_code, str(model_path), str(wav_path), lang],
                    capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180, env=self._sub_env(),
                )
                if proc.returncode != 0:
                    return {"ok": False, "error": f"pywhispercpp failed ({proc.returncode}): {(proc.stderr or proc.stdout)[:200]}"}
                raw_text = proc.stdout or ""

            cleaned = clean_whisper_transcript(raw_text)
            if not cleaned:
                return {"ok": False, "error": "no speech detected in audio"}
            return {
                "ok": True,
                "text": cleaned,
                "model_id": model_id,
                "language": lang,
            }
