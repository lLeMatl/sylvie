"""OpenAI-compatible APIs: OpenAI, DeepSeek, Hugging Face Router, OpenRouter, self-hosted."""
from __future__ import annotations

import base64
import itertools
import json
import secrets
import time

from ..core.http import HttpClient, HttpError
from .base import ChatResult, Provider, sse_data

VOICE = "alloy"


class OpenAICompatible(Provider):
    def __init__(self, name: str, base_url: str, keys: list[str], model: str, http: HttpClient,
                 embed_model: str = "", transcribe_model: str = "", tts_model: str = "",
                 image_model: str = "", vision: bool = False):
        super().__init__(model)
        self.name, self.base_url, self.http = name, base_url.rstrip("/"), http
        self._keys = itertools.cycle(keys)
        self.key_count = len(keys)
        self.key = next(self._keys)
        self.embed_model, self.transcribe_model = embed_model, transcribe_model
        self.tts_model, self.image_model = tts_model, image_model
        self.supports_embeddings = bool(embed_model)
        self.supports_speech = bool(tts_model)
        self.supports_images = bool(image_model) or vision

    def rotate_key(self) -> None:
        self.key = next(self._keys)

    def _headers(self) -> dict:
        return {"authorization": f"Bearer {self.key}"}

    def _post(self, path: str, payload: dict) -> dict:
        try:
            return self.http.json("POST", self.base_url + path, payload, self._headers(), service=self.name)
        except HttpError as exc:
            if exc.status in (401, 429) and self.key_count > 1:
                self.rotate_key()
            raise

    def chat(self, messages, max_tokens=2048, temperature=0.3) -> ChatResult:
        started = time.monotonic()
        # Newer OpenAI models expect max_completion_tokens; other compatible APIs expect max_tokens.
        limit = "max_completion_tokens" if self.name == "openai" else "max_tokens"
        payload = {"model": self.model, "messages": messages, limit: max_tokens}
        if self.name != "openai":
            payload["temperature"] = temperature
        data = self._post("/chat/completions", payload)
        usage = data.get("usage") or {}
        return ChatResult(data["choices"][0]["message"].get("content") or "", self.name, self.model,
                          usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0),
                          time.monotonic() - started)

    def stream(self, messages, max_tokens=2048):
        limit = "max_completion_tokens" if self.name == "openai" else "max_tokens"
        body = json.dumps({"model": self.model, "messages": messages, limit: max_tokens, "stream": True}).encode()
        headers = {**self._headers(), "content-type": "application/json"}
        with self.http.open("POST", self.base_url + "/chat/completions", headers, body, service=self.name) as resp:
            for data in sse_data(resp):
                choices = json.loads(data).get("choices") or []
                if choices and (piece := choices[0].get("delta", {}).get("content")):
                    yield piece

    def embed(self, texts):
        data = self._post("/embeddings", {"model": self.embed_model, "input": texts})
        return [d["embedding"] for d in sorted(data["data"], key=lambda d: d["index"])]

    def transcribe(self, audio: bytes, filename: str, response_format: str = "json") -> str | dict:
        if not self.transcribe_model:
            raise RuntimeError("No transcription model configured (SYLVIE_TRANSCRIBE_MODEL)")
        boundary = "sylvie" + secrets.token_hex(12)
        safe = "".join(c for c in filename if c.isalnum() or c in "._-") or "voice.ogg"
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{self.transcribe_model}\r\n"
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"response_format\"\r\n\r\n{response_format}\r\n"
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{safe}\"\r\n"
                "Content-Type: application/octet-stream\r\n\r\n").encode() + audio + f"\r\n--{boundary}--\r\n".encode()
        headers = {**self._headers(), "content-type": f"multipart/form-data; boundary={boundary}"}
        with self.http.open("POST", self.base_url + "/audio/transcriptions", headers, body, service=self.name) as r:
            data = json.loads(r.read())
            return data["text"] if response_format == "json" else data

    def speech(self, text: str, voice: str = VOICE, fmt: str = "mp3") -> bytes:
        """Text to speech (requires SYLVIE_TTS_MODEL). fmt: mp3, opus, wav, ..."""
        if not self.tts_model:
            raise RuntimeError("No TTS model configured (SYLVIE_TTS_MODEL)")
        payload = {"model": self.tts_model, "input": text[:4000], "voice": voice or VOICE,
                   "response_format": fmt}
        with self.http.open("POST", self.base_url + "/audio/speech", {**self._headers(), "content-type": "application/json"},
                            json.dumps(payload).encode(), service=self.name) as resp:
            return resp.read(20 * 1024 * 1024)

    def image(self, prompt: str, size: str = "1024x1024") -> bytes:
        """Generate one image (requires SYLVIE_IMAGE_MODEL). Returns PNG/JPEG bytes."""
        if not self.image_model:
            raise RuntimeError("No image model configured (SYLVIE_IMAGE_MODEL)")
        data = self._post("/images/generations", {"model": self.image_model, "prompt": prompt[:4000],
                                                  "n": 1, "size": size})
        first = (data.get("data") or [{}])[0]
        if first.get("b64_json"):
            return base64.b64decode(first["b64_json"])
        if first.get("url"):
            with self.http.open("GET", first["url"], service=self.name) as resp:
                return resp.read(20 * 1024 * 1024)
        raise RuntimeError("image response contained neither b64_json nor url")

