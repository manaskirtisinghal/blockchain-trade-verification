"""AI discrepancy explanations, kept strictly separate from rule results.

The model receives only the deterministic findings (rule, field, expected,
actual, evidence quote) and writes reviewer-facing explanations. Its output
is validated and can never change a check, a discrepancy code or the
recommendation. Without a reachable model, deterministic templates are used
and labelled as such, so the service stays usable offline.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from genai.llm import LLMClient, LLMUnavailable, generate_json

logger = logging.getLogger(__name__)
PROMPT_VERSION = "assessment-v1"

TEMPLATES = {
    "AMOUNT_EXCEEDS_TOLERANCE": "The invoice claims more than the LC amount plus its tolerance.",
    "CURRENCY_MISMATCH": "The invoice currency differs from the LC currency; no FX conversion is allowed.",
    "LATE_SHIPMENT": "The bill of lading shows shipment after the LC's latest shipment date.",
    "QUANTITY_OUTSIDE_TOLERANCE": "The shipped quantity is outside the LC quantity tolerance.",
    "GOODS_DESCRIPTION_MISMATCH": "The goods description matches neither the LC description nor an accepted alias.",
    "PORT_OF_LOADING_MISMATCH": "The port of loading differs from the LC.",
    "PORT_OF_DISCHARGE_MISMATCH": "The port of discharge differs from the LC.",
    "MISSING_REQUIRED_DOCUMENT": "A document required by the LC was not presented.",
    "BENEFICIARY_MISMATCH": "A seller, shipper or exporter name differs from the LC beneficiary.",
    "APPLICANT_MISMATCH": "A buyer or consignee name differs from the LC applicant.",
    "INSUFFICIENT_BL_ORIGINALS": "Fewer original bills of lading were issued than the LC requires.",
    "COUNTRY_OF_ORIGIN_MISMATCH": "The certified country of origin differs from the LC.",
    "LATE_PRESENTATION": "Documents were presented after the allowed period following shipment.",
    "PRESENTED_AFTER_EXPIRY": "Documents were presented after the LC expired.",
    "PARTIAL_SHIPMENT_NOT_ALLOWED": "A partial shipment was made although the LC prohibits it.",
    "LC_REFERENCE_MISMATCH": "A document quotes a different LC number.",
    "INVOICE_TOTAL_MISMATCH": "The invoice arithmetic does not reconcile (quantity x unit price + adjustment).",
    "LOW_DOCUMENT_QUALITY": "An image is below the quality threshold, so a person must read it.",
    "DUPLICATE_DOCUMENT": "The same document identifier was presented more than once.",
}

SYSTEM_PROMPT = """You assist a trade-finance bank reviewer.
You receive deterministic rule findings about a letter-of-credit presentation.
Explain each finding in plain business language for the reviewer: what differs,
why it matters under the LC, and what evidence shows it. Use ONLY the facts
given; never invent values, never change or second-guess a rule outcome, and
never recommend releasing funds. The rule engine and the bank decide; you explain.
Return JSON only: {"summary": "...", "explanations": [{"key": "<finding key>",
"explanation": "...", "next_step": "..."}], "confidence": <0..1>}
"confidence" is how sure you are that your explanations are faithful to the facts."""

ASSESSMENT_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "explanations": {"type": "array", "items": {
            "type": "object",
            "properties": {"key": {"type": "string"}, "explanation": {"type": "string"},
                           "next_step": {"type": "string"}},
            "required": ["key", "explanation", "next_step"]}},
        "confidence": {"type": "number", "minimum": 0, "maximum": 1},
    },
    "required": ["summary", "explanations", "confidence"],
}


def findings_from_result(result: dict[str, Any]) -> list[dict[str, Any]]:
    """Failed / review checks as compact facts (with evidence quotes)."""
    evidence = result.get("evidence") or []
    facts = []
    for check in result.get("checks", []):
        if check.get("outcome") not in {"FAIL", "REVIEW"}:
            continue
        field = check.get("field", "")
        quotes = [e["quote"] for e in evidence if e.get("field") == field][:2]
        facts.append({
            "key": check.get("discrepancy_code") or check.get("rule_id"),
            "rule_id": check.get("rule_id"),
            "outcome": check.get("outcome"),
            "field": field,
            "expected": check.get("expected"),
            "actual": check.get("actual"),
            "rule_explanation": check.get("explanation"),
            "evidence": quotes,
        })
    return facts


def _mean_extraction_confidence(documents: list[dict[str, Any]]) -> float:
    values = [float(item.get("confidence", 0)) for doc in documents
              for name, item in doc.get("extraction", {}).get("fields", {}).items() if not name.startswith("_")]
    return round(sum(values) / len(values), 3) if values else 0.0


def _template(result: dict[str, Any], facts: list[dict[str, Any]], extraction_conf: float) -> dict[str, Any]:
    decision = result.get("recommended_decision")
    explanations = [{
        "key": f["key"],
        "explanation": TEMPLATES.get(f["key"], f.get("rule_explanation") or "Requires review."),
        "next_step": "Compare the cited document evidence with the LC term before deciding.",
    } for f in facts]
    if not facts:
        summary = "All deterministic checks passed; the presentation appears to comply with the LC terms."
    else:
        summary = (f"Recommendation {decision}: {len(facts)} finding(s) — "
                   + "; ".join(sorted({str(f['key']) for f in facts})) + ".")
    return {"summary": summary, "explanations": explanations, "confidence": extraction_conf,
            "generated_by": "deterministic-template", "model": None}


def explain(result: dict[str, Any], documents: list[dict[str, Any]], lc: dict[str, Any],
            llm: LLMClient | None) -> dict[str, Any]:
    facts = findings_from_result(result)
    extraction_conf = _mean_extraction_confidence(documents)
    base = _template(result, facts, extraction_conf)
    out: dict[str, Any] = {**base, "prompt_version": PROMPT_VERSION, "extraction_confidence": extraction_conf,
                           "separation": "Narrative only. Checks, discrepancy codes and the recommendation come "
                                         "from deterministic rules; the issuing bank records the decision."}
    if llm is None:
        out["fallback_reason"] = "LLM disabled"
        return out
    user_prompt = "Explain these findings for the reviewer:\n" + json.dumps({
        "lc": {k: lc.get(k) for k in ("lc_number", "currency", "amount", "amount_tolerance_pct",
                                      "latest_shipment_date", "expiry_date", "presentation_days")},
        "recommended_decision": result.get("recommended_decision"),
        "findings": facts,
    }, ensure_ascii=False, default=str)
    try:
        raw = generate_json(llm, SYSTEM_PROMPT, user_prompt, schema=ASSESSMENT_SCHEMA)
        summary = raw.get("summary")
        confidence = raw.get("confidence")
        items = raw.get("explanations", [])
        if not isinstance(summary, str) or not summary.strip() or len(summary) > 2000:
            raise LLMUnavailable("invalid summary")
        if not isinstance(confidence, (int, float)) or isinstance(confidence, bool) or not 0 <= confidence <= 1:
            raise LLMUnavailable("invalid confidence")
        if not isinstance(items, list):
            raise LLMUnavailable("invalid explanations")
        allowed = {str(f["key"]) for f in facts}
        by_key = {}
        for item in items:
            # Only explanations of real findings are kept; invented keys are dropped.
            if isinstance(item, dict) and str(item.get("key")) in allowed and isinstance(item.get("explanation"), str):
                by_key[str(item["key"])] = {"key": str(item["key"]), "explanation": item["explanation"][:1500],
                                            "next_step": str(item.get("next_step", ""))[:500]}
        explanations = [by_key.get(e["key"], e) for e in base["explanations"]]
        out.update({
            "summary": summary.strip(),
            "explanations": explanations,
            # AI confidence cannot exceed the confidence of the extracted evidence it explains.
            "confidence": round(min(float(confidence), extraction_conf or float(confidence)), 3),
            "model_reported_confidence": float(confidence),
            "generated_by": "llm",
            "model": getattr(llm, "model", None),
        })
        out.pop("fallback_reason", None)
    except LLMUnavailable as exc:
        logger.warning("AI assessment fell back to templates: %s", exc)
        out["fallback_reason"] = f"LLM unavailable ({exc})"
    return out
