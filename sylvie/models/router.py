"""Model Router: per-task routing, retries, fallback, circuit breaker, budget and ensembles."""
from __future__ import annotations

import base64
import json
import os
import threading
import time

from ..core.http import HttpClient, HttpError
from ..providers.anthropic import Anthropic
from ..providers.base import ChatResult, Provider
from ..providers.openai_compatible import OpenAICompatible

COMPATIBLE = {
    "openai": "https://api.openai.com/v1",
    "deepseek": "https://api.deepseek.com/v1",
    "huggingface": "https://router.huggingface.co/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "custom": "",
    "ai": "",
}


class NoProviderAvailable(RuntimeError):
    pass


def build_providers(http: HttpClient) -> list[Provider]:
    """A provider is enabled only when both its key and its model name are configured."""
    env = os.environ.get
    providers: list[Provider] = []
    for name, default_url in COMPATIBLE.items():
        upper = name.upper()
        keys = [k.strip() for k in env(f"{upper}_API_KEY", "").split(",") if k.strip()]
        model = env(f"SYLVIE_MODEL_{upper}", "") or (env(f"{upper}_MODEL", "") if name in ("custom", "ai") else "")
        url = env(f"{upper}_BASE_URL", default_url)
        if keys and model and url:
            is_openai = name == "openai"
            providers.append(OpenAICompatible(
                name, url, keys, model, http,
                embed_model=env("SYLVIE_EMBED_MODEL", "") if env("SYLVIE_EMBED_PROVIDER", "openai") == name else "",
                transcribe_model=env("SYLVIE_TRANSCRIBE_MODEL", "") if is_openai else "",
                tts_model=env("SYLVIE_TTS_MODEL", "") if is_openai else "",
                image_model=env("SYLVIE_IMAGE_MODEL", "") if is_openai else "",
                vision=_bool(env("SYLVIE_VISION", "1") if is_openai else "0")))
    if env("ANTHROPIC_API_KEY") and env("SYLVIE_MODEL_ANTHROPIC"):
        providers.append(Anthropic(env("ANTHROPIC_API_KEY"), env("SYLVIE_MODEL_ANTHROPIC"), http))
    if env("OPENAI_API_KEY") and env("SYLVIE_FT_MODEL"):  # fine-tuned model, routed like any provider
        providers.append(OpenAICompatible("finetuned", "https://api.openai.com/v1",
                                          [k.strip() for k in env("OPENAI_API_KEY").split(",") if k.strip()],
                                          env("SYLVIE_FT_MODEL"), http))
    return providers


def _bool(value: str) -> bool:
    return value.lower() in ("1", "true", "yes", "on")


class ModelRouter:
    def __init__(self, providers: list[Provider], metrics=None, max_parallel: int = 4,
                 retries: int = 2, sleep=time.sleep):
        self.providers = {p.name: p for p in providers}
        self.metrics, self.retries, self.sleep = metrics, retries, sleep
        self._slots = threading.BoundedSemaphore(max_parallel)
        self._breaker: dict[str, tuple[int, float]] = {}  # name -> (failures, open_until)
        self.prices = json.loads(os.environ.get("SYLVIE_PRICES", "{}"))  # {"model": [in, out] per 1M}
        self.daily_budget = float(os.environ.get("SYLVIE_DAILY_BUDGET_USD", "0") or 0)

    def order(self, kind: str) -> list[Provider]:
        route = os.environ.get(f"SYLVIE_ROUTE_{kind.upper()}", os.environ.get("SYLVIE_ROUTE_DEFAULT", ""))
        preferred = [self.providers[n.strip()] for n in route.split(",") if n.strip() in self.providers]
        ordered = preferred + [p for p in self.providers.values() if p not in preferred]
        now = time.time()
        healthy = [p for p in ordered if self._breaker.get(p.name, (0, 0))[1] <= now]
        return healthy or ordered

    def chat(self, messages: list[dict], kind: str = "general", max_tokens: int = 2048) -> ChatResult:
        if not self.providers:
            raise NoProviderAvailable("No model provider configured. Set an API key and SYLVIE_MODEL_* in .env")
        if self.daily_budget and self.metrics and self.metrics.total("llm.cost", 86400) >= self.daily_budget:
            raise NoProviderAvailable("Daily LLM budget reached")
        errors = []
        for provider in self.order(kind):
            for attempt in range(self.retries + 1):
                try:
                    with self._slots:
                        result = provider.chat(messages, max_tokens)
                    self._success(result)
                    return result
                except (HttpError, KeyError, ValueError, TimeoutError) as exc:
                    errors.append(f"{provider.name}: {exc}")
                    if isinstance(exc, HttpError) and exc.retryable and attempt < self.retries:
                        self.sleep(min(exc.retry_after or 2 ** attempt, 30))
                        continue
                    break
            self._failure(provider.name)
        raise NoProviderAvailable("All providers failed: " + " | ".join(errors[-4:]))

    def second_opinion(self, messages: list[dict], kind: str = "general") -> ChatResult:
        """Ask up to two different models, then let a judge verify and synthesise (not vote)."""
        candidates = []
        for provider in self.order(kind)[:2]:
            try:
                candidates.append(provider.chat(messages))
                self._success(candidates[-1])
            except (HttpError, KeyError, ValueError):
                self._failure(provider.name)
        if len(candidates) < 2:
            return candidates[0] if candidates else self.chat(messages, kind)
        question = messages[-1]["content"]
        answers = "\n\n".join(f"### Answer {i + 1}\n{c.text}" for i, c in enumerate(candidates))
        judge = [{"role": "system", "content": "You are an independent reviewer. Check evidence, logic and "
                  "correctness of each answer. Do not vote. Produce one corrected answer and state disagreements."},
                 {"role": "user", "content": f"Question:\n{question}\n\n{answers}"}]
        return self.chat(judge, "review")

    def embed(self, texts: list[str]) -> list[list[float]] | None:
        for p in self.providers.values():
            if p.supports_embeddings:
                try:
                    return p.embed(texts)
                except (HttpError, KeyError, ValueError):
                    self._failure(p.name)
        return None

    def transcribe(self, audio: bytes, filename: str, response_format: str = "json") -> str | dict:
        for p in self.providers.values():
            if getattr(p, "transcribe_model", "") and hasattr(p, "transcribe"):
                return p.transcribe(audio, filename, response_format)
        raise NoProviderAvailable("Speech-to-text needs OPENAI_API_KEY and SYLVIE_TRANSCRIBE_MODEL")

    def speech(self, text: str, voice: str | None = None, fmt: str = "mp3") -> bytes:
        for p in self.providers.values():
            if p.supports_speech and hasattr(p, "speech"):
                return p.speech(text, voice or "alloy", fmt)
        raise NoProviderAvailable("Text-to-speech needs OPENAI_API_KEY and SYLVIE_TTS_MODEL")

    def image(self, prompt: str, size: str = "1024x1024") -> bytes:
        for p in self.providers.values():
            if p.supports_images and hasattr(p, "image"):
                return p.image(prompt, size)
        raise NoProviderAvailable("Image generation needs OPENAI_API_KEY and SYLVIE_IMAGE_MODEL")

    def describe_image(self, image: bytes, mime: str, question: str = "") -> ChatResult:
        """Vision: one multimodal chat call with an inline image (data URL)."""
        url = f"data:{mime};base64," + base64.b64encode(image).decode()
        message = {"role": "user", "content": [
            {"type": "text", "text": question or "Describe this image precisely and honestly."},
            {"type": "image_url", "image_url": {"url": url}}]}
        errors: list[str] = []
        for p in self.order("general"):
            if not getattr(p, "supports_images", False):
                continue
            try:
                result = p.chat([message], 1024)
                self._success(result)
                return result
            except (HttpError, KeyError, ValueError) as exc:
                errors.append(f"{p.name}: {exc}")
                self._failure(p.name)
        raise NoProviderAvailable("no vision-capable provider available: " + " | ".join(errors[-3:]))

    def status(self) -> list[dict]:
        now = time.time()
        return [{"provider": n, "model": p.model, "healthy": self._breaker.get(n, (0, 0))[1] <= now,
                 "failures": self._breaker.get(n, (0, 0))[0]} for n, p in self.providers.items()]

    def _success(self, r: ChatResult) -> None:
        self._breaker.pop(r.provider, None)
        if self.metrics:
            price = self.prices.get(r.model, [0, 0])
            self.metrics.record("llm.latency", r.latency, r.provider)
            self.metrics.record("llm.tokens", r.input_tokens + r.output_tokens, r.provider)
            self.metrics.record("llm.cost", (r.input_tokens * price[0] + r.output_tokens * price[1]) / 1e6, r.provider)

    def _failure(self, name: str) -> None:
        failures = self._breaker.get(name, (0, 0))[0] + 1
        self._breaker[name] = (failures, time.time() + 60 if failures >= 3 else 0)
        if self.metrics:
            self.metrics.record("llm.failure", 1, name)
