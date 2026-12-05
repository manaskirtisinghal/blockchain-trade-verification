"""AI-assisted dispute resolution.

For each discrepancy in a disputed presentation, a deterministic policy table
states who can cure it and how, mapped to the actual on-chain operations
(resubmit corrected documents, or a two-party consented amendment limited to
the terms the contract allows). The LLM only adds a narrative resolution plan
on top; it cannot add options the contract does not support.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from genai.llm import LLMClient, LLMUnavailable, generate_json

logger = logging.getLogger(__name__)

RESUBMIT = "RESUBMIT_CORRECTED_DOCUMENTS"
AMEND = "CONSENTED_AMENDMENT"
NOT_CURABLE = "NOT_CURABLE"

# code -> (path, responsible party, document or amendment field, guidance)
POLICY: dict[str, tuple[str, str, str, str]] = {
    "AMOUNT_EXCEEDS_TOLERANCE": (RESUBMIT, "EXPORTER", "commercial_invoice",
                                 "Issue a corrected invoice whose total does not exceed the LC claim cap. "
                                 "The LC amount itself cannot be amended in this prototype."),
    "INVOICE_TOTAL_MISMATCH": (RESUBMIT, "EXPORTER", "commercial_invoice",
                               "Correct the invoice arithmetic (subtotal = quantity x unit price; total = subtotal + adjustment)."),
    "CURRENCY_MISMATCH": (RESUBMIT, "EXPORTER", "commercial_invoice",
                          "Re-issue the invoice in the LC currency; FX conversion is not accepted."),
    "BENEFICIARY_MISMATCH": (RESUBMIT, "EXPORTER", "affected document",
                             "Re-issue the document naming the LC beneficiary exactly."),
    "APPLICANT_MISMATCH": (RESUBMIT, "EXPORTER", "affected document",
                           "Re-issue the document naming the LC applicant exactly as buyer/consignee."),
    "LC_REFERENCE_MISMATCH": (RESUBMIT, "EXPORTER", "affected document", "Re-issue the document quoting the LC number."),
    "MISSING_REQUIRED_DOCUMENT": (RESUBMIT, "EXPORTER", "missing document",
                                  "Present the missing required document with the full set."),
    "INSUFFICIENT_BL_ORIGINALS": (RESUBMIT, "EXPORTER", "bill_of_lading",
                                  "Obtain a bill of lading showing the required number of originals from the carrier."),
    "COUNTRY_OF_ORIGIN_MISMATCH": (RESUBMIT, "EXPORTER", "certificate_of_origin",
                                   "If the certificate is wrong, present a corrected certificate; if the goods truly "
                                   "originate elsewhere, the presentation cannot comply."),
    "QUANTITY_OUTSIDE_TOLERANCE": (RESUBMIT, "EXPORTER", "commercial_invoice",
                                   "Present documents for a quantity within tolerance, or the applicant may refuse."),
    "LATE_SHIPMENT": (AMEND, "IMPORTER+EXPORTER", "newLatestShipmentDate",
                      "Both trade parties may consent to extend the latest shipment date; the issuing bank executes it."),
    "LATE_PRESENTATION": (AMEND, "IMPORTER+EXPORTER", "newPresentationDays",
                          "Both trade parties may consent to a longer presentation period."),
    "GOODS_DESCRIPTION_MISMATCH": (AMEND, "IMPORTER+EXPORTER", "newAcceptedAlias",
                                   "If the goods are what the importer ordered, both parties may add the printed "
                                   "description as an accepted alias; otherwise re-issue the documents."),
    "PORT_OF_LOADING_MISMATCH": (AMEND, "IMPORTER+EXPORTER", "newPortOfLoading",
                                 "Both parties may amend the port of loading to the actual port."),
    "PORT_OF_DISCHARGE_MISMATCH": (AMEND, "IMPORTER+EXPORTER", "newPortOfDischarge",
                                   "Both parties may amend the port of discharge to the actual port."),
    "PARTIAL_SHIPMENT_NOT_ALLOWED": (AMEND, "IMPORTER+EXPORTER", "newPartialShipmentsAllowed",
                                     "Both parties may amend the LC to allow partial shipments."),
    "PRESENTED_AFTER_EXPIRY": (NOT_CURABLE, "ISSUING_BANK", "expiry",
                               "Expiry cannot be amended; the LC can only expire and refund escrow to the importer."),
    "LOW_DOCUMENT_QUALITY": (RESUBMIT, "EXPORTER", "affected document",
                             "Re-scan the document at a readable resolution (at least 900 x 1200 px)."),
    "DUPLICATE_DOCUMENT": (RESUBMIT, "EXPORTER", "document set",
                           "Remove the duplicate document from the presentation."),
}

SYSTEM_PROMPT = """You help resolve a disputed letter-of-credit presentation.
You receive the bank's disputed findings and the ONLY resolution options the
smart contract supports for each. Write a short, practical resolution plan:
which party acts first, what each must do, and in which order. Do not invent
options, values or legal advice, and do not approve or release payment.
Return JSON only: {"plan": "...", "steps": ["...", "..."], "confidence": <0..1>}"""

PLAN_SCHEMA = {
    "type": "object",
    "properties": {
        "plan": {"type": "string"},
        "steps": {"type": "array", "items": {"type": "string"}, "maxItems": 10},
        "confidence": {"type": "number", "minimum": 0, "maximum": 1},
    },
    "required": ["plan", "steps", "confidence"],
}


def _suggested_value(code: str, check: dict[str, Any] | None) -> Any:
    if not check:
        return None
    if code in {"LATE_SHIPMENT", "PORT_OF_LOADING_MISMATCH", "PORT_OF_DISCHARGE_MISMATCH",
                "GOODS_DESCRIPTION_MISMATCH"}:
        return check.get("actual")
    if code == "AMOUNT_EXCEEDS_TOLERANCE":
        expected = check.get("expected")
        return {"maximum_invoice_total": expected.get("maximum") if isinstance(expected, dict) else expected}
    return None


def resolution_options(report: dict[str, Any]) -> list[dict[str, Any]]:
    checks = report.get("deterministic_checks") or report.get("checks") or []
    by_code = {c.get("discrepancy_code"): c for c in checks if c.get("discrepancy_code")}
    options = []
    for code in report.get("discrepancy_codes", []):
        path, party, target, guidance = POLICY.get(code, (RESUBMIT, "EXPORTER", "affected document",
                                                          "Correct the affected document and resubmit."))
        check = by_code.get(code)
        options.append({
            "discrepancy_code": code,
            "path": path,
            "responsible_party": party,
            "target": target,
            "guidance": guidance,
            "evidence": {"field": check.get("field"), "expected": check.get("expected"),
                         "actual": check.get("actual")} if check else None,
            "suggested_value": _suggested_value(code, check),
            "onchain_steps": {
                RESUBMIT: ["exporter: submitDocuments (new version; old verification is invalidated)",
                           "issuing bank: beginReview", "verifier: recordVerification"],
                AMEND: ["any party: proposeAmendment", "importer + exporter: consentAmendment",
                        "issuing bank: executeAmendment", "exporter: submitDocuments",
                        "issuing bank: beginReview", "verifier: recordVerification"],
                NOT_CURABLE: ["importer or issuing bank: expireLC after expiry (refunds escrow)"],
            }[path],
        })
    return options


def assist(report: dict[str, Any], llm: LLMClient | None) -> dict[str, Any]:
    options = resolution_options(report)
    paths = {o["path"] for o in options}
    if not options:
        recommended = "NO_DISCREPANCIES"
    elif NOT_CURABLE in paths:
        recommended = NOT_CURABLE
    elif paths == {AMEND}:
        recommended = AMEND
    elif AMEND in paths:
        recommended = AMEND + "+" + RESUBMIT
    else:
        recommended = RESUBMIT
    out: dict[str, Any] = {
        "lc_id": report.get("lc_id"),
        "submission_version": report.get("submission_version"),
        "options": options,
        "recommended_path": recommended,
        "ai_plan": None,
        "generated_by": "deterministic-policy",
        "separation": "Options come from the contract's supported operations; the AI plan is narrative only.",
    }
    if llm is None or not options:
        return out
    try:
        raw = generate_json(llm, SYSTEM_PROMPT,
                            "Write the resolution plan for these disputed findings:\n"
                            + json.dumps({"options": options}, default=str, ensure_ascii=False),
                            schema=PLAN_SCHEMA)
        plan, steps, confidence = raw.get("plan"), raw.get("steps", []), raw.get("confidence")
        if not isinstance(plan, str) or not plan.strip() or not isinstance(steps, list):
            raise LLMUnavailable("invalid plan")
        if not isinstance(confidence, (int, float)) or isinstance(confidence, bool) or not 0 <= confidence <= 1:
            raise LLMUnavailable("invalid confidence")
        out["ai_plan"] = {"plan": plan.strip()[:3000], "steps": [str(s)[:500] for s in steps[:10]],
                          "confidence": float(confidence), "model": getattr(llm, "model", None)}
        out["generated_by"] = "deterministic-policy+llm"
    except LLMUnavailable as exc:
        logger.warning("dispute assistant fell back to policy only: %s", exc)
        out["fallback_reason"] = f"LLM unavailable ({exc})"
    return out
