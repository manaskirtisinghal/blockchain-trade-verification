import copy
import json
import unittest
from pathlib import Path

from verification.cross_document import evaluate_cross_document_consistency


REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
SAMPLE_OUTPUT = (
    REPOSITORY_ROOT
    / "docs"
    / "Data and FAQs"
    / "UC03_TradeChain_Sample_Data"
    / "TradeChain_Participant_Dataset_v1.1"
    / "sample_io"
    / "sample_output.json"
)


class CrossDocumentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with SAMPLE_OUTPUT.open(encoding="utf-8") as file:
            cls.sample_fields = json.load(file)["extracted_fields"]

    def setUp(self):
        self.fields = copy.deepcopy(self.sample_fields)

    def test_trn_003_available_cross_document_values_match(self):
        checks = evaluate_cross_document_consistency(self.fields)

        compared = [check for check in checks if check["outcome"] != "SKIP"]
        self.assertTrue(all(check["outcome"] == "PASS" for check in compared))
        self.assertTrue(
            all(check["discrepancy_code"] is None for check in checks)
        )

    def test_quantity_inconsistency_is_a_major_cross_document_failure(self):
        self.fields["bill_of_lading"]["quantity"] = 80

        checks = evaluate_cross_document_consistency(self.fields)
        check = next(
            check
            for check in checks
            if check["rule_id"] == "XDC-PKL-BOL-QTY"
        )

        self.assertEqual(check["outcome"], "FAIL")
        self.assertEqual(check["severity"], "MAJOR")
        self.assertIsNone(check["discrepancy_code"])
        self.assertIn("bill_of_lading", check["actual"]["document"])

    def test_missing_values_are_skipped_not_invented(self):
        del self.fields["packing_list"]["quantity"]

        checks = evaluate_cross_document_consistency(self.fields)
        quantity_check = next(
            check
            for check in checks
            if check["rule_id"] == "XDC-INV-PKL-QTY"
        )

        self.assertEqual(quantity_check["outcome"], "SKIP")
        self.assertIsNone(quantity_check["actual"]["value"])

    def test_quantity_unit_mismatch_is_reported(self):
        self.fields["packing_list"]["unit"] = "boxes"

        checks = evaluate_cross_document_consistency(self.fields)
        unit_check = next(
            check
            for check in checks
            if check["rule_id"] == "XDC-INV-PKL-UNIT"
        )

        self.assertEqual(unit_check["outcome"], "FAIL")
        self.assertIsNone(unit_check["discrepancy_code"])


if __name__ == "__main__":
    unittest.main()
