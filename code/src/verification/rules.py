import hashlib
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from verification.normalizer import values_match


def evaluate_amount(invoice, lc):

    invoice_total = invoice.get("total_amount")
    lc_amount = lc.get("amount")
    tolerance_pct = lc.get("amount_tolerance_pct")

    if invoice_total is None or lc_amount is None or tolerance_pct is None:
        return {
            "rule_id": "AMT-001",
            "field": "commercial_invoice.total_amount",
            "expected": None,
            "actual": invoice_total,
            "outcome": "SKIP",
            "severity": "NONE",
            "discrepancy_code": None,
            "explanation": "Amount information is incomplete."
        }

    invoice_total = Decimal(str(invoice_total))
    lc_amount = Decimal(str(lc_amount))
    tolerance_pct = Decimal(str(tolerance_pct))

    maximum = (
        lc_amount * (Decimal("1") + tolerance_pct / Decimal("100"))
    ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    if invoice_total > maximum:
        outcome = "FAIL"
        severity = "MAJOR"
        discrepancy_code = "AMOUNT_EXCEEDS_TOLERANCE"
        explanation = "Invoice amount is above the LC amount tolerance."
    else:
        outcome = "PASS"
        severity = "NONE"
        discrepancy_code = None
        explanation = "Requirement satisfied."

    return {
        "rule_id": "AMT-001",
        "field": "commercial_invoice.total_amount",
        "expected": {
            "maximum": float(maximum),
            "currency": lc.get("currency")
        },
        "actual": float(invoice_total),
        "outcome": outcome,
        "severity": severity,
        "discrepancy_code": discrepancy_code,
        "explanation": explanation
    }


def evaluate_currency(invoice, lc):

    actual = invoice.get("currency")
    expected = lc.get("currency")

    if actual is None or expected is None:
        outcome = "SKIP"
        severity = "NONE"
        discrepancy_code = None
        explanation = "Currency information is incomplete."

    elif actual != expected:
        outcome = "FAIL"
        severity = "MAJOR"
        discrepancy_code = "CURRENCY_MISMATCH"
        explanation = "Invoice currency does not match LC currency."

    else:
        outcome = "PASS"
        severity = "NONE"
        discrepancy_code = None
        explanation = "Requirement satisfied."

    return {
        "rule_id": "CUR-001",
        "field": "commercial_invoice.currency",
        "expected": expected,
        "actual": actual,
        "outcome": outcome,
        "severity": severity,
        "discrepancy_code": discrepancy_code,
        "explanation": explanation
    }

def evaluate_quantity(document, lc):

    actual = document.get("quantity")
    expected = lc.get("goods", {}).get("quantity")
    tolerance_pct = lc.get("quantity_tolerance_pct")
    partial_allowed = (
        lc.get("shipment", {}).get("partial_shipments") == "ALLOWED"
    )
    is_partial = (
        document.get("is_partial") is True
        if document.get("is_partial") is not None
        else False
    )

    if actual is None or expected is None or tolerance_pct is None:
        outcome = "SKIP"
        severity = "NONE"
        discrepancy_code = None
        explanation = "Quantity information is incomplete."

    else:
        actual = Decimal(str(actual))
        expected = Decimal(str(expected))
        tolerance_pct = Decimal(str(tolerance_pct))

        lower = expected * (Decimal("1") - tolerance_pct / Decimal("100"))
        upper = expected * (Decimal("1") + tolerance_pct / Decimal("100"))

        if is_partial and not partial_allowed:
            outcome = "FAIL"
            severity = "MAJOR"
            discrepancy_code = "PARTIAL_SHIPMENT_NOT_ALLOWED"
            explanation = "Partial shipment is not permitted by the LC."

        elif is_partial and partial_allowed:
            if actual > 0 and actual <= upper:
                outcome = "PASS"
                severity = "NONE"
                discrepancy_code = None
                explanation = "Allowed partial shipment quantity is valid."
            else:
                outcome = "FAIL"
                severity = "MAJOR"
                discrepancy_code = "QUANTITY_OUTSIDE_TOLERANCE"
                explanation = "Partial shipment quantity exceeds the permitted upper limit or is not positive."

        elif lower <= actual <= upper:
            outcome = "PASS"
            severity = "NONE"
            discrepancy_code = None
            explanation = "Requirement satisfied."

        else:
            outcome = "FAIL"
            severity = "MAJOR"
            discrepancy_code = "QUANTITY_OUTSIDE_TOLERANCE"
            explanation = "Quantity is outside the permitted LC tolerance."

    return {
        "rule_id": "QTY-001",
        "field": "quantity",
        "expected": {
            "quantity": float(expected) if expected is not None else None,
            "tolerance_pct": float(tolerance_pct) if tolerance_pct is not None else None
        },
        "actual": float(actual) if actual is not None else None,
        "outcome": outcome,
        "severity": severity,
        "discrepancy_code": discrepancy_code,
        "explanation": explanation
    }

def evaluate_goods_description(invoice, lc):

    actual = invoice.get("goods_description")
    goods = lc.get("goods", {})
    expected = goods.get("description")
    aliases = goods.get("accepted_aliases", [])

    if actual is None or expected is None:
        outcome = "SKIP"
        severity = "NONE"
        discrepancy_code = None
        explanation = "Goods description information is incomplete."

    else:
        from verification.normalizer import values_match

        accepted = [expected] + aliases

        if any(values_match(actual, item) for item in accepted):
            outcome = "PASS"
            severity = "NONE"
            discrepancy_code = None
            explanation = "Goods description matches an accepted LC description."
        else:
            outcome = "FAIL"
            severity = "MAJOR"
            discrepancy_code = "GOODS_DESCRIPTION_MISMATCH"
            explanation = "Invoice goods description does not match the LC description or accepted aliases."

    return {
        "rule_id": "GDS-001",
        "field": "commercial_invoice.goods_description",
        "expected": accepted if actual is not None and expected is not None else expected,
        "actual": actual,
        "outcome": outcome,
        "severity": severity,
        "discrepancy_code": discrepancy_code,
        "explanation": explanation
    }

def evaluate_beneficiary(invoice, lc):

    actual = invoice.get("seller")
    expected = lc.get("beneficiary", {}).get("name")

    if actual is None or expected is None:
        outcome = "SKIP"
        severity = "NONE"
        discrepancy_code = None
        explanation = "Seller or beneficiary information is missing."

    elif not values_match(actual, expected):
        outcome = "FAIL"
        severity = "MAJOR"
        discrepancy_code = "BENEFICIARY_MISMATCH"
        explanation = "Invoice seller does not match LC beneficiary."

    else:
        outcome = "PASS"
        severity = "NONE"
        discrepancy_code = None
        explanation = "Seller matches LC beneficiary."

    return {
        "rule_id": "BEN-001",
        "field": "commercial_invoice.seller",
        "expected": expected,
        "actual": actual,
        "outcome": outcome,
        "severity": severity,
        "discrepancy_code": discrepancy_code,
        "explanation": explanation
    }


def evaluate_applicant(invoice, lc):

    actual = invoice.get("buyer")
    expected = lc.get("applicant", {}).get("name")

    if actual is None or expected is None:
        outcome = "SKIP"
        severity = "NONE"
        discrepancy_code = None
        explanation = "Buyer or applicant information is missing."

    elif not values_match(actual, expected):
        outcome = "FAIL"
        severity = "MAJOR"
        discrepancy_code = "APPLICANT_MISMATCH"
        explanation = "Invoice buyer does not match LC applicant."

    else:
        outcome = "PASS"
        severity = "NONE"
        discrepancy_code = None
        explanation = "Buyer matches LC applicant."

    return {
        "rule_id": "APP-001",
        "field": "commercial_invoice.buyer",
        "expected": expected,
        "actual": actual,
        "outcome": outcome,
        "severity": severity,
        "discrepancy_code": discrepancy_code,
        "explanation": explanation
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


def _parse_calendar_date(value):
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def _date_check(rule_id, field, expected, actual, explanation):
    if actual is None or expected is None:
        return _check(
            rule_id,
            field,
            expected,
            actual,
            "SKIP",
            "NONE",
            None,
            explanation,
        )
    if _parse_calendar_date(actual) is None or _parse_calendar_date(expected) is None:
        return _check(
            rule_id,
            field,
            expected,
            actual,
            "REVIEW",
            "WARNING",
            None,
            "A date is missing or is not a valid YYYY-MM-DD calendar date.",
        )
    return None


def evaluate_required_documents(documents, lc):
    actual_counts = {}
    for document in documents:
        document_type = document.get("document_type")
        actual_counts[document_type] = actual_counts.get(document_type, 0) + 1

    checks = []
    for requirement in lc.get("required_documents", []):
        document_type = requirement.get("document_type")
        minimum_count = requirement.get("minimum_count")
        actual_count = actual_counts.get(document_type, 0)
        if minimum_count is None:
            checks.append(
                _check(
                    "DOC-001",
                    "required_documents",
                    requirement,
                    actual_count,
                    "REVIEW",
                    "WARNING",
                    None,
                    "The required document count is not configured.",
                )
            )
        elif actual_count < minimum_count:
            checks.append(
                _check(
                    "DOC-001",
                    "required_documents",
                    requirement,
                    actual_count,
                    "FAIL",
                    "MAJOR",
                    "MISSING_REQUIRED_DOCUMENT",
                    "The submitted documents do not meet the required minimum count.",
                )
            )
        else:
            checks.append(
                _check(
                    "DOC-001",
                    "required_documents",
                    requirement,
                    actual_count,
                    "PASS",
                    "NONE",
                    None,
                    "Requirement satisfied.",
                )
            )
    return checks


def evaluate_shipment_date(bill_of_lading, lc):
    actual = bill_of_lading.get("shipped_on_board_date")
    expected = lc.get("latest_shipment_date")
    invalid = _date_check(
        "SHP-001",
        "bill_of_lading.shipped_on_board_date",
        expected,
        actual,
        "Shipment date information is incomplete.",
    )
    if invalid is not None:
        return invalid

    outcome = (
        "PASS"
        if _parse_calendar_date(actual) <= _parse_calendar_date(expected)
        else "FAIL"
    )
    return _check(
        "SHP-001",
        "bill_of_lading.shipped_on_board_date",
        {"on_or_before": expected},
        actual,
        outcome,
        "NONE" if outcome == "PASS" else "MAJOR",
        None if outcome == "PASS" else "LATE_SHIPMENT",
        "Requirement satisfied."
        if outcome == "PASS"
        else "The shipment date is after the LC latest shipment date.",
    )


def evaluate_presentation_deadline(submission_date, bill_of_lading, lc):
    shipped_on_board_date = bill_of_lading.get("shipped_on_board_date")
    presentation_days = lc.get("presentation_days")
    if submission_date is None or shipped_on_board_date is None or presentation_days is None:
        return _check(
            "PRE-001",
            "submission_date",
            None,
            submission_date,
            "SKIP",
            "NONE",
            None,
            "Presentation deadline information is incomplete.",
        )

    submission = _parse_calendar_date(submission_date)
    shipment = _parse_calendar_date(shipped_on_board_date)
    try:
        days = Decimal(str(presentation_days))
    except (InvalidOperation, ValueError):
        days = None

    if (
        submission is None
        or shipment is None
        or days is None
        or days < 0
        or days != days.to_integral_value()
    ):
        return _check(
            "PRE-001",
            "submission_date",
            {"within_days_after_shipment": presentation_days},
            submission_date,
            "REVIEW",
            "WARNING",
            None,
            "Presentation deadline data is not a valid calendar-date interval.",
        )

    deadline = shipment + timedelta(days=int(days))
    expected = {
        "on_or_after": shipped_on_board_date,
        "on_or_before": deadline.isoformat(),
    }
    if submission < shipment:
        return _check(
            "PRE-001",
            "submission_date",
            expected,
            submission_date,
            "REVIEW",
            "WARNING",
            None,
            "Presentation is dated before shipment; manual review is required.",
        )
    if submission > deadline:
        return _check(
            "PRE-001",
            "submission_date",
            expected,
            submission_date,
            "FAIL",
            "MAJOR",
            "LATE_PRESENTATION",
            "Presentation is after the permitted period following shipment.",
        )
    return _check(
        "PRE-001",
        "submission_date",
        expected,
        submission_date,
        "PASS",
        "NONE",
        None,
        "Requirement satisfied.",
    )


def evaluate_presentation_expiry(submission_date, lc):
    expected = lc.get("expiry_date")
    invalid = _date_check(
        "EXP-001",
        "submission_date",
        expected,
        submission_date,
        "Presentation or LC expiry date is missing.",
    )
    if invalid is not None:
        return invalid

    outcome = (
        "PASS"
        if _parse_calendar_date(submission_date) <= _parse_calendar_date(expected)
        else "FAIL"
    )
    return _check(
        "EXP-001",
        "submission_date",
        {"on_or_before": expected},
        submission_date,
        outcome,
        "NONE" if outcome == "PASS" else "MAJOR",
        None if outcome == "PASS" else "PRESENTED_AFTER_EXPIRY",
        "Requirement satisfied."
        if outcome == "PASS"
        else "Presentation is after the LC expiry date.",
    )


def evaluate_port_of_loading(bill_of_lading, lc):
    actual = bill_of_lading.get("port_of_loading")
    expected = lc.get("shipment", {}).get("port_of_loading")
    if actual is None or expected is None:
        return _check(
            "PRT-001",
            "bill_of_lading.port_of_loading",
            expected,
            actual,
            "SKIP",
            "NONE",
            None,
            "Port of loading information is incomplete.",
        )
    matches = values_match(actual, expected)
    return _check(
        "PRT-001",
        "bill_of_lading.port_of_loading",
        expected,
        actual,
        "PASS" if matches else "FAIL",
        "NONE" if matches else "MAJOR",
        None if matches else "PORT_OF_LOADING_MISMATCH",
        "Requirement satisfied."
        if matches
        else "Port of loading does not match the LC.",
    )


def evaluate_port_of_discharge(bill_of_lading, lc):
    actual = bill_of_lading.get("port_of_discharge")
    expected = lc.get("shipment", {}).get("port_of_discharge")
    if actual is None or expected is None:
        return _check(
            "PRT-002",
            "bill_of_lading.port_of_discharge",
            expected,
            actual,
            "SKIP",
            "NONE",
            None,
            "Port of discharge information is incomplete.",
        )
    matches = values_match(actual, expected)
    return _check(
        "PRT-002",
        "bill_of_lading.port_of_discharge",
        expected,
        actual,
        "PASS" if matches else "FAIL",
        "NONE" if matches else "MAJOR",
        None if matches else "PORT_OF_DISCHARGE_MISMATCH",
        "Requirement satisfied."
        if matches
        else "Port of discharge does not match the LC.",
    )


def evaluate_country_of_origin(certificate_of_origin, lc):
    actual = certificate_of_origin.get("country_of_origin")
    expected = lc.get("goods", {}).get("country_of_origin")
    if actual is None or expected is None:
        return _check(
            "COO-001",
            "certificate_of_origin.country_of_origin",
            expected,
            actual,
            "SKIP",
            "NONE",
            None,
            "Country-of-origin information is incomplete.",
        )
    matches = values_match(actual, expected)
    return _check(
        "COO-001",
        "certificate_of_origin.country_of_origin",
        expected,
        actual,
        "PASS" if matches else "FAIL",
        "NONE" if matches else "MAJOR",
        None if matches else "COUNTRY_OF_ORIGIN_MISMATCH",
        "Requirement satisfied."
        if matches
        else "Certificate country of origin does not match the LC.",
    )


def evaluate_bill_of_lading_originals(bill_of_lading, lc):
    minimum_originals = next(
        (
            requirement.get("minimum_originals")
            for requirement in lc.get("required_documents", [])
            if requirement.get("document_type") == "bill_of_lading"
        ),
        None,
    )
    actual = bill_of_lading.get("originals_issued")
    if actual is None or minimum_originals is None:
        return _check(
            "BL-001",
            "bill_of_lading.originals_issued",
            minimum_originals,
            actual,
            "SKIP",
            "NONE",
            None,
            "Bill-of-lading original count information is incomplete.",
        )
    passed = actual >= minimum_originals
    return _check(
        "BL-001",
        "bill_of_lading.originals_issued",
        minimum_originals,
        actual,
        "PASS" if passed else "FAIL",
        "NONE" if passed else "MAJOR",
        None if passed else "INSUFFICIENT_BL_ORIGINALS",
        "Requirement satisfied."
        if passed
        else "The bill of lading has fewer originals than required.",
    )


def evaluate_lc_references(extracted_fields, lc):
    expected = lc.get("lc_number")
    actual = {
        document_type: fields.get("lc_number")
        for document_type, fields in extracted_fields.items()
        if isinstance(fields, dict) and fields.get("lc_number") is not None
    }
    if expected is None or not actual:
        return _check(
            "REF-001",
            "documents.lc_number",
            expected,
            actual,
            "SKIP",
            "NONE",
            None,
            "LC reference information is incomplete.",
        )
    passed = all(values_match(value, expected) for value in actual.values())
    return _check(
        "REF-001",
        "documents.lc_number",
        expected,
        list(actual.values()),
        "PASS" if passed else "FAIL",
        "NONE" if passed else "MAJOR",
        None if passed else "LC_REFERENCE_MISMATCH",
        "Requirement satisfied."
        if passed
        else "One or more submitted documents quote a different LC number.",
    )


def evaluate_invoice_arithmetic(invoice):
    quantity = invoice.get("quantity")
    unit_price = invoice.get("unit_price")
    subtotal = invoice.get("subtotal")
    adjustment = invoice.get("adjustment_amount")
    total = invoice.get("total_amount")
    actual = {
        "quantity": quantity,
        "unit_price": unit_price,
        "subtotal": subtotal,
        "adjustment_amount": adjustment,
        "total_amount": total,
    }
    if any(value is None for value in actual.values()):
        return _check(
            "ARI-001",
            "commercial_invoice.total_amount",
            None,
            actual,
            "SKIP",
            "NONE",
            None,
            "Invoice arithmetic fields are incomplete.",
        )
    try:
        quantity_value = Decimal(str(quantity))
        unit_price_value = Decimal(str(unit_price))
        subtotal_value = Decimal(str(subtotal))
        adjustment_value = Decimal(str(adjustment))
        total_value = Decimal(str(total))
    except (InvalidOperation, ValueError):
        return _check(
            "ARI-001",
            "commercial_invoice.total_amount",
            None,
            actual,
            "REVIEW",
            "WARNING",
            None,
            "An invoice arithmetic field is not a valid decimal number.",
        )

    calculated_subtotal = (quantity_value * unit_price_value).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    calculated_total = subtotal_value + adjustment_value
    passed = (
        subtotal_value == calculated_subtotal and total_value == calculated_total
    )
    expected = {
        "subtotal": float(calculated_subtotal),
        "total_amount": float(calculated_total),
    }
    return _check(
        "ARI-001",
        "commercial_invoice.total_amount",
        expected,
        {"subtotal": float(subtotal_value), "total_amount": float(total_value)},
        "PASS" if passed else "FAIL",
        "NONE" if passed else "MAJOR",
        None if passed else "INVOICE_TOTAL_MISMATCH",
        "Requirement satisfied."
        if passed
        else "Invoice subtotal or total does not reconcile with its line items and adjustment.",
    )


def evaluate_document_quality(documents):
    checks = []
    for document in documents:
        if document.get("mime_type") not in ("image/png", "image/jpeg"):
            continue
        width = document.get("width_px")
        height = document.get("height_px")
        if width is None or height is None:
            checks.append(
                _check(
                    "QLT-001",
                    "image_dimensions",
                    {"minimum_width_px": 900, "minimum_height_px": 1200},
                    {
                        "document_id": document.get("document_id"),
                        "width_px": width,
                        "height_px": height,
                    },
                    "REVIEW",
                    "WARNING",
                    None,
                    "Image dimensions are missing and quality cannot be assessed.",
                )
            )
        elif width < 900 or height < 1200:
            checks.append(
                _check(
                    "QLT-001",
                    "image_dimensions",
                    {"minimum_width_px": 900, "minimum_height_px": 1200},
                    {
                        "document_id": document.get("document_id"),
                        "width_px": width,
                        "height_px": height,
                    },
                    "REVIEW",
                    "WARNING",
                    "LOW_DOCUMENT_QUALITY",
                    "The raster image is below the sample quality dimensions.",
                )
            )
    if not checks:
        checks.append(
            _check(
                "QLT-001",
                "image_dimensions",
                {"minimum_width_px": 900, "minimum_height_px": 1200},
                [],
                "PASS",
                "NONE",
                None,
                "Requirement satisfied.",
            )
        )
    return checks


def evaluate_duplicate_document_ids(documents):
    seen = set()
    duplicates = []
    for document in documents:
        document_id = document.get("document_id")
        if document_id in seen and document_id not in duplicates:
            duplicates.append(document_id)
        seen.add(document_id)

    if duplicates:
        return _check(
            "DUP-001",
            "document_uniqueness",
            "One current document per document ID",
            duplicates,
            "REVIEW",
            "WARNING",
            "DUPLICATE_DOCUMENT",
            "Duplicate document IDs require manual review.",
        )
    return _check(
        "DUP-001",
        "document_uniqueness",
        "One current document per document ID",
        [],
        "PASS",
        "NONE",
        None,
        "Requirement satisfied.",
    )


def evaluate_document_integrity(documents, document_contents=None):
    document_contents = document_contents or {}
    checks = []
    for document in documents:
        document_id = document.get("document_id")
        expected_hash = document.get("sha256")
        content = document_contents.get(document_id)
        if content is None or expected_hash is None:
            checks.append(
                _check(
                    "HASH-001",
                    "documents.sha256",
                    expected_hash,
                    {"document_id": document_id, "sha256": None},
                    "SKIP",
                    "NONE",
                    None,
                    "Document bytes or expected hash are unavailable for verification.",
                )
            )
            continue
        if not isinstance(content, bytes):
            raise TypeError("Document contents must be bytes.")

        actual_hash = hashlib.sha256(content).hexdigest()
        matches = actual_hash == expected_hash
        checks.append(
            _check(
                "HASH-001",
                "documents.sha256",
                expected_hash,
                {"document_id": document_id, "sha256": actual_hash},
                "PASS" if matches else "FAIL",
                "NONE" if matches else "MAJOR",
                None,
                "Requirement satisfied."
                if matches
                else "Computed document hash does not match the manifest.",
            )
        )
    if not checks:
        checks.append(
            _check(
                "HASH-001",
                "documents.sha256",
                None,
                [],
                "SKIP",
                "NONE",
                None,
                "No document metadata was provided for integrity verification.",
            )
        )
    return checks
