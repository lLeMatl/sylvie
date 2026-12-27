"""ffmpeg helpers (optional system binary, one heavy job at a time)."""
from __future__ import annotations

import json
import os
import shutil
import threading
from pathlib import Path

from ..execution.sandbox import run_process

_ONE_JOB = threading.Semaphore(1)
PRESETS = {
    "compress": ["-vcodec", "libx264", "-crf", "30", "-preset", "veryfast", "-acodec", "aac"],
    "audio": ["-vn", "-acodec", "libmp3lame", "-q:a", "4"],
    "denoise": ["-af", "afftdn", "-vn"],
    "frame": ["-ss", "00:00:01", "-frames:v", "1"],
    "resize": ["-vf", "scale='min(1280,iw)':-2"],
}


def available() -> str | None:
    return shutil.which("ffmpeg")


def _run(args: list[str], workdir: Path, timeout: int, tool: str = "ffmpeg") -> bytes:
    binary = shutil.which(tool)
    if not binary:
        raise RuntimeError(f"{tool} is not installed: apt install {tool}")
    with _ONE_JOB:
        result = run_process([binary, *args], str(workdir), timeout,
                             {"PATH": os.environ.get("PATH", "")})
    if result.code != 0:
        raise RuntimeError(result.stderr[-500:])
    return result.stdout


def process(source: Path, output: Path, preset: str, timeout: int = 600) -> Path:
    if preset not in PRESETS:
        raise ValueError(f"presets: {', '.join(PRESETS)}")
    _run(["-nostdin", "-y", "-protocol_whitelist", "file", "-i", str(source.resolve()),
          "-threads", "1", *PRESETS[preset], str(output.resolve())], output.parent, timeout)
    return output


def extract_audio(source: Path, output: Path, timeout: int = 600) -> Path:
    """16 kHz mono WAV — the format speech-to-text models want."""
    _run(["-nostdin", "-y", "-protocol_whitelist", "file", "-i", str(source.resolve()),
          "-vn", "-ac", "1", "-ar", "16000", "-f", "wav", str(output.resolve())],
         output.parent, timeout)
    return output


def extract_frames(source: Path, out_dir: Path, count: int = 6, timeout: int = 600) -> list[Path]:
    """Evenly spread sample frames for video understanding."""
    out_dir.mkdir(parents=True, exist_ok=True)
    _run(["-nostdin", "-y", "-protocol_whitelist", "file", "-i", str(source.resolve()),
          "-vf", f"fps=1/{max(int(count), 1)}", "-frames:v", str(count),
          "-q:v", "3", str(out_dir / "frame_%02d.jpg")], out_dir, timeout)
    return sorted(out_dir.glob("frame_*.jpg"))


def probe(source: Path, timeout: int = 60) -> dict:
    out = _run(["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams",
                str(source.resolve())], source.parent, timeout, tool="ffprobe")
    return json.loads(out.decode("utf-8", "replace") or "{}")
