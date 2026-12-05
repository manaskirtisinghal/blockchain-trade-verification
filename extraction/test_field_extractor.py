"""Offline unit tests for Member 2's extraction contract and validation."""

from __future__ import annotations

import json
import os
import unittest
from unittest.mock import patch

from extraction.document_schemas import DOCUMENT_SCHEMAS
from extraction.field_extractor import extract_document, to_member3_fields


class FakeLLM:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls = []

    def generate(self, system_prompt, user_prompt):
        self.calls.append((system_prompt, user_prompt))
        response = self.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response


def field(value=None, confidence=0.0, evidence=None, page_number=None, uncertain=False, alternatives=None):
    return {
        "value": value,
        "confidence": confidence,
        "evidence": evidence,
        "page_number": page_number,
        "uncertain": uncertain,
        "alternatives": alternatives or [],
    }


def response(document_type, values=None):
    values = values or {}
    fields = {}
    for name, spec in DOCUMENT_SCHEMAS[document_type].items():
        supplied = values.get(name)
        if supplied is not None:
            fields[name] = supplied
        elif spec.data_type == "boolean":
            fields[name] = field()
        else:
            fields[name] = field()
    return json.dumps({"fields": fields})


def invoice_input(text="Invoice Number: INV-101\nSeller: ABC Exports", pages=None):
    document = {"document_id": "DOC001", "document_type": "Commercial Invoice"}
    if pages is None:
        document["text"] = text
    else:
        document["pages"] = pages
    return document


class FieldExtractorTests(unittest.TestCase):
    def test_complete_invoice_returns_success_and_exact_evidence(self):
        source = "Invoice Number: INV-2026-101\nSeller: ABC Exports\nBuyer: XYZ Imports"
        values = {
            "invoice_number": field("INV-2026-101", 0.99, "Invoice Number: INV-2026-101", 1),
            "invoice_date": field("2026-01-15", 0.97, "Invoice date: 2026-01-15", 1),
            "seller": field("ABC Exports", 0.99, "Seller: ABC Exports", 1),
            "buyer": field("XYZ Imports", 0.99, "Buyer: XYZ Imports", 1),
            "amount": field("GBP 1,250.00", 0.98, "Amount Due: GBP 1,250.00", 1),
            "currency": field("GBP", 0.98, "Currency: GBP", 1),
            "goods_description": field("Tea", 0.98, "Goods: Tea", 1),
            "quantity": field("50 cartons", 0.97, "Quantity: 50 cartons", 1),
            "unit_price": field("GBP 25.00", 0.96, "Unit Price: GBP 25.00", 1),
            "total_amount": field("GBP 1,250.00", 0.99, "Total: GBP 1,250.00", 1),
            "payment_terms": field("At sight", 0.98, "Payment: At sight", 1),
            "country_of_origin": field("India", 0.97, "Origin: India", 1),
            "subtotal": field("GBP 1,250.00", 0.98, "Subtotal: GBP 1,250.00", 1),
            "adjustment_amount": field("GBP 0.00", 0.95, "Adjustment: GBP 0.00", 1),
            "lc_number": field("TC-1", 0.98, "LC Reference: TC-1", 1),
        }
        # Include all quotes used above in the test's source text.
        source = "\n".join(item["evidence"] for item in values.values())
        llm = FakeLLM(response("commercial_invoice", values))

        result = extract_document(invoice_input(text=source), client=llm)

        self.assertEqual(result["extraction_status"], "success")
        self.assertEqual(result["document_id"], "DOC001")
        self.assertEqual(result["document_type"], "commercial_invoice")
        self.assertEqual(result["fields"]["invoice_number"]["evidence"], "Invoice Number: INV-2026-101")
        self.assertEqual(result["fields"]["invoice_number"]["page_number"], 1)
        self.assertNotIn("OPENAI_API_KEY", llm.calls[0][0])

    def test_invoice_missing_fields_are_null_and_partial(self):
        text = "Invoice Number: INV-2"
        llm = FakeLLM(response("commercial_invoice", {
            "invoice_number": field("INV-2", 0.95, text, 1),
        }))

        result = extract_document(invoice_input(text=text), client=llm)

        self.assertEqual(result["extraction_status"], "partial_success")
        self.assertEqual(set(result["fields"]), set(DOCUMENT_SCHEMAS["commercial_invoice"]))
        self.assertIsNone(result["fields"]["seller"]["value"])
        self.assertEqual(result["fields"]["seller"]["confidence"], 0)

    def test_multi_page_invoice_preserves_actual_page_numbers(self):
        pages = [
            {"page_number": 1, "text": "Invoice Number: INV-3"},
            {"page_number": 2, "text": "Seller: ABC Exports"},
        ]
        llm = FakeLLM(response("commercial_invoice", {
            "invoice_number": field("INV-3", 0.98, "Invoice Number: INV-3", 1),
            "seller": field("ABC Exports", 0.96, "Seller: ABC Exports", 2),
        }))

        result = extract_document(invoice_input(pages=pages), client=llm)

        self.assertEqual(result["fields"]["seller"]["page_number"], 2)
        self.assertIn('"page_number": 2', llm.calls[0][1])

    def test_conflicting_invoice_values_are_preserved_as_uncertain_alternatives(self):
        pages = [
            {"page_number": 1, "text": "Invoice Number: INV-A"},
            {"page_number": 2, "text": "Invoice Number: INV-B"},
        ]
        llm = FakeLLM(response("commercial_invoice", {
            "invoice_number": field(
                None, 0.7, "Invoice Number: INV-A", 1, True,
                [{"value": "INV-B", "evidence": "Invoice Number: INV-B", "page_number": 2}],
            ),
        }))

        result = extract_document(invoice_input(pages=pages), client=llm)

        self.assertEqual(result["extraction_status"], "partial_success")
        self.assertIsNone(result["fields"]["invoice_number"]["value"])
        self.assertEqual(len(result["fields"]["invoice_number"]["alternatives"]), 1)

    def test_packing_list_keeps_net_and_gross_weight_separate(self):
        text = "Net Weight: 100 kg\nGross Weight: 120 kg"
        llm = FakeLLM(response("packing_list", {
            "net_weight": field("100 kg", 0.98, "Net Weight: 100 kg", 1),
            "gross_weight": field("120 kg", 0.99, "Gross Weight: 120 kg", 1),
            "package_count": field(10, 0.95, "10 cartons", 1),
        }))
        result = extract_document(
            {"document_id": "PKL1", "document_type": "packing_list", "text": text + "\n10 cartons"},
            client=llm,
        )
        self.assertEqual(result["fields"]["net_weight"]["value"], "100 kg")
        self.assertEqual(result["fields"]["gross_weight"]["value"], "120 kg")
        self.assertEqual(result["fields"]["package_count"]["value"], 10)

    def test_bill_of_lading_extracts_multiple_shipping_fields(self):
        text = "B/L No: BL-44\nVessel: Ocean Star\nVoyage: 7E\nPort of Loading: Chennai"
        llm = FakeLLM(response("bill_of_lading", {
            "bl_number": field("BL-44", 0.99, "B/L No: BL-44", 1),
            "vessel_name": field("Ocean Star", 0.98, "Vessel: Ocean Star", 1),
            "voyage_number": field("7E", 0.97, "Voyage: 7E", 1),
            "port_of_loading": field("Chennai", 0.98, "Port of Loading: Chennai", 1),
        }))
        result = extract_document(
            {"document_id": "BL44", "document_type": "Bill of Lading", "text": text},
            client=llm,
        )
        self.assertEqual(result["fields"]["vessel_name"]["value"], "Ocean Star")
        self.assertEqual(result["fields"]["voyage_number"]["value"], "7E")
        self.assertEqual(result["fields"]["port_of_loading"]["value"], "Chennai")

    def test_certificate_of_origin_extracts_country_and_issuing_authority(self):
        text = "Country of Origin: Japan\nIssued by: Chamber of Commerce"
        llm = FakeLLM(response("certificate_of_origin", {
            "country_of_origin": field("Japan", 0.99, "Country of Origin: Japan", 1),
            "issuing_authority": field("Chamber of Commerce", 0.96, "Issued by: Chamber of Commerce", 1),
        }))
        result = extract_document(
            {"document_id": "COO1", "document_type": "COO", "text": text},
            client=llm,
        )
        self.assertEqual(result["fields"]["country_of_origin"]["value"], "Japan")
        self.assertEqual(result["document_type"], "certificate_of_origin")

    def test_empty_document_fails_without_calling_llm(self):
        llm = FakeLLM()
        result = extract_document(invoice_input(text="  \n"), client=llm)
        self.assertEqual(result["extraction_status"], "failed")
        self.assertEqual(result["error_code"], "invalid_input")
        self.assertEqual(llm.calls, [])

    def test_unsupported_document_type_fails(self):
        result = extract_document({"document_id": "X", "document_type": "customs form", "text": "x"}, client=FakeLLM())
        self.assertEqual(result["extraction_status"], "failed")
        self.assertEqual(result["error_code"], "unsupported_document_type")
        self.assertEqual(result["fields"], {})

    def test_invalid_json_is_retried_once_then_succeeds(self):
        llm = FakeLLM("{not json", response("commercial_invoice"))
        result = extract_document(invoice_input(), client=llm, max_retries=1)
        self.assertEqual(result["extraction_status"], "partial_success")
        self.assertEqual(len(llm.calls), 2)
        self.assertIn("did not pass validation", llm.calls[1][1])

    def test_fabricated_evidence_is_rejected_after_retry_limit(self):
        bad = response("commercial_invoice", {
            "invoice_number": field("INV-FABRICATED", 0.9, "Invoice Number: INV-FABRICATED", 1),
        })
        llm = FakeLLM(bad, bad)
        result = extract_document(invoice_input(), client=llm, max_retries=1)
        self.assertEqual(result["extraction_status"], "failed")
        self.assertEqual(result["error_code"], "invalid_llm_response")
        self.assertEqual(len(llm.calls), 2)
        self.assertIsNone(result["fields"]["invoice_number"]["value"])

    def test_invalid_page_reference_is_rejected(self):
        llm = FakeLLM(response("commercial_invoice", {
            "seller": field("ABC", 0.9, "Seller: ABC Exports", 2),
        }))
        result = extract_document(invoice_input(), client=llm, max_retries=0)
        self.assertEqual(result["error_code"], "invalid_llm_response")

    def test_llm_api_failure_returns_failed_result_without_document_text(self):
        llm = FakeLLM(RuntimeError("provider unavailable"))
        result = extract_document(invoice_input(text="Confidential text"), client=llm)
        self.assertEqual(result["extraction_status"], "failed")
        self.assertEqual(result["error_code"], "llm_api_error")
        self.assertNotIn("Confidential text", json.dumps(result))

    def test_missing_openai_key_fails_without_calling_provider(self):
        with patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            result = extract_document(invoice_input())
        self.assertEqual(result["extraction_status"], "failed")
        self.assertEqual(result["error_code"], "llm_not_configured")

    def test_member3_adapter_returns_flat_fields_and_drops_uncertain_values(self):
        result = {
            "document_id": "INV4",
            "document_type": "commercial_invoice",
            "fields": {
                "total_amount": field("GBP 1,234.50", 0.9, "Total: GBP 1,234.50", 1),
                "quantity": field("65 units", 0.8, "Quantity: 65 units", 1, True),
                "lc_number": field("TC4", 0.9, "LC: TC4", 1),
            },
        }
        adapted = to_member3_fields(result)
        self.assertEqual(adapted["document_id"], "INV4")
        self.assertEqual(adapted["total_amount"], 1234.5)
        self.assertIsNone(adapted["quantity"])
        self.assertEqual(adapted["lc_number"], "TC4")

    def test_member3_adapter_maps_requested_shipment_date_field(self):
        result = {
            "document_id": "BL5",
            "document_type": "bill_of_lading",
            "fields": {
                "shipment_date": field("2026-05-04", 0.95, "Shipment Date: 2026-05-04", 1),
                "shipped_on_board_date": field(),
            },
        }
        adapted = to_member3_fields(result)
        self.assertEqual(adapted["shipped_on_board_date"], "2026-05-04")


if __name__ == "__main__":
    unittest.main()
