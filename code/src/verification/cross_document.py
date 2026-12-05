from decimal import Decimal, InvalidOperation

from verification.normalizer import values_match


def _check(rule_id, field, expected, actual, outcome, severity, explanation):
    return {
        "rule_id": rule_id,
        "field": field,
        "expected": expected,
        "actual": actual,
        "outcome": outcome,
        "severity": severity,
        "discrepancy_code": None,
        "explanation": explanation,
    }


def _compare_fields(
    extracted_fields,
    left_type,
    left_field,
    right_type,
    right_field,
    rule_id,
    comparison,
):
    left_document = extracted_fields.get(left_type, {})
    right_document = extracted_fields.get(right_type, {})
    left_value = left_document.get(left_field)
    right_value = right_document.get(right_field)
    field = left_type + "." + left_field + " <-> " + right_type + "." + right_field
    expected = {"document": left_type, "value": left_value}
    actual = {"document": right_type, "value": right_value}

    if left_value is None or right_value is None or left_value == "" or right_value == "":
        return _check(
            rule_id,
            field,
            expected,
            actual,
            "SKIP",
            "NONE",
            "A value is unavailable in one or both documents.",
        )

    if comparison == "decimal":
        try:
            matches = Decimal(str(left_value)) == Decimal(str(right_value))
        except (InvalidOperation, ValueError):
            return _check(
                rule_id,
                field,
                expected,
                actual,
                "REVIEW",
                "WARNING",
                "A compared quantity is not a valid decimal number.",
            )
    else:
        matches = values_match(left_value, right_value)

    return _check(
        rule_id,
        field,
        expected,
        actual,
        "PASS" if matches else "FAIL",
        "NONE" if matches else "MAJOR",
        "The document values agree."
        if matches
        else "The documents disagree on this field.",
    )


def evaluate_cross_document_consistency(extracted_fields):
    comparisons = (
        (
            "commercial_invoice",
            "goods_description",
            "packing_list",
            "goods_description",
            "XDC-INV-PKL-GDS",
            "text",
        ),
        (
            "commercial_invoice",
            "quantity",
            "packing_list",
            "quantity",
            "XDC-INV-PKL-QTY",
            "decimal",
        ),
        (
            "commercial_invoice",
            "unit",
            "packing_list",
            "unit",
            "XDC-INV-PKL-UNIT",
            "text",
        ),
        (
            "packing_list",
            "quantity",
            "bill_of_lading",
            "quantity",
            "XDC-PKL-BOL-QTY",
            "decimal",
        ),
        (
            "packing_list",
            "packages",
            "bill_of_lading",
            "packages",
            "XDC-PKL-BOL-PACKAGES",
            "decimal",
        ),
        (
            "certificate_of_origin",
            "exporter",
            "commercial_invoice",
            "seller",
            "XDC-COO-INV-SELLER",
            "text",
        ),
        (
            "certificate_of_origin",
            "goods_description",
            "commercial_invoice",
            "goods_description",
            "XDC-COO-INV-GDS",
            "text",
        ),
    )
    checks = [
        _compare_fields(
            extracted_fields,
            left_type,
            left_field,
            right_type,
            right_field,
            rule_id,
            comparison,
        )
        for (
            left_type,
            left_field,
            right_type,
            right_field,
            rule_id,
            comparison,
        ) in comparisons
    ]

    return checks
