"""Unit tests for OpenAIClient placeholder handling, mock transport, and env dispatch."""

from __future__ import annotations

import json
import httpx
import pytest

from genai.llm import LLMUnavailable, OllamaClient, OpenAIClient, generate_json


def test_openai_placeholder_key_is_unavailable():
    client = OpenAIClient(api_key="your-openai-api-key-here", model="gpt-4o-mini")
    assert client.available() is False
    with pytest.raises(LLMUnavailable):
        client.generate("sys", "user")


def test_openai_mock_transport_returns_json():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/chat/completions")
        assert request.headers["Authorization"] == "Bearer sk-real-test-key"
        return httpx.Response(
            200,
            json={
                "choices": [
                    {"message": {"content": json.dumps({"summary": "Clean match", "confidence": 0.95})}}
                ]
            },
        )

    client = OpenAIClient(
        api_key="sk-real-test-key",
        model="gpt-4o-mini",
        transport=httpx.MockTransport(handler),
    )
    assert client.available() is True
    out = generate_json(client, "sys", "user")
    assert out["summary"] == "Clean match"
    assert out["confidence"] == 0.95


def test_from_environment_dispatches_providers(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "none")
    assert OllamaClient.from_environment() is None

    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "your-openai-api-key-here")
    monkeypatch.setenv("OPENAI_MODEL", "gpt-4o-mini")
    oa = OllamaClient.from_environment()
    assert isinstance(oa, OpenAIClient)
    assert oa.model == "gpt-4o-mini"
    assert oa.available() is False
