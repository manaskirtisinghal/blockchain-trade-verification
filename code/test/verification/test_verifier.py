import copy
import json
import unittest
from pathlib import Path

from verification.verifier import verify_case


REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
SAMPLE_DATA = (
    REPOSITORY_ROOT
    / "docs"
    / "Data and FAQs"
    / "UC03_TradeChain_Sample_Data"
    / "TradeChain_Participant_Dataset_v1.1"
    / "sample_io"
)


class VerifyCaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with (SAMPLE_DATA / "sample_input.json").open(encoding="utf-8") as file:
            cls.sample_input = json.load(file)
        with (SAMPLE_DATA / "sample_output.json").open(encoding="utf-8") as file:
            cls.sample_output = json.load(file)

    def setUp(self):
        self.case_input = copy.deepcopy(self.sample_input)
        self.extracted_fields = copy.deepcopy(
            self.sample_output["extracted_fields"]
        )

    def test_trn_003_returns_only_amount_tolerance_dispute(self):
        report = verify_case(self.case_input, self.extracted_fields)

        self.assertEqual(report["recommended_decision"], "DISPUTE")
        self.assertEqual(
            report["discrepancy_codes"], ["AMOUNT_EXCEEDS_TOLERANCE"]
        )
        amount_check = next(
            check for check in report["checks"] if check["rule_id"] == "AMT-001"
        )
        self.assertEqual(amount_check["expected"]["maximum"], 1225048.31)

    def test_clean_case_is_automatically_approved(self):
        invoice = self.extracted_fields["commercial_invoice"]
        invoice["total_amount"] = 1225048.31
        invoice["adjustment_amount"] = 24020.56

        report = verify_case(self.case_input, self.extracted_fields)

        self.assertEqual(report["recommended_decision"], "APPROVE")
        self.assertEqual(report["discrepancy_codes"], [])

    def test_missing_required_invoice_skips_invoice_dependent_checks(self):
        self.case_input["documents"] = [
            document
            for document in self.case_input["documents"]
            if document["document_type"] != "commercial_invoice"
        ]

        report = verify_case(self.case_input, self.extracted_fields)

        self.assertEqual(report["recommended_decision"], "DISPUTE")
        self.assertEqual(
            report["discrepancy_codes"], ["MISSING_REQUIRED_DOCUMENT"]
        )
        invoice_checks = [
            check
            for check in report["checks"]
            if check["rule_id"] in {"AMT-001", "CUR-001", "GDS-001"}
        ]
        self.assertTrue(
            all(check["outcome"] == "SKIP" for check in invoice_checks)
        )

    def test_missing_extracted_field_requires_manual_review(self):
        del self.extracted_fields["commercial_invoice"]["total_amount"]

        report = verify_case(self.case_input, self.extracted_fields)

        self.assertEqual(report["recommended_decision"], "MANUAL_REVIEW")
        self.assertNotIn("AMOUNT_EXCEEDS_TOLERANCE", report["discrepancy_codes"])
        self.assertTrue(
            any(
                check["rule_id"] == "EXT-001"
                and "total_amount" in check["actual"]
                for check in report["checks"]
            )
        )

    def test_ai_assessment_cannot_override_deterministic_failure(self):
        report = verify_case(
            self.case_input,
            self.extracted_fields,
            ai_assessment={"summary": "Looks acceptable", "confidence": 1.0},
        )

        self.assertEqual(report["recommended_decision"], "DISPUTE")
        self.assertEqual(
            report["ai_assessment"]["summary"], "Looks acceptable"
        )

    def test_duplicate_document_id_requires_manual_review(self):
        self.case_input["documents"][1]["document_id"] = (
            self.case_input["documents"][0]["document_id"]
        )
        self.extracted_fields["commercial_invoice"]["total_amount"] = 1225048.31
        self.extracted_fields["commercial_invoice"]["adjustment_amount"] = 24020.56

        report = verify_case(self.case_input, self.extracted_fields)

        self.assertEqual(report["recommended_decision"], "MANUAL_REVIEW")
        self.assertEqual(report["discrepancy_codes"], ["DUPLICATE_DOCUMENT"])

    def test_public_training_set_matches_expected_decisions_and_codes(self):
        dataset_root = SAMPLE_DATA.parent
        train_root = dataset_root / "public_train"
        with (train_root / "catalog.json").open(encoding="utf-8") as file:
            catalog = json.load(file)
        with (train_root / "gold_verification.jsonl").open(
            encoding="utf-8"
        ) as file:
            gold_by_case = {
                row["case_id"]: row
                for row in (json.loads(line) for line in file)
            }

        mismatches = []
        for catalog_row in catalog:
            case_id = catalog_row["case_id"]
            with (train_root / catalog_row["input_path"]).open(
                encoding="utf-8"
            ) as file:
                case_input = json.load(file)
            result = verify_case(
                case_input,
                gold_by_case[case_id]["extracted_fields"],
            )
            expected_codes = set(catalog_row["expected_discrepancy_codes"])
            actual_codes = set(result["discrepancy_codes"])
            if (
                result["recommended_decision"]
                != catalog_row["expected_decision"]
                or actual_codes != expected_codes
            ):
                mismatches.append(
                    {
                        "case_id": case_id,
                        "expected_decision": catalog_row["expected_decision"],
                        "actual_decision": result["recommended_decision"],
                        "expected_codes": sorted(expected_codes),
                        "actual_codes": sorted(actual_codes),
                    }
                )

        self.assertEqual(mismatches, [])


if __name__ == "__main__":
    unittest.main()
