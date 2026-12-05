"""Duplicate invoice registry, cross-document analysis and explainable risk."""

from innovation.cross_document import analyze
from innovation.duplicates import InvoiceRegistry
from innovation.risk import score

INVOICE = {"document_id": "INV-1", "invoice_number": "INV-2026-001", "seller": "Nordic Timber OÜ",
           "total_amount": 1000.0, "currency": "EUR"}


def test_duplicate_same_file_under_other_lc_is_flagged():
    registry = InvoiceRegistry(":memory:")
    assert registry.check_and_record("LC-A", 1, INVOICE, "aa" * 32)["status"] == "CLEAR"
    result = registry.check_and_record("LC-B", 1, {**INVOICE, "invoice_number": "OTHER"}, "aa" * 32)
    assert result["status"] == "FLAGGED"
    assert result["rule_id"] == "INN-DUP-001"
    assert result["matches"][0]["other_lc_id"] == "LC-A"
    assert result["matches"][0]["match"] == "identical file (SHA-256)"


def test_duplicate_same_seller_and_number_matches_after_normalization():
    registry = InvoiceRegistry(":memory:")
    registry.check_and_record("LC-A", 1, INVOICE, "aa" * 32)
    other = {**INVOICE, "seller": "  NORDIC   timber oü ", "invoice_number": "inv-2026-001"}
    result = registry.check_and_record("LC-B", 1, other, "bb" * 32)
    assert result["status"] == "FLAGGED"
    assert result["matches"][0]["match"] == "same seller and invoice number"


def test_resubmission_for_same_lc_is_not_a_duplicate():
    registry = InvoiceRegistry(":memory:")
    registry.check_and_record("LC-A", 1, INVOICE, "aa" * 32)
    assert registry.check_and_record("LC-A", 2, INVOICE, "aa" * 32)["status"] == "CLEAR"


def test_registry_is_scoped_to_one_deployment():
    registry = InvoiceRegistry(":memory:")
    registry.check_and_record("LC-A", 1, INVOICE, "aa" * 32, scope="31337:0xlc:2026-01-01")
    assert registry.check_and_record("LC-B", 1, INVOICE, "aa" * 32, scope="31337:0xlc:2026-02-01")["status"] == "CLEAR"
    assert registry.check_and_record("LC-C", 1, INVOICE, "aa" * 32, scope="31337:0xlc:2026-01-01")["status"] == "FLAGGED"


def test_blank_invoice_numbers_never_match_each_other():
    registry = InvoiceRegistry(":memory:")
    registry.check_and_record("LC-A", 1, {**INVOICE, "invoice_number": ""}, "aa" * 32)
    assert registry.check_and_record("LC-B", 1, {**INVOICE, "invoice_number": ""}, "cc" * 32)["status"] == "CLEAR"


FIELDS = {
    "commercial_invoice": {"lc_number": "TC1", "goods_description": "Birch plywood", "quantity": 100,
                           "seller": "Nordic Timber", "buyer": "Acme Ltd", "issue_date": "2026-03-01"},
    "packing_list": {"lc_number": "TC1", "goods_description": "Birch plywood", "quantity": 100,
                     "exporter": "Nordic Timber", "consignee": "Acme Ltd",
                     "net_weight_kg": 900, "gross_weight_kg": 1000, "issue_date": "2026-03-01"},
}


def _by_rule(findings):
    return {f["rule_id"]: f for f in findings}


def test_cross_document_consistent_set():
    findings = _by_rule(analyze(FIELDS, "2026-03-05"))
    for rule in ("XDOC-LCREF", "XDOC-GOODS", "XDOC-QTY", "XDOC-EXPORTER", "XDOC-CONSIGNEE", "XDOC-WEIGHT",
                 "XDOC-DATES"):
        assert findings[rule]["status"] == "CONSISTENT", rule


def test_cross_document_detects_disagreements_and_impossible_values():
    fields = {**FIELDS, "packing_list": {**FIELDS["packing_list"], "quantity": 90, "lc_number": "TC9",
                                         "net_weight_kg": 1200, "issue_date": "2026-03-09"}}
    findings = _by_rule(analyze(fields, "2026-03-05"))
    assert findings["XDOC-QTY"]["status"] == "INCONSISTENT"
    assert findings["XDOC-LCREF"]["status"] == "INCONSISTENT"
    assert findings["XDOC-WEIGHT"]["status"] == "INCONSISTENT"
    assert findings["XDOC-DATES"]["values"] == [{"document": "PKL.issue_date", "value": "2026-03-09"}]


def test_cross_document_single_source_is_incomplete():
    findings = _by_rule(analyze({"commercial_invoice": FIELDS["commercial_invoice"]}, None))
    assert findings["XDOC-QTY"]["status"] == "INCOMPLETE"
    assert "XDOC-DATES" not in findings


LC = {"amount": 1000, "amount_tolerance_pct": 5, "latest_shipment_date": "2026-03-10", "presentation_days": 21}


def _doc(confidence=0.98, method="pdf_text"):
    return {"document_id": "D1", "extraction": {"fields": {"seller": {"confidence": confidence, "method": method}}}}


def test_clean_presentation_scores_low_with_no_factors():
    result = {"checks": [{"outcome": "PASS"}], "extracted_fields": {}}
    risk = score(result, [_doc()], LC, "2026-03-05")
    assert (risk["score"], risk["band"], risk["factors"], risk["advisory"]) == (0.0, "LOW", [], True)


def test_risk_factors_are_named_and_sum_to_score():
    result = {"checks": [{"outcome": "FAIL", "severity": "MAJOR", "discrepancy_code": "LATE_SHIPMENT"},
                         {"outcome": "REVIEW", "rule_id": "QUAL-001"}],
              "extracted_fields": {"commercial_invoice": {"total_amount": 1050}}}
    duplicate = {"status": "FLAGGED", "explanation": "seen before", "matches": [{"other_lc_id": "X"}]}
    risk = score(result, [_doc(0.75, "ocr")], LC, "2026-03-05", duplicate_check=duplicate,
                 cross_document=[{"rule_id": "XDOC-QTY", "status": "INCONSISTENT"}])
    names = {f["factor"] for f in risk["factors"]}
    assert {"RULE_FAILURES", "REVIEW_ITEMS", "DUPLICATE_INVOICE", "CROSS_DOCUMENT", "EXTRACTION_CONFIDENCE",
            "OCR_DEPENDENCE", "AT_AMOUNT_BOUNDARY"} <= names
    assert risk["band"] == "HIGH"
    assert risk["score"] == min(100.0, round(sum(f["points"] for f in risk["factors"]), 1))
    assert all(f["explanation"] for f in risk["factors"])


def test_risk_never_exceeds_100():
    checks = [{"outcome": "FAIL", "severity": "MAJOR", "discrepancy_code": f"C{i}"} for i in range(10)]
    risk = score({"checks": checks, "extracted_fields": {}}, [], LC, None,
                 duplicate_check={"status": "FLAGGED", "explanation": "x"},
                 cross_document=[{"rule_id": f"X{i}", "status": "INCONSISTENT"} for i in range(5)])
    assert sum(f["points"] for f in risk["factors"]) > 100
    assert risk["score"] == 100.0
