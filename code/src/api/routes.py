import base64
import binascii

from fastapi import APIRouter, HTTPException

from api.schemas import VerifyRequest, ProcessRequest
from reports.report_builder import build_internal_report
from reports.report_hash import hash_report
from verification.verifier import verify_case


router = APIRouter()

_SUPPORTED_RULES = [
    {
        "rule_id": "DOC-001",
        "description": "Check LC-configured required document counts.",
    },
    {
        "rule_id": "AMT-001",
        "description": "Check invoice total against the rounded LC amount cap.",
    },
    {
        "rule_id": "CUR-001",
        "description": "Require an exact invoice currency match.",
    },
    {
        "rule_id": "QTY-001",
        "description": "Check quantity tolerance and partial-shipment rules.",
    },
    {
        "rule_id": "GDS-001",
        "description": "Match goods description to the LC or explicit aliases.",
    },
    {
        "rule_id": "BEN-001",
        "description": "Match seller, shipper, and exporters to the beneficiary.",
    },
    {
        "rule_id": "APP-001",
        "description": "Match buyer and consignees to the applicant.",
    },
    {
        "rule_id": "SHP-001",
        "description": "Check shipped-on-board date against the latest shipment date.",
    },
    {
        "rule_id": "PRT-001",
        "description": "Check the bill-of-lading port of loading.",
    },
    {
        "rule_id": "PRT-002",
        "description": "Check the bill-of-lading port of discharge.",
    },
    {
        "rule_id": "BL-001",
        "description": "Check bill-of-lading originals against LC requirements.",
    },
    {
        "rule_id": "COO-001",
        "description": "Check certificate country of origin against the LC.",
    },
    {
        "rule_id": "PRE-001",
        "description": "Check presentation within the post-shipment period.",
    },
    {
        "rule_id": "EXP-001",
        "description": "Check presentation on or before LC expiry.",
    },
    {
        "rule_id": "REF-001",
        "description": "Check extracted document LC references.",
    },
    {
        "rule_id": "ARI-001",
        "description": "Reconcile invoice subtotal and total arithmetic.",
    },
    {
        "rule_id": "QLT-001",
        "description": "Flag raster documents below the dataset quality threshold.",
    },
    {
        "rule_id": "DUP-001",
        "description": "Flag duplicate document identifiers for review.",
    },
    {
        "rule_id": "HASH-001",
        "description": "Compare supplied document bytes with manifest SHA-256 hashes.",
    },
    {
        "rule_id": "XDC",
        "description": "Compare fields available across submitted documents.",
    },
    {
        "rule_id": "EXT-001",
        "description": "Require configured extracted fields for submitted documents.",
    },
]


@router.get("/health")
def health():
    return {"status": "ok"}


@router.get("/rules")
def rules():
    return {"rules": _SUPPORTED_RULES}


@router.post("/verify")
def verify(request: VerifyRequest):
    case_input = request.case.model_dump(mode="json")
    extracted_fields = request.extracted_fields.model_dump(
        mode="json",
        exclude_none=True,
    )
    evidence = (
        [item.model_dump(mode="json", exclude_none=True) for item in request.evidence]
        if request.evidence is not None
        else None
    )
    ai_assessment = (
        request.ai_assessment.model_dump(mode="json", exclude_none=True)
        if request.ai_assessment is not None
        else None
    )
    try:
        document_contents = (
            {
                document_id: base64.b64decode(encoded, validate=True)
                for document_id, encoded in request.document_contents.items()
            }
            if request.document_contents is not None
            else None
        )
    except (binascii.Error, ValueError) as error:
        raise HTTPException(
            status_code=422,
            detail="document_contents values must be valid base64 strings.",
        ) from error

    official_result = verify_case(
        case_input,
        extracted_fields,
        evidence=evidence,
        ai_assessment=ai_assessment,
        document_contents=document_contents,
    )
    internal_report = build_internal_report(case_input, official_result)
    return {
        "result": official_result,
        "internal_report": internal_report,
        "report_hash": hash_report(internal_report),
    }


@router.post("/process")
def process(request: ProcessRequest):
    """Ingest supplied bytes, extract grounded fields, then run Member 3 rules."""
    from api.processing import process_submission
    return process_submission(request)
