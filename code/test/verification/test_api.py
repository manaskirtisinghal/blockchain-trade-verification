import copy
import base64
import hashlib
import json
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from api.main import app


REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
SAMPLE_DATA = (
    REPOSITORY_ROOT
    / "docs"
    / "Data and FAQs"
    / "UC03_TradeChain_Sample_Data"
    / "TradeChain_Participant_Dataset_v1.1"
    / "sample_io"
)


class ComplianceApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with (SAMPLE_DATA / "sample_input.json").open(encoding="utf-8") as file:
            cls.sample_input = json.load(file)
        with (SAMPLE_DATA / "sample_output.json").open(encoding="utf-8") as file:
            cls.sample_output = json.load(file)
        cls.client = TestClient(app)

    def test_health_endpoint(self):
        response = self.client.get("/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})

    def test_rules_endpoint_lists_supported_rule_ids(self):
        response = self.client.get("/rules")

        self.assertEqual(response.status_code, 200)
        rule_ids = {item["rule_id"] for item in response.json()["rules"]}
        self.assertIn("AMT-001", rule_ids)
        self.assertIn("XDC", rule_ids)

    def test_verify_endpoint_returns_trn_003_and_separate_internal_report(self):
        payload = {
            "case": copy.deepcopy(self.sample_input),
            "extracted_fields": copy.deepcopy(
                self.sample_output["extracted_fields"]
            ),
        }

        response = self.client.post("/verify", json=payload)

        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(
            body["result"]["recommended_decision"], "DISPUTE"
        )
        self.assertEqual(
            body["result"]["discrepancy_codes"],
            ["AMOUNT_EXCEEDS_TOLERANCE"],
        )
        self.assertEqual(body["internal_report"]["overall_status"], "FAIL")
        self.assertEqual(
            body["internal_report"]["human_review"]["review_mode"],
            "DETAILED_DOCUMENT_REVIEW",
        )
        self.assertEqual(body["internal_report"]["human_review"]["status"], "PENDING")
        self.assertEqual(len(body["report_hash"]), 64)
        self.assertNotIn("report_hash", body["result"])

    def test_clean_verify_requires_human_yes_no_confirmation(self):
        payload = {
            "case": copy.deepcopy(self.sample_input),
            "extracted_fields": copy.deepcopy(
                self.sample_output["extracted_fields"]
            ),
        }
        invoice = payload["extracted_fields"]["commercial_invoice"]
        invoice["total_amount"] = 1225048.31
        invoice["adjustment_amount"] = 24020.56

        response = self.client.post("/verify", json=payload)

        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["result"]["recommended_decision"], "APPROVE")
        self.assertEqual(
            body["internal_report"]["human_review"]["review_mode"],
            "YES_NO_CONFIRMATION",
        )
        self.assertEqual(body["internal_report"]["human_review"]["status"], "PENDING")
        self.assertIsNone(body["internal_report"]["human_review"]["response"])

    def test_verify_rejects_invalid_document_hash(self):
        payload = {
            "case": copy.deepcopy(self.sample_input),
            "extracted_fields": copy.deepcopy(
                self.sample_output["extracted_fields"]
            ),
        }
        payload["case"]["documents"][0]["sha256"] = "not-a-sha256"

        response = self.client.post("/verify", json=payload)

        self.assertEqual(response.status_code, 422)

    def test_verify_rejects_raster_document_without_dimensions(self):
        payload = {
            "case": copy.deepcopy(self.sample_input),
            "extracted_fields": copy.deepcopy(
                self.sample_output["extracted_fields"]
            ),
        }
        image = next(
            document
            for document in payload["case"]["documents"]
            if document["mime_type"] == "image/png"
        )
        del image["width_px"]
        del image["height_px"]

        response = self.client.post("/verify", json=payload)

        self.assertEqual(response.status_code, 422)

    def test_verify_checks_hash_when_document_bytes_are_supplied(self):
        payload = {
            "case": copy.deepcopy(self.sample_input),
            "extracted_fields": copy.deepcopy(
                self.sample_output["extracted_fields"]
            ),
        }
        document = payload["case"]["documents"][0]
        contents = b"uploaded test document"
        document["sha256"] = hashlib.sha256(contents).hexdigest()
        payload["document_contents"] = {
            document["document_id"]: base64.b64encode(contents).decode("ascii")
        }

        response = self.client.post("/verify", json=payload)

        self.assertEqual(response.status_code, 200, response.text)
        integrity_check = next(
            check
            for check in response.json()["result"]["checks"]
            if check["rule_id"] == "HASH-001"
            and check["actual"]["document_id"] == document["document_id"]
        )
        self.assertEqual(integrity_check["outcome"], "PASS")

    def test_verify_rejects_invalid_base64_document_bytes(self):
        payload = {
            "case": copy.deepcopy(self.sample_input),
            "document_contents": {"TRN003-INV": "not-base64"},
        }

        response = self.client.post("/verify", json=payload)

        self.assertEqual(response.status_code, 422)


if __name__ == "__main__":
    unittest.main()
