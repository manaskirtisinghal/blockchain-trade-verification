"""Reusable schemas for fields extracted from trade documents.

Values are kept as printed text where units or formatting matter. A field's
``data_type`` describes its semantic type; all field values may be null.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class FieldSpec:
    data_type: str
    description: str

    def json_schema(self) -> dict[str, Any]:
        return {
            "type": [self.data_type, "null"],
            "description": self.description,
        }


def _specs(**fields: tuple[str, str]) -> dict[str, FieldSpec]:
    return {name: FieldSpec(*definition) for name, definition in fields.items()}


_STRING = "string"
_NUMBER = "number"
_INTEGER = "integer"
_BOOLEAN = "boolean"


DOCUMENT_SCHEMAS: dict[str, dict[str, FieldSpec]] = {
    "commercial_invoice": _specs(
        invoice_number=(_STRING, "Invoice identifier as printed."),
        invoice_date=(_STRING, "Invoice date as printed; preserve its format."),
        seller=(_STRING, "Seller, exporter, or beneficiary named on the invoice."),
        buyer=(_STRING, "Buyer, importer, or applicant named on the invoice."),
        amount=(_STRING, "Amount explicitly labeled as the invoice amount, preserving currency and formatting."),
        currency=(_STRING, "Currency code or name as printed."),
        goods_description=(_STRING, "Description of goods as printed."),
        quantity=(_STRING, "Quantity and its printed unit, if present."),
        unit_price=(_STRING, "Unit price with printed currency and formatting, if present."),
        total_amount=(_STRING, "Final invoice total with printed currency and formatting."),
        payment_terms=(_STRING, "Payment terms as printed."),
        country_of_origin=(_STRING, "Country of origin as explicitly stated."),
        # Optional compatibility fields used by the existing Member 3 rules.
        subtotal=(_STRING, "Subtotal before adjustments, if separately stated."),
        adjustment_amount=(_STRING, "Discount, surcharge, or other total adjustment, if separately stated."),
        lc_number=(_STRING, "Letter of credit reference, if printed on this document."),
    ),
    "packing_list": _specs(
        packing_list_number=(_STRING, "Packing list identifier as printed."),
        packing_date=(_STRING, "Packing list date as printed; preserve its format."),
        exporter=(_STRING, "Exporter or shipper named on the packing list."),
        importer=(_STRING, "Importer or consignee named on the packing list."),
        goods_description=(_STRING, "Description of goods as printed."),
        quantity=(_STRING, "Quantity and its printed unit, if present."),
        package_count=(_INTEGER, "Number of packages as an integer."),
        package_type=(_STRING, "Package type, such as cartons or pallets."),
        net_weight=(_STRING, "Net weight with the printed unit."),
        gross_weight=(_STRING, "Gross weight with the printed unit; do not substitute net weight."),
        dimensions=(_STRING, "Dimensions with units as printed."),
        marks_and_numbers=(_STRING, "Shipping marks and package numbers as printed."),
        lc_number=(_STRING, "Letter of credit reference, if printed on this document."),
    ),
    "bill_of_lading": _specs(
        bl_number=(_STRING, "Bill of lading identifier as printed."),
        shipper=(_STRING, "Shipper named on the bill of lading."),
        consignee=(_STRING, "Consignee named on the bill of lading."),
        notify_party=(_STRING, "Notify party named on the bill of lading."),
        vessel_name=(_STRING, "Vessel name, excluding a distinct voyage number."),
        voyage_number=(_STRING, "Voyage number, if separately identified."),
        port_of_loading=(_STRING, "Port of loading as printed."),
        port_of_discharge=(_STRING, "Port of discharge as printed."),
        place_of_receipt=(_STRING, "Place of receipt as printed."),
        place_of_delivery=(_STRING, "Place of delivery as printed."),
        goods_description=(_STRING, "Description of goods as printed."),
        package_count=(_INTEGER, "Number of packages as an integer."),
        gross_weight=(_STRING, "Gross weight with the printed unit."),
        shipment_date=(_STRING, "Shipment or on-board date as printed; preserve its format."),
        freight_terms=(_STRING, "Freight or payment terms as printed."),
        # Optional compatibility fields consumed by the existing Member 3 rules.
        shipped_on_board_date=(_STRING, "Shipped-on-board date, if explicitly present."),
        originals_issued=(_INTEGER, "Number of original bills issued, if stated."),
        is_partial=(_BOOLEAN, "Whether this shipment is explicitly identified as partial."),
        lc_number=(_STRING, "Letter of credit reference, if printed on this document."),
    ),
    "certificate_of_origin": _specs(
        certificate_number=(_STRING, "Certificate of origin identifier as printed."),
        certificate_date=(_STRING, "Certificate date as printed; preserve its format."),
        exporter=(_STRING, "Exporter named on the certificate."),
        importer=(_STRING, "Importer or consignee named on the certificate."),
        country_of_origin=(_STRING, "Country of origin explicitly certified."),
        goods_description=(_STRING, "Description of goods as printed."),
        quantity=(_STRING, "Quantity and its printed unit, if present."),
        issuing_authority=(_STRING, "Authority or organization that issued the certificate."),
        certification_details=(_STRING, "Certification statement or other relevant certification details."),
        lc_number=(_STRING, "Letter of credit reference, if printed on this document."),
    ),
}


DOCUMENT_TYPE_ALIASES: dict[str, str] = {
    "invoice": "commercial_invoice",
    "commercialinvoice": "commercial_invoice",
    "commercial_invoice": "commercial_invoice",
    "packinglist": "packing_list",
    "packing_list": "packing_list",
    "billoflading": "bill_of_lading",
    "bill_of_lading": "bill_of_lading",
    "bl": "bill_of_lading",
    "coo": "certificate_of_origin",
    "certificateoforigin": "certificate_of_origin",
    "certificate_of_origin": "certificate_of_origin",
}


def get_document_type(document_type: str) -> str | None:
    """Return the canonical schema name for a supported document type."""
    normalized = "".join(char.lower() for char in document_type if char.isalnum() or char == "_")
    compact = normalized.replace("_", "")
    return DOCUMENT_TYPE_ALIASES.get(normalized, DOCUMENT_TYPE_ALIASES.get(compact))


def field_json_schema(document_type: str) -> dict[str, Any]:
    """Build a nullable JSON schema for the expected field values."""
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            name: spec.json_schema()
            for name, spec in DOCUMENT_SCHEMAS[document_type].items()
        },
        "required": list(DOCUMENT_SCHEMAS[document_type]),
    }
