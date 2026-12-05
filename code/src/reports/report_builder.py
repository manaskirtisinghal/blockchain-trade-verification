import uuid

from reports.report_hash import hash_report


RULE_VERSION = "1.0.0"


def _document_sort_key(document):
    return (
        document.get("document_type", ""),
        document.get("document_id", ""),
        document.get("file_name", ""),
    )


def _internal_checks(official_result):
    evidence = official_result.get("evidence") or []
    checks = []
    for check in official_result.get("checks", []):
        matching = [
            item
            for item in evidence
            if item.get("field") == check.get("field")
            or check.get("field", "").endswith("." + item.get("field", ""))
        ]
        enriched = dict(check)
        enriched["source_document"] = (
            matching[0].get("document_id") if matching else None
        )
        enriched["page"] = matching[0].get("page") if matching else None
        enriched["evidence"] = [
            item.get("quote") for item in matching if item.get("quote") is not None
        ]
        checks.append(enriched)
    return checks


def _human_review(recommendation, checks):
    if recommendation == "DISPUTE":
        return {
            "required": True,
            "status": "PENDING",
            "review_mode": "DETAILED_DOCUMENT_REVIEW",
            "instruction": (
                "Review each failed or review check against its source document "
                "and evidence before recording a final bank decision."
            ),
            "checks_to_review": [
                check
                for check in checks
                if check.get("outcome") in {"FAIL", "REVIEW"}
            ],
            "final_decision": None,
        }
    return {
        "required": True,
        "status": "PENDING",
        "review_mode": "YES_NO_CONFIRMATION",
        "question": "Do you confirm the system's non-dispute recommendation?",
        "response_options": ["YES", "NO"],
        "response": None,
    }


def build_internal_report(
    case_input,
    official_result,
    verification_id=None,
):
    lc = case_input.get("lc", {})
    documents = sorted(case_input.get("documents", []), key=_document_sort_key)
    recommendation = official_result.get("recommended_decision")
    overall_status = {
        "APPROVE": "PASS",
        "DISPUTE": "FAIL",
        "MANUAL_REVIEW": "REVIEW_REQUIRED",
    }[recommendation]

    deterministic_checks = _internal_checks(official_result)
    return {
        "lc_id": lc.get("lc_number"),
        "verification_id": (
            verification_id
            if verification_id is not None
            else str(uuid.uuid4())
        ),
        "terms_version": case_input.get("terms_version"),
        "document_version": case_input.get("document_version"),
        "terms_hash": hash_report(lc),
        "document_bundle_hash": hash_report(documents),
        "rule_version": RULE_VERSION,
        "overall_status": overall_status,
        "deterministic_checks": deterministic_checks,
        "discrepancy_codes": official_result.get("discrepancy_codes", []),
        "extracted_fields": official_result.get("extracted_fields", {}),
        "evidence": official_result.get("evidence", []),
        "ai_assessment": official_result.get("ai_assessment"),
        "human_review": _human_review(recommendation, deterministic_checks),
        "requires_bank_approval": True,
    }
