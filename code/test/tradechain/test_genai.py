"""Ollama client, AI assessment separation and dispute assistant (offline, mocked)."""

import json

import httpx
import pytest

from genai import assessment, dispute_assistant
from genai.llm import LLMUnavailable, OllamaClient, generate_json

RESULT = {
    "recommended_decision": "DISPUTE",
    "checks": [
        {"rule_id": "AMT-001", "outcome": "FAIL", "field": "commercial_invoice.total_amount",
         "discrepancy_code": "AMOUNT_EXCEEDS_TOLERANCE", "expected": 1050.0, "actual": 1050.01,
         "explanation": "Invoice exceeds the cap."},
        {"rule_id": "CUR-001", "outcome": "PASS", "field": "commercial_invoice.currency"},
    ],
    "evidence": [{"field": "commercial_invoice.total_amount", "quote": "TOTAL EUR 1,050.01"}],
}
DOCUMENTS = [{"extraction": {"fields": {"total_amount": {"confidence": 0.9}, "_meta": {"confidence": 0}}}}]
LC = {"lc_number": "TC1", "currency": "EUR", "amount": 1000}


class FakeLLM:
    model = "fake"

    def __init__(self, payload):
        self.payload = payload
        self.calls = []

    def generate(self, system_prompt, user_prompt, schema=None):
        self.calls.append((system_prompt, user_prompt, schema))
        if isinstance(self.payload, Exception):
            raise self.payload
        return self.payload if isinstance(self.payload, str) else json.dumps(self.payload)


def test_ollama_client_sends_schema_and_parses_content():
    seen = {}

    def handler(request):
        seen.update(json.loads(request.content))
        return httpx.Response(200, json={"message": {"content": '{"ok": true}'}})

    client = OllamaClient("http://ollama", "m", transport=httpx.MockTransport(handler))
    assert generate_json(client, "sys", "user", schema={"type": "object"}) == {"ok": True}
    assert seen["format"] == {"type": "object"}
    assert seen["options"]["temperature"] == 0 and seen["think"] is False and seen["stream"] is False


def test_ollama_client_defaults_to_json_mode_and_maps_errors():
    client = OllamaClient("http://ollama", "m", transport=httpx.MockTransport(lambda r: httpx.Response(500)))
    with pytest.raises(LLMUnavailable):
        client.generate("s", "u")
    ok = OllamaClient("http://ollama", "m", transport=httpx.MockTransport(
        lambda r: httpx.Response(200, json={"message": {"content": "[1]"}})))
    with pytest.raises(LLMUnavailable, match="JSON object expected"):
        generate_json(ok, "s", "u")


def test_ollama_availability_checks_model_list():
    transport = httpx.MockTransport(lambda r: httpx.Response(200, json={"models": [{"name": "qwen3:4b"}]}))
    assert OllamaClient("http://o", "qwen3:4b", transport=transport).available()
    assert not OllamaClient("http://o", "llama3", transport=transport).available()


def test_llm_provider_none_disables_client(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "none")
    assert OllamaClient.from_environment() is None


def test_assessment_without_llm_uses_labelled_templates():
    out = assessment.explain(RESULT, DOCUMENTS, LC, None)
    assert out["generated_by"] == "deterministic-template"
    assert [e["key"] for e in out["explanations"]] == ["AMOUNT_EXCEEDS_TOLERANCE"]
    assert out["confidence"] == 0.9
    assert out["fallback_reason"] == "LLM disabled"


def test_assessment_uses_llm_but_cannot_invent_findings_or_overstate_confidence():
    llm = FakeLLM({"summary": "Invoice is 1 cent over the cap.", "confidence": 0.99, "explanations": [
        {"key": "AMOUNT_EXCEEDS_TOLERANCE", "explanation": "Over by EUR 0.01.", "next_step": "Reissue."},
        {"key": "MADE_UP_CODE", "explanation": "Invented.", "next_step": "x"}]})
    out = assessment.explain(RESULT, DOCUMENTS, LC, llm)
    assert out["generated_by"] == "llm" and out["model"] == "fake"
    assert [e["key"] for e in out["explanations"]] == ["AMOUNT_EXCEEDS_TOLERANCE"]
    assert out["explanations"][0]["explanation"] == "Over by EUR 0.01."
    assert out["confidence"] == 0.9 and out["model_reported_confidence"] == 0.99
    # Only failing/review facts (with evidence) reach the model, under a schema.
    _, user_prompt, schema = llm.calls[0]
    assert "TOTAL EUR 1,050.01" in user_prompt and "CUR-001" not in user_prompt
    assert schema is assessment.ASSESSMENT_SCHEMA


@pytest.mark.parametrize("payload", [
    "not json", {"summary": "", "confidence": 0.5, "explanations": []},
    {"summary": "ok", "confidence": 2, "explanations": []}, LLMUnavailable("ReadTimeout")])
def test_assessment_falls_back_on_bad_model_output(payload):
    out = assessment.explain(RESULT, DOCUMENTS, LC, FakeLLM(payload))
    assert out["generated_by"] == "deterministic-template"
    assert out["fallback_reason"].startswith("LLM unavailable")


REPORT = {"lc_id": "TC1", "submission_version": 1, "discrepancy_codes": ["AMOUNT_EXCEEDS_TOLERANCE"],
          "deterministic_checks": [{"discrepancy_code": "AMOUNT_EXCEEDS_TOLERANCE", "field": "total_amount",
                                    "expected": {"maximum": 1050.0}, "actual": 1050.01}]}


def test_dispute_options_follow_policy_with_suggested_value():
    options = dispute_assistant.resolution_options(REPORT)
    assert options[0]["path"] == dispute_assistant.RESUBMIT
    assert options[0]["suggested_value"] == {"maximum_invoice_total": 1050.0}
    assert any("submitDocuments" in step for step in options[0]["onchain_steps"])


def test_dispute_assist_paths():
    assert dispute_assistant.assist({**REPORT, "discrepancy_codes": []}, None)["recommended_path"] == \
        "NO_DISCREPANCIES"
    assert dispute_assistant.assist(REPORT, None)["recommended_path"] == dispute_assistant.RESUBMIT
    expired = dispute_assistant.assist({**REPORT, "discrepancy_codes": ["PRESENTED_AFTER_EXPIRY"]}, None)
    assert expired["recommended_path"] == dispute_assistant.NOT_CURABLE


def test_dispute_assist_ai_plan_is_validated_and_separate():
    good = dispute_assistant.assist(REPORT, FakeLLM({"plan": "Exporter reissues invoice.", "steps": ["a"],
                                                     "confidence": 0.8}))
    assert good["generated_by"] == "deterministic-policy+llm" and good["ai_plan"]["steps"] == ["a"]
    assert good["options"] == dispute_assistant.resolution_options(REPORT)
    bad = dispute_assistant.assist(REPORT, FakeLLM({"plan": "x", "steps": "nope", "confidence": 0.8}))
    assert bad["ai_plan"] is None and "fallback_reason" in bad
