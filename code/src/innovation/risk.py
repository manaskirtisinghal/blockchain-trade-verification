"""Explainable presentation risk score (advisory, 0-100).

Every point added is a named factor with the evidence that triggered it, so a
reviewer can audit the score line by line. The score never changes the
deterministic recommendation or the on-chain outcome; it helps a bank decide
how much attention a presentation deserves.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

BANDS = ((50, "HIGH"), (25, "MEDIUM"), (0, "LOW"))


def _factor(factor_id: str, points: float, explanation: str, evidence: Any = None) -> dict[str, Any]:
    return {"factor": factor_id, "points": round(points, 1), "explanation": explanation, "evidence": evidence}


def score(
    result: dict[str, Any],
    documents: list[dict[str, Any]],
    lc: dict[str, Any],
    presentation_date: str | None,
    *,
    duplicate_check: dict[str, Any] | None = None,
    cross_document: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    factors: list[dict[str, Any]] = []
    checks = result.get("checks", [])

    failed = [c for c in checks if c.get("outcome") == "FAIL" and c.get("severity") == "MAJOR"]
    if failed:
        factors.append(_factor("RULE_FAILURES", min(60, 25 * len(failed)),
                               f"{len(failed)} major deterministic rule(s) failed.",
                               [c.get("discrepancy_code") or c.get("rule_id") for c in failed]))
    review = [c for c in checks if c.get("outcome") == "REVIEW"]
    if review:
        factors.append(_factor("REVIEW_ITEMS", min(30, 10 * len(review)),
                               f"{len(review)} check(s) need manual review.", [c.get("rule_id") for c in review]))

    if duplicate_check and duplicate_check.get("status") == "FLAGGED":
        factors.append(_factor("DUPLICATE_INVOICE", 35, duplicate_check["explanation"],
                               duplicate_check.get("matches")))

    inconsistent = [f for f in cross_document or [] if f.get("status") == "INCONSISTENT"]
    if inconsistent:
        factors.append(_factor("CROSS_DOCUMENT", 8 * len(inconsistent),
                               "Documents disagree with each other.", [f["rule_id"] for f in inconsistent]))

    confidences, ocr_fields, reconciled = [], 0, []
    for doc in documents:
        for name, item in doc.get("extraction", {}).get("fields", {}).items():
            if name.startswith("_"):
                continue
            confidences.append(float(item.get("confidence", 0)))
            if "ocr" in str(item.get("method", "")):
                ocr_fields += 1
            if item.get("ocr_reconciliation"):
                reconciled.append(f"{doc['document_id']}.{name}")
    if confidences:
        mean = sum(confidences) / len(confidences)
        if mean < 0.95:
            factors.append(_factor("EXTRACTION_CONFIDENCE", (0.95 - mean) * 100,
                                   f"Mean field extraction confidence is {mean:.2f}.", round(mean, 3)))
    if ocr_fields:
        factors.append(_factor("OCR_DEPENDENCE", min(10, ocr_fields * 0.5),
                               f"{ocr_fields} field(s) were read by OCR from images rather than a PDF text layer.",
                               ocr_fields))
    if reconciled:
        factors.append(_factor("OCR_RECONCILIATION", 2 * len(reconciled),
                               "Values matched the LC only after folding diacritics the OCR cannot print.",
                               reconciled))

    invoice = result.get("extracted_fields", {}).get("commercial_invoice", {})
    total, amount = invoice.get("total_amount"), lc.get("amount")
    if total is not None and amount:
        cap = (Decimal(str(amount)) * (1 + Decimal(str(lc.get("amount_tolerance_pct", 0))) / 100)).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP)
        utilization = Decimal(str(total)) / cap if cap else Decimal(0)
        if Decimal("0.99") <= utilization <= 1:
            factors.append(_factor("AT_AMOUNT_BOUNDARY", 5,
                                   f"Claim uses {utilization:.2%} of the tolerance cap ({cap}).", str(total)))

    bl = result.get("extracted_fields", {}).get("bill_of_lading", {})
    try:
        shipped = date.fromisoformat(bl["shipped_on_board_date"]) if bl.get("shipped_on_board_date") else None
        latest = date.fromisoformat(lc["latest_shipment_date"]) if lc.get("latest_shipment_date") else None
        presented = date.fromisoformat(presentation_date) if presentation_date else None
    except (ValueError, TypeError, KeyError):
        shipped = latest = presented = None
    if shipped and latest and timedelta(0) <= latest - shipped <= timedelta(days=1):
        factors.append(_factor("SHIPMENT_AT_DEADLINE", 3, "Goods shipped on or one day before the latest date.",
                               str(shipped)))
    if shipped and presented and lc.get("presentation_days") is not None:
        deadline = shipped + timedelta(days=int(lc["presentation_days"]))
        if timedelta(0) <= deadline - presented <= timedelta(days=2):
            factors.append(_factor("PRESENTATION_AT_DEADLINE", 3,
                                   "Documents presented within two days of the presentation deadline.",
                                   str(deadline)))

    total_points = min(100.0, sum(f["points"] for f in factors))
    band = next(label for threshold, label in BANDS if total_points >= threshold)
    return {
        "score": round(total_points, 1),
        "band": band,
        "factors": sorted(factors, key=lambda f: -f["points"]),
        "advisory": True,
        "note": "Advisory only: the score does not change the deterministic recommendation or release funds.",
    }
