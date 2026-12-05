from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Party(StrictModel):
    name: str
    country: str


class Goods(StrictModel):
    description: str
    accepted_aliases: list[str]
    hs_code: str
    quantity: float = Field(gt=0)
    unit: str
    unit_price: float
    country_of_origin: str


class Shipment(StrictModel):
    port_of_loading: str
    port_of_discharge: str
    incoterm: str
    partial_shipments: Literal["ALLOWED", "NOT_ALLOWED"]
    transshipment: str


class RequiredDocument(StrictModel):
    document_type: str
    minimum_count: int = Field(ge=0)
    minimum_originals: int | None = Field(default=None, ge=1)


class LetterOfCredit(StrictModel):
    lc_number: str
    issue_date: date
    expiry_date: date
    latest_shipment_date: date
    presentation_days: float = Field(ge=0)
    applicant: Party
    beneficiary: Party
    issuing_bank: str
    advising_bank: str
    currency: Literal["USD", "EUR", "GBP"]
    amount: float = Field(ge=0)
    amount_tolerance_pct: float = Field(ge=0)
    quantity_tolerance_pct: float = Field(ge=0)
    goods: Goods
    shipment: Shipment
    required_documents: list[RequiredDocument]
    special_conditions: list[str]


class DocumentMetadata(StrictModel):
    document_id: str
    document_type: Literal[
        "commercial_invoice",
        "packing_list",
        "bill_of_lading",
        "certificate_of_origin",
    ]
    file_name: str
    mime_type: Literal["application/pdf", "image/png", "image/jpeg"]
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    width_px: int | None = Field(default=None, ge=1)
    height_px: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def require_image_dimensions(self):
        if self.mime_type in {"image/png", "image/jpeg"}:
            if self.width_px is None or self.height_px is None:
                raise ValueError("Raster documents require width_px and height_px.")
        return self


class CaseInput(StrictModel):
    case_id: str = Field(pattern=r"^(TRN|PUB|HID)-[0-9]{3}$")
    submission_date: date
    lifecycle_state: Literal["DOCUMENTS_SUBMITTED"]
    lc: LetterOfCredit
    documents: list[DocumentMetadata]


class CommercialInvoiceFields(StrictModel):
    document_id: str | None = None
    lc_number: str | None = None
    issue_date: date | None = None
    invoice_number: str | None = None
    seller: str | None = None
    buyer: str | None = None
    currency: str | None = None
    goods_description: str | None = None
    hs_code: str | None = None
    quantity: float | None = None
    unit: str | None = None
    unit_price: float | None = None
    subtotal: float | None = None
    adjustment_amount: float | None = None
    total_amount: float | None = None
    incoterm: str | None = None


class PackingListFields(StrictModel):
    document_id: str | None = None
    lc_number: str | None = None
    issue_date: date | None = None
    packing_list_number: str | None = None
    exporter: str | None = None
    consignee: str | None = None
    goods_description: str | None = None
    quantity: float | None = None
    unit: str | None = None
    packages: float | None = None
    net_weight_kg: float | None = None
    gross_weight_kg: float | None = None


class BillOfLadingFields(StrictModel):
    document_id: str | None = None
    lc_number: str | None = None
    issue_date: date | None = None
    bl_number: str | None = None
    carrier: str | None = None
    vessel_voyage: str | None = None
    vessel: str | None = None
    place_of_receipt: str | None = None
    place_of_delivery: str | None = None
    packages: float | None = None
    gross_weight_kg: float | None = None
    shipper: str | None = None
    consignee: str | None = None
    port_of_loading: str | None = None
    port_of_discharge: str | None = None
    shipped_on_board_date: date | None = None
    originals_issued: float | None = None
    freight_terms: str | None = None
    goods_description: str | None = None
    is_partial: bool | None = None


class CertificateOfOriginFields(StrictModel):
    document_id: str | None = None
    lc_number: str | None = None
    issue_date: date | None = None
    certificate_number: str | None = None
    exporter: str | None = None
    consignee: str | None = None
    country_of_origin: str | None = None
    goods_description: str | None = None
    quantity: float | None = None
    unit: str | None = None
    issuing_authority: str | None = None


class ExtractedFields(StrictModel):
    commercial_invoice: CommercialInvoiceFields | None = None
    packing_list: PackingListFields | None = None
    bill_of_lading: BillOfLadingFields | None = None
    certificate_of_origin: CertificateOfOriginFields | None = None


class Evidence(StrictModel):
    document_id: str
    page: int | None = Field(default=None, ge=1)
    field: str
    quote: str | None = None


class AIAssessment(StrictModel):
    summary: str
    confidence: float | None = Field(default=None, ge=0, le=1)


class VerifyRequest(StrictModel):
    case: CaseInput
    extracted_fields: ExtractedFields = Field(default_factory=ExtractedFields)
    evidence: list[Evidence] | None = None
    ai_assessment: AIAssessment | None = None
    document_contents: dict[str, str] | None = None


class ProcessRequest(StrictModel):
    case: CaseInput
    document_contents: dict[str, str]
