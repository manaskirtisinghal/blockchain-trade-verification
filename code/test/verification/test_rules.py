import copy
import hashlib
import json
import unittest
from pathlib import Path

from verification.rules import (
    evaluate_amount,
    evaluate_applicant,
    evaluate_beneficiary,
    evaluate_bill_of_lading_originals,
    evaluate_currency,
    evaluate_country_of_origin,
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


REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
SAMPLE_DATA = (
    REPOSITORY_ROOT
    / "docs"
    / "Data and FAQs"
    / "UC03_TradeChain_Sample_Data"
    / "TradeChain_Participant_Dataset_v1.1"
    / "sample_io"
)


class ExistingRulesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with (SAMPLE_DATA / "sample_input.json").open(encoding="utf-8") as file:
            cls.sample_input = json.load(file)
        with (SAMPLE_DATA / "sample_output.json").open(encoding="utf-8") as file:
            cls.sample_output = json.load(file)

    def setUp(self):
        self.lc = copy.deepcopy(self.sample_input["lc"])
        self.invoice = copy.deepcopy(
            self.sample_output["extracted_fields"]["commercial_invoice"]
        )

    def test_trn_003_invoice_over_rounded_lc_limit_fails(self):
        check = evaluate_amount(self.invoice, self.lc)

        self.assertEqual(check["expected"]["maximum"], 1225048.31)
        self.assertEqual(check["actual"], 1225048.32)
        self.assertEqual(check["outcome"], "FAIL")
        self.assertEqual(
            check["discrepancy_code"], "AMOUNT_EXCEEDS_TOLERANCE"
        )

    def test_amount_at_tolerance_boundary_passes(self):
        self.invoice["total_amount"] = 1225048.31

        check = evaluate_amount(self.invoice, self.lc)

        self.assertEqual(check["outcome"], "PASS")
        self.assertIsNone(check["discrepancy_code"])

    def test_amount_below_tolerance_boundary_passes(self):
        self.invoice["total_amount"] = 1225048.30

        check = evaluate_amount(self.invoice, self.lc)

        self.assertEqual(check["outcome"], "PASS")

    def test_matching_currency_passes(self):
        check = evaluate_currency(self.invoice, self.lc)

        self.assertEqual(check["outcome"], "PASS")

    def test_currency_must_match_exactly(self):
        self.invoice["currency"] = "gbp"

        check = evaluate_currency(self.invoice, self.lc)

        self.assertEqual(check["outcome"], "FAIL")
        self.assertEqual(check["discrepancy_code"], "CURRENCY_MISMATCH")

    def test_quantity_tolerance_boundaries_are_inclusive(self):
        self.lc["goods"]["quantity"] = 100
        self.lc["quantity_tolerance_pct"] = 10
        self.invoice["quantity"] = 90

        lower_check = evaluate_quantity(self.invoice, self.lc)
        self.invoice["quantity"] = 110
        upper_check = evaluate_quantity(self.invoice, self.lc)

        self.assertEqual(lower_check["outcome"], "PASS")
        self.assertEqual(upper_check["outcome"], "PASS")

    def test_allowed_partial_quantity_can_be_below_lower_tolerance(self):
        self.lc["goods"]["quantity"] = 100
        self.lc["quantity_tolerance_pct"] = 10
        self.lc["shipment"]["partial_shipments"] = "ALLOWED"
        self.invoice["quantity"] = 20
        self.invoice["is_partial"] = True

        check = evaluate_quantity(self.invoice, self.lc)

        self.assertEqual(check["outcome"], "PASS")

    def test_prohibited_partial_shipment_has_one_failure(self):
        self.lc["goods"]["quantity"] = 100
        self.lc["quantity_tolerance_pct"] = 10
        self.lc["shipment"]["partial_shipments"] = "NOT_ALLOWED"
        self.invoice["quantity"] = 20
        self.invoice["is_partial"] = True

        check = evaluate_quantity(self.invoice, self.lc)

        self.assertEqual(check["outcome"], "FAIL")
        self.assertEqual(
            check["discrepancy_code"], "PARTIAL_SHIPMENT_NOT_ALLOWED"
        )

    def test_primary_goods_description_matches_after_normalization(self):
        self.invoice["goods_description"] = (
            "  PORTABLE   ultrasound diagnostic systems, model U7 "
        )

        check = evaluate_goods_description(self.invoice, self.lc)

        self.assertEqual(check["outcome"], "PASS")

    def test_explicit_goods_alias_is_accepted(self):
        self.invoice["goods_description"] = " ultrasound systems u-7 "

        check = evaluate_goods_description(self.invoice, self.lc)

        self.assertEqual(check["outcome"], "PASS")

    def test_unlisted_goods_description_fails(self):
        self.invoice["goods_description"] = "Different medical equipment"

        check = evaluate_goods_description(self.invoice, self.lc)

        self.assertEqual(check["outcome"], "FAIL")
        self.assertEqual(
            check["discrepancy_code"], "GOODS_DESCRIPTION_MISMATCH"
        )

    def test_beneficiary_and_applicant_match_after_normalization(self):
        self.invoice["seller"] = "  SAKURA  DIAGNOSTICS K.K. "
        self.invoice["buyer"] = "atlas medical supplies ltd."

        self.assertEqual(
            evaluate_beneficiary(self.invoice, self.lc)["outcome"], "PASS"
        )
        self.assertEqual(
            evaluate_applicant(self.invoice, self.lc)["outcome"], "PASS"
        )

    def test_beneficiary_and_applicant_mismatches_fail(self):
        self.invoice["seller"] = "Another seller"
        self.invoice["buyer"] = "Another buyer"

        beneficiary_check = evaluate_beneficiary(self.invoice, self.lc)
        applicant_check = evaluate_applicant(self.invoice, self.lc)

        self.assertEqual(beneficiary_check["outcome"], "FAIL")
        self.assertEqual(
            beneficiary_check["discrepancy_code"], "BENEFICIARY_MISMATCH"
        )
        self.assertEqual(applicant_check["outcome"], "FAIL")
        self.assertEqual(
            applicant_check["discrepancy_code"], "APPLICANT_MISMATCH"
        )

    def test_required_documents_fail_when_a_type_is_missing(self):
        documents = [
            document
            for document in self.sample_input["documents"]
            if document["document_type"] != "commercial_invoice"
        ]

        checks = evaluate_required_documents(documents, self.lc)

        missing = [
            check
            for check in checks
            if check["discrepancy_code"] == "MISSING_REQUIRED_DOCUMENT"
        ]
        self.assertEqual(len(missing), 1)

    def test_required_documents_pass_for_trn_003(self):
        checks = evaluate_required_documents(
            self.sample_input["documents"], self.lc
        )

        self.assertTrue(all(check["outcome"] == "PASS" for check in checks))

    def test_shipment_deadline_is_inclusive(self):
        bill_of_lading = copy.deepcopy(
            self.sample_output["extracted_fields"]["bill_of_lading"]
        )
        bill_of_lading["shipped_on_board_date"] = "2026-02-20"

        check = evaluate_shipment_date(bill_of_lading, self.lc)

        self.assertEqual(check["outcome"], "PASS")
        bill_of_lading["shipped_on_board_date"] = "2026-02-21"
        check = evaluate_shipment_date(bill_of_lading, self.lc)
        self.assertEqual(check["discrepancy_code"], "LATE_SHIPMENT")

    def test_presentation_window_and_expiry_boundaries_are_inclusive(self):
        bill_of_lading = self.sample_output["extracted_fields"]["bill_of_lading"]

        deadline_check = evaluate_presentation_deadline(
            "2026-03-08", bill_of_lading, self.lc
        )
        expiry_check = evaluate_presentation_expiry("2026-03-20", self.lc)

        self.assertEqual(deadline_check["outcome"], "PASS")
        self.assertEqual(expiry_check["outcome"], "PASS")

    def test_late_presentation_and_expiry_fail_with_official_codes(self):
        bill_of_lading = self.sample_output["extracted_fields"]["bill_of_lading"]

        deadline_check = evaluate_presentation_deadline(
            "2026-03-09", bill_of_lading, self.lc
        )
        expiry_check = evaluate_presentation_expiry("2026-03-21", self.lc)

        self.assertEqual(deadline_check["discrepancy_code"], "LATE_PRESENTATION")
        self.assertEqual(
            expiry_check["discrepancy_code"], "PRESENTED_AFTER_EXPIRY"
        )

    def test_port_mismatches_use_official_codes(self):
        bill_of_lading = {
            "port_of_loading": "Osaka, Japan",
            "port_of_discharge": "Nairobi, Kenya",
        }

        loading_check = evaluate_port_of_loading(bill_of_lading, self.lc)
        discharge_check = evaluate_port_of_discharge(bill_of_lading, self.lc)

        self.assertEqual(
            loading_check["discrepancy_code"], "PORT_OF_LOADING_MISMATCH"
        )
        self.assertEqual(
            discharge_check["discrepancy_code"], "PORT_OF_DISCHARGE_MISMATCH"
        )

    def test_origin_mismatch_uses_official_code(self):
        check = evaluate_country_of_origin(
            {"country_of_origin": "Kenya"}, self.lc
        )

        self.assertEqual(check["discrepancy_code"], "COUNTRY_OF_ORIGIN_MISMATCH")

    def test_bill_of_lading_originals_uses_lc_minimum(self):
        bill_of_lading = {"originals_issued": 2}

        check = evaluate_bill_of_lading_originals(bill_of_lading, self.lc)

        self.assertEqual(
            check["discrepancy_code"], "INSUFFICIENT_BL_ORIGINALS"
        )

    def test_lc_references_must_match_on_every_extracted_document(self):
        fields = copy.deepcopy(self.sample_output["extracted_fields"])
        fields["packing_list"]["lc_number"] = "OTHER-LC"

        check = evaluate_lc_references(fields, self.lc)

        self.assertEqual(check["discrepancy_code"], "LC_REFERENCE_MISMATCH")

    def test_invoice_arithmetic_reconciles_using_decimal_values(self):
        check = evaluate_invoice_arithmetic(self.invoice)

        self.assertEqual(check["outcome"], "PASS")
        self.assertIsNone(check["discrepancy_code"])
        self.invoice["total_amount"] = 1225048.31
        check = evaluate_invoice_arithmetic(self.invoice)
        self.assertEqual(check["discrepancy_code"], "INVOICE_TOTAL_MISMATCH")

    def test_low_resolution_image_requires_review(self):
        documents = copy.deepcopy(self.sample_input["documents"])
        image = next(
            document
            for document in documents
            if document["mime_type"] == "image/png"
        )
        image["height_px"] = 1199

        checks = evaluate_document_quality(documents)

        self.assertIn(
            "LOW_DOCUMENT_QUALITY",
            [check["discrepancy_code"] for check in checks],
        )

    def test_duplicate_document_ids_require_review(self):
        documents = copy.deepcopy(self.sample_input["documents"])
        documents[1]["document_id"] = documents[0]["document_id"]

        check = evaluate_duplicate_document_ids(documents)

        self.assertEqual(check["outcome"], "REVIEW")
        self.assertEqual(check["discrepancy_code"], "DUPLICATE_DOCUMENT")

    def test_document_integrity_requires_bytes_and_detects_hash_mismatch(self):
        document = copy.deepcopy(self.sample_input["documents"][0])
        content = b"document bytes"
        document["sha256"] = hashlib.sha256(content).hexdigest()

        passed = evaluate_document_integrity(
            [document], {document["document_id"]: content}
        )
        skipped = evaluate_document_integrity([document])
        document["sha256"] = "0" * 64
        failed = evaluate_document_integrity(
            [document], {document["document_id"]: content}
        )

        self.assertEqual(passed[0]["outcome"], "PASS")
        self.assertEqual(skipped[0]["outcome"], "SKIP")
        self.assertEqual(failed[0]["outcome"], "FAIL")
        self.assertIsNone(failed[0]["discrepancy_code"])


if __name__ == "__main__":
    unittest.main()