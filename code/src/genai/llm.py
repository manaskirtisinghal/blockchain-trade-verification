"""Local LLM access through Ollama (offline, open-source models).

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


class LLMClient(Protocol):
    model: str

    def generate(self, system_prompt: str, user_prompt: str) -> str: ...


class LLMUnavailable(RuntimeError):
    """Raised when the configured model cannot be reached or answers badly."""


class OllamaClient:
    """Minimal Ollama /api/chat client requesting JSON output at temperature 0."""

    def __init__(self, base_url: str, model: str, timeout_seconds: float = 60.0,
                 transport: httpx.BaseTransport | None = None):
        self.base_url = base_url.rstrip("/")
        self.model = model
        self._client = httpx.Client(timeout=timeout_seconds, transport=transport)

    @classmethod
    def from_environment(cls) -> "OllamaClient | None":
        """Build the client from env; LLM_PROVIDER=none disables the LLM."""
        if os.getenv("LLM_PROVIDER", "ollama").strip().lower() in {"none", "off", "disabled"}:
            return None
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
