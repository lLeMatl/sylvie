"""Anthropic Messages API."""
from __future__ import annotations

import json
import time

from ..core.http import HttpClient
from .base import ChatResult, Provider, sse_data


class Anthropic(Provider):
    name = "anthropic"

    def __init__(self, key: str, model: str, http: HttpClient, base_url: str = "https://api.anthropic.com"):
        super().__init__(model)
        self.key, self.http, self.base_url = key, http, base_url.rstrip("/")

    def _headers(self) -> dict:
        return {"x-api-key": self.key, "anthropic-version": "2023-06-01"}

    def _payload(self, messages, max_tokens) -> dict:
        system = "\n\n".join(m["content"] for m in messages
                             if m["role"] == "system" and isinstance(m["content"], str))
        merged: list[dict] = []
        for m in (m for m in messages if m["role"] != "system"):
            if isinstance(m["content"], str) and merged and merged[-1]["role"] == m["role"]:
                merged[-1]["content"] += "\n\n" + m["content"]
            else:
                merged.append(dict(m))
        return {"model": self.model, "max_tokens": max_tokens, "system": system, "messages": merged}

    def chat(self, messages, max_tokens=2048, temperature=0.3) -> ChatResult:
        started = time.monotonic()
        data = self.http.json("POST", self.base_url + "/v1/messages", self._payload(messages, max_tokens),
                              self._headers(), service=self.name)
        text = "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")
        usage = data.get("usage", {})
        return ChatResult(text, self.name, self.model, usage.get("input_tokens", 0),
                          usage.get("output_tokens", 0), time.monotonic() - started)

    def stream(self, messages, max_tokens=2048):
        body = json.dumps({**self._payload(messages, max_tokens), "stream": True}).encode()
        headers = {**self._headers(), "content-type": "application/json"}
        with self.http.open("POST", self.base_url + "/v1/messages", headers, body, service=self.name) as resp:
            for data in sse_data(resp):
                event = json.loads(data)
                if event.get("type") == "content_block_delta":
                    yield event["delta"].get("text", "")
