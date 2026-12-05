import copy
import json
import unittest
from pathlib import Path

from reports.report_builder import build_internal_report
from reports.report_hash import canonical_json, hash_report


REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
SAMPLE_DATA = (
    REPOSITORY_ROOT
    / "docs"
    / "Data and FAQs"
    / "UC03_TradeChain_Sample_Data"
    / "TradeChain_Participant_Dataset_v1.1"
    / "sample_io"
)


class ReportHashTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with (SAMPLE_DATA / "sample_input.json").open(encoding="utf-8") as file:
            cls.case_input = json.load(file)
        with (SAMPLE_DATA / "sample_output.json").open(encoding="utf-8") as file:
            cls.official_result = json.load(file)

    def test_hash_is_reproducible_and_object_key_order_independent(self):
        first = {"name": "Sakura Diagnostics", "amount": 1225.31}
        second = {"amount": 1225.31, "name": "Sakura Diagnostics"}

        self.assertEqual(hash_report(first), hash_report(second))
        self.assertEqual(hash_report(first), hash_report(first))

    def test_canonical_json_uses_compact_sorted_utf8_json(self):
        self.assertEqual(
            canonical_json({"z": "東京", "a": 1}),
            '{"a":1,"z":"東京"}',
        )

    def test_canonical_json_rejects_nonstandard_nan(self):
        with self.assertRaises(ValueError):
            canonical_json({"amount": float("nan")})

    def test_internal_report_keeps_metadata_separate(self):
        case_input = copy.deepcopy(self.case_input)
        official_result = copy.deepcopy(self.official_result)

        report = build_internal_report(
            case_input,
            official_result,
            verification_id="verification-123",
        )
        reversed_case_input = copy.deepcopy(case_input)
        reversed_case_input["documents"].reverse()
        reversed_report = build_internal_report(
            reversed_case_input,
            official_result,
            verification_id="verification-123",
        )

        self.assertEqual(report["lc_id"], case_input["lc"]["lc_number"])
        self.assertEqual(report["verification_id"], "verification-123")
        self.assertEqual(report["overall_status"], "FAIL")
        self.assertTrue(report["requires_bank_approval"])
        self.assertEqual(report["human_review"]["status"], "PENDING")
        self.assertEqual(
            report["human_review"]["review_mode"],
            "DETAILED_DOCUMENT_REVIEW",
        )
        self.assertTrue(report["human_review"]["checks_to_review"])
        self.assertEqual(
            report["discrepancy_codes"],
            ["AMOUNT_EXCEEDS_TOLERANCE"],
        )
        self.assertNotIn("terms_hash", official_result)
        official_result["evidence"] = [
            {
                "document_id": "TRN003-INV",
                "page": 1,
                "field": "total_amount",
                "quote": "GBP 1,225,048.32",
            }
        ]
        enriched_report = build_internal_report(
            case_input,
            official_result,
            verification_id="verification-123",
        )
        amount_check = next(
            check
            for check in enriched_report["deterministic_checks"]
            if check["rule_id"] == "AMT-001"
        )
        self.assertEqual(amount_check["source_document"], "TRN003-INV")
        self.assertEqual(amount_check["page"], 1)
        self.assertEqual(amount_check["evidence"], ["GBP 1,225,048.32"])
        self.assertEqual(
            report["document_bundle_hash"],
            reversed_report["document_bundle_hash"],
        )

    def test_non_disputes_require_human_yes_no_confirmation(self):
        for recommendation in ("APPROVE", "MANUAL_REVIEW"):
            with self.subTest(recommendation=recommendation):
                case_input = copy.deepcopy(self.case_input)
                official_result = copy.deepcopy(self.official_result)
                official_result["recommended_decision"] = recommendation
                official_result["discrepancy_codes"] = []

                report = build_internal_report(case_input, official_result)

                self.assertTrue(report["requires_bank_approval"])
                self.assertEqual(report["human_review"]["status"], "PENDING")
                self.assertEqual(
                    report["human_review"]["review_mode"],
                    "YES_NO_CONFIRMATION",
                )
                self.assertEqual(
                    report["human_review"]["response_options"], ["YES", "NO"]
                )
                self.assertIsNone(report["human_review"]["response"])


if __name__ == "__main__":
    unittest.main()
