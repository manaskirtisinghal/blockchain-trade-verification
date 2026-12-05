"""Document reading and case verification for the GenAI service.

Flow per document:
  1. ``ingestion.process_document`` validates bytes, checks the SHA-256,
     measures images and extracts page text (PDF text layer or OCR).
  2. Raster images get extra OCR passes (different page-segmentation modes and
     scales) so the parser can measure agreement between readings.
  3. ``extraction.label_parser`` extracts fields with exact evidence quotes.
  4. Only fields the parser could not find are requested from the LLM
     (``extraction.field_extractor``), whose answers must quote the page text.
Then the unchanged deterministic verifier produces the official result.
"""

from __future__ import annotations

import io
import logging
import time
from typing import Any

from PIL import Image

from extraction import extract_document, to_member3_fields
from extraction.field_extractor import _MEMBER3_FIELD_MAP
from extraction.label_parser import expectations_from_lc, flat_values, parse_document
from ingestion import process_document
from ingestion.ocr_engine import recognize
from ingestion.pipeline import LIMITS, issue
from verification.verifier import _REQUIRED_FIELDS, verify_case

logger = logging.getLogger(__name__)

# Additional OCR readings for consensus (the ingestion pass is psm 6, scale 1).
EXTRA_OCR_PASSES = ({"psm": 4, "scale": 1.0}, {"psm": 6, "scale": 2.0}, {"psm": 4, "scale": 2.0})
_RASTER = {"image/png", "image/jpeg"}


def read_document(
    data: bytes,
    metadata: dict[str, Any],
    lc: dict[str, Any],
    *,
    llm_client: Any | None = None,
    extra_ocr_passes: tuple[dict[str, Any], ...] = EXTRA_OCR_PASSES,
) -> dict[str, Any]:
    """Ingest and extract one document. Never raises for bad documents."""
    started = time.monotonic()
    document_id = metadata["document_id"]
    document_type = metadata["document_type"]
    ingestion = process_document(
        data,
        document_id=document_id,
        document_type=document_type,
        file_name=metadata.get("file_name") or document_id,
        expected_sha256=metadata.get("sha256"),
        mime_type=metadata.get("mime_type"),
    )
    result: dict[str, Any] = {
        "document_id": document_id,
        "document_type": document_type,
        "ingestion": {k: ingestion[k] for k in (
            "status", "mime_type", "document_hash", "integrity_status", "extraction_method", "page_count",
            "width_px", "height_px", "warnings", "errors")},
        "extraction": {"extraction_status": "failed", "fields": {}},
        "values": {},
        "ocr_passes": 1 if ingestion["extraction_method"] in {"ocr", "mixed"} else 0,
    }
    if ingestion["status"] == "ERROR":
        result["extraction"]["error_code"] = "ingestion_failed"
        return result

    variants = [ingestion["pages"]]
    if ingestion["mime_type"] in _RASTER and extra_ocr_passes:
        remaining = LIMITS.total_seconds - (time.monotonic() - started)
        for options in extra_ocr_passes:
            if remaining <= 0:
                break
            try:
                with Image.open(io.BytesIO(data)) as image:
                    text = recognize(image, min(LIMITS.ocr_timeout, remaining), **options)
                variants.append([{"page_number": 1, "text": text}])
                result["ocr_passes"] += 1
            except ValueError as exc:  # OCR timeout/unavailable: keep earlier readings
                logger.info("extra OCR pass skipped: %s", exc)
            remaining = LIMITS.total_seconds - (time.monotonic() - started)

    parsed = parse_document(
        document_type,
        variants,
        method=ingestion["extraction_method"],
        expectations=expectations_from_lc(document_type, document_id, lc),
    )
    if any(w["code"] == "LOW_DOCUMENT_QUALITY" for w in ingestion["warnings"]):
        # Dataset quality policy: a below-threshold image needs manual review.
        # Its OCR values stay visible as candidates but never drive a finding.
        for item in parsed["fields"].values():
            item["uncertain"] = True
            item["uncertainty_reason"] = "LOW_DOCUMENT_QUALITY"
        parsed["extraction_status"] = "partial_success"
    values = flat_values(parsed)

    missing = [name for name in _REQUIRED_FIELDS.get(document_type, ()) if name not in values]
    if missing and llm_client is not None:
        llm_result = extract_document(
            {"document_id": document_id, "document_type": document_type, "pages": ingestion["pages"]},
            client=llm_client,
        )
        parsed["llm_fallback"] = {"requested_fields": missing, "status": llm_result["extraction_status"],
                                  "error_code": llm_result.get("error_code")}
        if llm_result["extraction_status"] != "failed":
            adapted = to_member3_fields(llm_result)
            sources = {target: source for source, target in
                       _MEMBER3_FIELD_MAP.get(document_type, {}).items()}
            for name in missing:
                if adapted.get(name) is None:
                    continue
                # extract_document already verified the quote exists on the cited page.
                source = llm_result["fields"].get(sources.get(name, ""), {})
                values[name] = adapted[name]
                parsed["fields"][name] = {
                    "value": adapted[name], "confidence": float(source.get("confidence", 0.5)),
                    "evidence": source.get("evidence"), "page_number": source.get("page_number"),
                    "uncertain": False, "alternatives": [],
                    "method": "llm:" + getattr(llm_client, "model", "llm"),
                }
    result["extraction"] = parsed
    result["values"] = values
    return result


def verify_case_documents(
    case_input: dict[str, Any],
    contents: dict[str, bytes],
    *,
    llm_client: Any | None = None,
    extra_ocr_passes: tuple[dict[str, Any], ...] = EXTRA_OCR_PASSES,
) -> dict[str, Any]:
    """Read every manifest document and run the deterministic verifier.

    Returns ``{"result": official_result, "documents": [per-document reads]}``.
    The official result follows schema/verification_output.schema.json.
    """
    lc = case_input.get("lc", {})
    reads, evidence, fields, upstream_checks = [], [], {}, []
    seen_types: set[str] = set()
    for metadata in case_input.get("documents", []):
        document_id = metadata["document_id"]
        data = contents.get(document_id, b"")
        read = read_document(data, metadata, lc, llm_client=llm_client, extra_ocr_passes=extra_ocr_passes)
        reads.append(read)
        kind = metadata["document_type"]
        # Measured image dimensions feed the quality rule.
        for key in ("width_px", "height_px"):
            if read["ingestion"].get(key) is not None:
                metadata[key] = read["ingestion"][key]
        if kind not in seen_types:
            # The first document of a type is authoritative; repeats are flagged
            # by the duplicate-document rule and the review check below.
            fields[kind] = {"document_id": document_id, **read["values"]}
        seen_types.add(kind)
        for name, item in read["extraction"].get("fields", {}).items():
            if item.get("evidence") and not name.startswith("_"):
                evidence.append({"document_id": document_id, "page": item.get("page_number") or 1,
                                 "field": f"{kind}.{name}", "quote": item["evidence"]})
        blocking = [w["code"] for w in read["ingestion"]["warnings"]
                    if w["code"] in {"UNREADABLE_TEXT", "MIME_MISMATCH", "EXTENSION_MISMATCH"}]
        if read["ingestion"]["status"] == "ERROR" or blocking:
            upstream_checks.append({
                "rule_id": "ING-001", "field": "documents." + document_id,
                "expected": "Readable document matching its manifest",
                "actual": {"status": read["ingestion"]["status"], "warnings": blocking,
                           "errors": [e["code"] for e in read["ingestion"]["errors"]]},
                "outcome": "REVIEW", "severity": "WARNING", "discrepancy_code": None,
                "explanation": "The document could not be fully read; a reviewer must inspect it. No values were inferred.",
            })

    result = verify_case(case_input, fields, evidence=evidence, document_contents=contents)
    result["checks"].extend(upstream_checks)
    if upstream_checks and result["recommended_decision"] == "APPROVE":
        result["recommended_decision"] = "MANUAL_REVIEW"
    return {"result": result, "documents": reads}


def missing_document_issue(document_id: str) -> dict[str, str]:
    return issue("FILE_UNAVAILABLE") | {"document_id": document_id}
