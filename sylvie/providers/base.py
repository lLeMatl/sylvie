"""Provider abstraction. Messages: [{"role": "system|user|assistant", "content": str}].

`content` may also be a list of parts for multimodal models, e.g.
[{"type": "text", "text": "..."}, {"type": "image_url", "image_url": {"url": "data:..."}}].
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Iterator


@dataclass
class ChatResult:
    text: str
    provider: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    latency: float = 0.0


class Provider:
    name = "base"
    supports_embeddings = False
    supports_speech = False
    supports_images = False

    def __init__(self, model: str):
        self.model = model

    def chat(self, messages: list[dict], max_tokens: int = 2048, temperature: float = 0.3) -> ChatResult:
        raise NotImplementedError

    def stream(self, messages: list[dict], max_tokens: int = 2048) -> Iterator[str]:
        yield self.chat(messages, max_tokens).text

    def embed(self, texts: list[str]) -> list[list[float]]:
        raise NotImplementedError


def sse_data(response) -> Iterator[str]:
    for raw in response:
        line = raw.decode("utf-8", "replace").strip()
        if line.startswith("data:"):
            data = line[5:].strip()
            if data == "[DONE]":
                return
            yield data
