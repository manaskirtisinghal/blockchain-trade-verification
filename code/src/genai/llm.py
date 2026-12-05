"""LLM access through OpenAI or Ollama, with deterministic offline fallback.

The client implements the ``generate(system_prompt, user_prompt) -> str``
protocol used by ``extraction.field_extractor`` so the same object serves
field extraction fallback, discrepancy explanations and dispute assistance.
"""

from __future__ import annotations

import json
import logging
import math
import os
from typing import Any, Protocol

import httpx

logger = logging.getLogger(__name__)

_PLACEHOLDER_PREFIXES = ("your-", "sk-placeholder", "replace-with")


class LLMClient(Protocol):
    model: str

    def generate(self, system_prompt: str, user_prompt: str) -> str: ...


class LLMUnavailable(RuntimeError):
    """Raised when the configured model cannot be reached or answers badly."""


def _is_placeholder_key(api_key: str) -> bool:
    cleaned = api_key.strip()
    if not cleaned:
        return True
    lower = cleaned.lower()
    return any(lower.startswith(prefix) for prefix in _PLACEHOLDER_PREFIXES)


class OpenAIClient:
    """Minimal OpenAI /v1/chat/completions client requesting JSON output."""

    def __init__(
        self,
        api_key: str,
        model: str = "gpt-4o-mini",
        base_url: str = "https://api.openai.com/v1",
        timeout_seconds: float = 60.0,
        transport: httpx.BaseTransport | None = None,
    ):
        self.api_key = api_key.strip()
        self.model = model
        self.base_url = base_url.rstrip("/")
        self._client = httpx.Client(timeout=timeout_seconds, transport=transport)

    @classmethod
    def from_environment(cls) -> "OpenAIClient":
        timeout = float(os.getenv("LLM_TIMEOUT_SECONDS", "60"))
        if not math.isfinite(timeout) or timeout <= 0:
            raise ValueError("LLM_TIMEOUT_SECONDS must be positive")
        return cls(
            api_key=os.getenv("OPENAI_API_KEY", ""),
            model=os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
            base_url=os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1"),
            timeout_seconds=timeout,
        )

    def available(self) -> bool:
        return not _is_placeholder_key(self.api_key)

    def generate(self, system_prompt: str, user_prompt: str, schema: dict[str, Any] | None = None) -> str:
        if not self.available():
            raise LLMUnavailable("OPENAI_API_KEY not configured")
        response_format: dict[str, Any] = {"type": "json_object"}
        if schema is not None:
            response_format = {
                "type": "json_schema",
                "json_schema": {"name": "tradechain_output", "schema": schema, "strict": False},
            }
        try:
            response = self._client.post(
                f"{self.base_url}/chat/completions",
                headers={
                    "Authorization": f"Bearer {self.api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": self.model,
                    "temperature": 0,
                    "response_format": response_format,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            response.raise_for_status()
            content = response.json()["choices"][0]["message"]["content"]
        except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as exc:
            # Never log prompts, responses, or API keys.
            raise LLMUnavailable(type(exc).__name__) from exc
        if not isinstance(content, str) or not content.strip():
            raise LLMUnavailable("empty response")
        return content


class OllamaClient:
    """Minimal Ollama /api/chat client requesting JSON output at temperature 0."""

    def __init__(self, base_url: str, model: str, timeout_seconds: float = 60.0,
                 transport: httpx.BaseTransport | None = None):
        self.base_url = base_url.rstrip("/")
        self.model = model
        self._client = httpx.Client(timeout=timeout_seconds, transport=transport)

    @classmethod
    def from_environment(cls) -> "OllamaClient | OpenAIClient | None":
        """Build the configured LLM client from env; LLM_PROVIDER=none disables it."""
        provider = os.getenv("LLM_PROVIDER", "ollama").strip().lower()
        if provider in {"none", "off", "disabled"}:
            return None
        if provider == "openai":
            return OpenAIClient.from_environment()
        timeout = float(os.getenv("LLM_TIMEOUT_SECONDS", "180"))
        if not math.isfinite(timeout) or timeout <= 0:
            raise ValueError("LLM_TIMEOUT_SECONDS must be positive")
        return cls(
            os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434"),
            os.getenv("OLLAMA_MODEL", "qwen3:4b"),
            timeout,
        )

    def available(self) -> bool:
        try:
            response = self._client.get(self.base_url + "/api/tags", timeout=3)
            response.raise_for_status()
            names = {m.get("name") for m in response.json().get("models", [])}
            return self.model in names or f"{self.model}:latest" in names
        except (httpx.HTTPError, ValueError):
            return False

    def generate(self, system_prompt: str, user_prompt: str, schema: dict[str, Any] | None = None) -> str:
        """Chat completion. With ``schema`` Ollama constrains decoding to that
        JSON schema (structured outputs); otherwise to any JSON object."""
        try:
            response = self._client.post(
                self.base_url + "/api/chat",
                json={
                    "model": self.model,
                    "stream": False,
                    "format": schema or "json",
                    "think": False,
                    "options": {"temperature": 0, "seed": 7},
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            response.raise_for_status()
            content = response.json()["message"]["content"]
        except (httpx.HTTPError, KeyError, TypeError, ValueError) as exc:
            # Never log prompts or responses: they contain trade data.
            raise LLMUnavailable(type(exc).__name__) from exc
        if not isinstance(content, str) or not content.strip():
            raise LLMUnavailable("empty response")
        return content


def generate_json(client: LLMClient, system_prompt: str, user_prompt: str,
                  schema: dict[str, Any] | None = None) -> dict[str, Any]:
    """Call the model and parse a JSON object, raising LLMUnavailable otherwise.
    ``schema`` is forwarded only to clients that accept it."""
    raw = (client.generate(system_prompt, user_prompt, schema=schema) if schema is not None
           else client.generate(system_prompt, user_prompt))
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise LLMUnavailable("invalid JSON") from exc
    if not isinstance(parsed, dict):
        raise LLMUnavailable("JSON object expected")
    return parsed
