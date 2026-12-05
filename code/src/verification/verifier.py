from verification.normalizer import values_match
from verification.cross_document import evaluate_cross_document_consistency
from verification.rules import (
    evaluate_amount,
    evaluate_applicant,
    evaluate_beneficiary,
    evaluate_bill_of_lading_originals,
    evaluate_country_of_origin,
    evaluate_currency,
    evaluate_document_quality,
    evaluate_document_integrity,
    evaluate_duplicate_document_ids,
    evaluate_goods_description,
    evaluate_invoice_arithmetic,
    evaluate_lc_references,
    evaluate_port_of_discharge,
    evaluate_port_of_loading,
    evaluate_presentation_deadline,
    evaluate_presentation_expiry,
    evaluate_quantity,
    evaluate_required_documents,
    evaluate_shipment_date,
)


_REQUIRED_FIELDS = {
    "commercial_invoice": (
        "lc_number",
        "seller",
        "buyer",
        "currency",
        "goods_description",
        "quantity",
        "unit",
        "unit_price",
        "subtotal",
        "adjustment_amount",
        "total_amount",
    ),
    "packing_list": (
        "lc_number",
        "exporter",
        "consignee",
        "goods_description",
        "quantity",
        "unit",
        "packages",
    ),
    "bill_of_lading": (
        "lc_number",
        "shipper",
        "consignee",
        "port_of_loading",
        "port_of_discharge",
        "shipped_on_board_date",
        "originals_issued",
        "is_partial",
    ),
    "certificate_of_origin": (
        "lc_number",
        "exporter",
        "country_of_origin",
        "goods_description",
        "quantity",
        "unit",
    ),
}


def _check(rule_id, field, expected, actual, outcome, severity, code, explanation):
    return {
        "rule_id": rule_id,
        "field": field,
        "expected": expected,
        "actual": actual,
        "outcome": outcome,
        "severity": severity,
        "discrepancy_code": code,
        "explanation": explanation,
    }


def _party_check(actual, expected, field, role, rule_id, code):
    if actual is None or expected is None:
        return _check(
            rule_id,
            field,
            expected,
            actual,
            "SKIP",
            "NONE",
            None,
            role + " information is incomplete.",
        )
    matches = values_match(actual, expected)
    return _check(
        rule_id,
        field,
        expected,
        actual,
        "PASS" if matches else "FAIL",
        "NONE" if matches else "MAJOR",
        None if matches else code,
        "Requirement satisfied."
        if matches
        else field + " does not match the applicable LC party.",
    )


def _field_presence_checks(documents, extracted_fields):
    present_types = {document.get("document_type") for document in documents}
    checks = []
    for document_type, required_fields in _REQUIRED_FIELDS.items():
        if document_type not in present_types:
            continue
        fields = extracted_fields.get(document_type)
        if not isinstance(fields, dict):
            fields = {}
        missing = [
            field
            for field in required_fields
            if fields.get(field) is None or fields.get(field) == ""
        ]
        if missing:
            checks.append(
                _check(
                    "EXT-001",
                    "extracted_fields." + document_type,
                    list(required_fields),
                    missing,
                    "REVIEW",
                    "WARNING",
                    None,
                    "Required extracted values are missing; no values were inferred.",
                )
            )
    return checks


def _skipped_quantity_check():
    return _check(
        "QTY-001",
        "commercial_invoice.quantity",
        None,
        None,
        "SKIP",
        "NONE",
        None,
        "Quantity cannot be assessed without the bill-of-lading partial-shipment value.",
    )


def verify_case(
    case_input,
    extracted_fields=None,
    evidence=None,
    ai_assessment=None,
    document_contents=None,
):
    """Run deterministic checks and return the organizer's output shape."""
    extracted_fields = extracted_fields or {}
    documents = case_input.get("documents", [])
    lc = case_input.get("lc", {})
    case_id = case_input.get("case_id", "")
    submission_date = case_input.get("submission_date")

    checks = evaluate_required_documents(documents, lc)
    document_counts = {}
    for document in documents:
        document_type = document.get("document_type")
        document_counts[document_type] = document_counts.get(document_type, 0) + 1

    missing_required_types = {
        requirement.get("document_type")
        for requirement in lc.get("required_documents", [])
        if document_counts.get(requirement.get("document_type"), 0)
        < requirement.get("minimum_count", 0)
    }
    available_types = {
        document.get("document_type")
        for document in documents
        if document.get("document_type") not in missing_required_types
    }
    fields = {
        document_type: document_fields
        for document_type, document_fields in extracted_fields.items()
        if document_type in available_types and isinstance(document_fields, dict)
    }
    invoice = fields.get("commercial_invoice", {})
    packing_list = fields.get("packing_list", {})
    bill_of_lading = fields.get("bill_of_lading", {})
    certificate = fields.get("certificate_of_origin", {})

    checks.extend(
        [
            evaluate_amount(invoice, lc),
            evaluate_currency(invoice, lc),
        ]
    )

    if "bill_of_lading" not in available_types:
        checks.append(_skipped_quantity_check())
    elif bill_of_lading.get("is_partial") is None:
        checks.append(_skipped_quantity_check())
    else:
        quantity_input = dict(invoice)
        quantity_input["is_partial"] = bill_of_lading.get("is_partial")
        checks.append(evaluate_quantity(quantity_input, lc))

    checks.extend(
        [
            evaluate_goods_description(invoice, lc),
            evaluate_beneficiary(invoice, lc),
            evaluate_applicant(invoice, lc),
            evaluate_invoice_arithmetic(invoice),
            evaluate_shipment_date(bill_of_lading, lc),
            evaluate_port_of_loading(bill_of_lading, lc),
            evaluate_port_of_discharge(bill_of_lading, lc),
            evaluate_bill_of_lading_originals(bill_of_lading, lc),
            evaluate_presentation_deadline(
                submission_date, bill_of_lading, lc
            ),
            evaluate_presentation_expiry(submission_date, lc),
            evaluate_country_of_origin(certificate, lc),
            evaluate_lc_references(fields, lc),
        ]
    )

    beneficiary_name = lc.get("beneficiary", {}).get("name")
    applicant_name = lc.get("applicant", {}).get("name")
    for document_type, document_fields in (
        ("packing_list", packing_list),
        ("bill_of_lading", bill_of_lading),
        ("certificate_of_origin", certificate),
    ):
        if document_type not in available_types:
            continue
        exporter_or_shipper = document_fields.get(
            "shipper" if document_type == "bill_of_lading" else "exporter"
        )
        if exporter_or_shipper is not None:
            checks.append(
                _party_check(
                    exporter_or_shipper,
                    beneficiary_name,
                    document_type + "."
                    + ("shipper" if document_type == "bill_of_lading" else "exporter"),
                    "Beneficiary",
                    "PTY-001",
                    "BENEFICIARY_MISMATCH",
                )
            )
        consignee = document_fields.get("consignee")
        if consignee is not None:
            checks.append(
                _party_check(
                    consignee,
                    applicant_name,
                    document_type + ".consignee",
                    "Applicant",
                    "PTY-002",
                    "APPLICANT_MISMATCH",
                )
            )

    checks.extend(evaluate_document_quality(documents))
    checks.extend(evaluate_document_integrity(documents, document_contents))
    checks.append(evaluate_duplicate_document_ids(documents))
    checks.extend(evaluate_cross_document_consistency(fields))
    checks.extend(_field_presence_checks(documents, extracted_fields))

    discrepancy_codes = list(
        dict.fromkeys(
            check["discrepancy_code"]
            for check in checks
            if check["discrepancy_code"] is not None
        )
    )
    if any(
        check["outcome"] == "FAIL" and check["severity"] == "MAJOR"
        for check in checks
    ):
        decision = "DISPUTE"
    elif any(
        check["outcome"] == "REVIEW" or check["severity"] == "WARNING"
        for check in checks
    ):
        decision = "MANUAL_REVIEW"
    else:
        decision = "APPROVE"

    report = {
        "case_id": case_id,
        "recommended_decision": decision,
        "discrepancy_codes": discrepancy_codes,
        "extracted_fields": extracted_fields or {},
        "checks": checks,
    }
    if evidence is not None:
        report["evidence"] = evidence
    if ai_assessment is not None:
        report["ai_assessment"] = ai_assessment
    return report