"""Evidence-grounded GenAI field extraction for TradeChain trade documents.

This module consumes text already extracted by another component. It does not
read PDFs, run OCR, compare LC terms, or make verification decisions.
"""

from __future__ import annotations

import json
import logging
import math
import os
import re
from typing import Any, Protocol

import httpx

from .document_schemas import DOCUMENT_SCHEMAS, FieldSpec, get_document_type
from .prompts import build_prompts

logger = logging.getLogger(__name__)


class LLMClient(Protocol):
    """Small provider interface that makes model calls easy to mock."""

    def generate(self, system_prompt: str, user_prompt: str) -> str:
        """Return the model's raw response text."""


class ExtractionInputError(ValueError):
    """Raised for malformed document IDs, types, or page text."""


class ExtractionResponseError(ValueError):
    """Raised when a model response fails JSON, schema, or evidence checks."""


class LLMConfigurationError(RuntimeError):
    """Raised when the configured provider has no API credentials."""


class LLMAPIError(RuntimeError):
    """Raised for provider errors without exposing request/response contents."""


class OpenAIChatClient:
    """Minimal OpenAI Chat Completions client using the project's httpx dependency."""

    def __init__(self, api_key: str, model: str, timeout_seconds: float = 30.0):
        if not api_key.strip():
            raise LLMConfigurationError("OPENAI_API_KEY is not configured")
        self._api_key = api_key
        self._model = model
        self._timeout_seconds = timeout_seconds

    @classmethod
    def from_environment(cls) -> OpenAIChatClient:
        """Load credentials and model from the existing OpenAI environment config."""
        api_key = os.getenv("OPENAI_API_KEY", "")
        model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
        timeout = os.getenv("EXTRACTION_LLM_TIMEOUT_SECONDS", "30")
        try:
            timeout_seconds = float(timeout)
        except ValueError as exc:
            raise LLMConfigurationError("EXTRACTION_LLM_TIMEOUT_SECONDS must be numeric") from exc
        if not math.isfinite(timeout_seconds) or timeout_seconds <= 0:
            raise LLMConfigurationError("EXTRACTION_LLM_TIMEOUT_SECONDS must be positive")
        return cls(api_key, model, timeout_seconds)

    def generate(self, system_prompt: str, user_prompt: str) -> str:
        """Call OpenAI and return only the assistant response text."""
        try:
            response = httpx.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {self._api_key}"},
                json={
                    "model": self._model,
                    "response_format": {"type": "json_object"},
                    "temperature": 0,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
                timeout=self._timeout_seconds,
            )
            response.raise_for_status()
            content = response.json()["choices"][0]["message"]["content"]
        except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as exc:
            # Do not log provider bodies or document content; they can contain trade data.
            raise LLMAPIError(type(exc).__name__) from exc
        if not isinstance(content, str) or not content.strip():
            raise LLMAPIError("empty provider response")
        return content


def _empty_field() -> dict[str, Any]:
    return {
        "value": None,
        "confidence": 0.0,
        "evidence": None,
        "page_number": None,
        "uncertain": False,
        "alternatives": [],
    }


def _empty_fields(document_type: str | None) -> dict[str, Any]:
    if document_type not in DOCUMENT_SCHEMAS:
        return {}
    return {name: _empty_field() for name in DOCUMENT_SCHEMAS[document_type]}


def _result(
    document_id: str | None,
    original_type: str | None,
    canonical_type: str | None,
    status: str,
    fields: dict[str, Any],
    *,
    error_code: str | None = None,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "document_id": document_id,
        "document_type": canonical_type or original_type,
        "extraction_status": status,
        "fields": fields,
    }
    if error_code:
        result["error_code"] = error_code
    return result


def _normalize_pages(document: dict[str, Any]) -> tuple[str, str, list[dict[str, Any]]]:
    if not isinstance(document, dict):
        raise ExtractionInputError("document must be an object")

    document_id = document.get("document_id")
    if not isinstance(document_id, str) or not document_id.strip():
        raise ExtractionInputError("document_id must be a non-empty string")
    document_id = document_id.strip()

    document_type = document.get("document_type")
    if not isinstance(document_type, str) or not document_type.strip():
        raise ExtractionInputError("document_type must be a non-empty string")
    canonical_type = get_document_type(document_type)
    if canonical_type is None:
        raise ExtractionInputError("unsupported document type")

    raw_pages = document.get("pages")
    if raw_pages is None:
        # Compatibility with the verifier's current one-string-per-document input.
        text = document.get("text")
        if not isinstance(text, str):
            raise ExtractionInputError("document must include pages or text")
        raw_pages = [{"page_number": 1, "text": text}]
    elif isinstance(raw_pages, dict):
        # Also accept a page-number-to-text map from simple upstream extractors.
        raw_pages = [
            {"page_number": page_number, "text": text}
            for page_number, text in raw_pages.items()
        ]

    if not isinstance(raw_pages, list) or not raw_pages:
        raise ExtractionInputError("pages must be a non-empty list")

    pages: list[dict[str, Any]] = []
    seen_numbers: set[int] = set()
    for index, page in enumerate(raw_pages):
        if not isinstance(page, dict):
            raise ExtractionInputError("each page must be an object")
        page_number = page.get("page_number", page.get("page"))
        page_text = page.get("text")
        if isinstance(page_number, bool) or not isinstance(page_number, int) or page_number < 1:
            raise ExtractionInputError(f"page {index + 1} needs a positive integer page_number")
        if page_number in seen_numbers:
            raise ExtractionInputError("page numbers must be unique")
        if not isinstance(page_text, str):
            raise ExtractionInputError(f"page {page_number} text must be a string")
        seen_numbers.add(page_number)
        pages.append({"page_number": page_number, "text": page_text})

    pages.sort(key=lambda page: page["page_number"])
    if not any(page["text"].strip() for page in pages):
        raise ExtractionInputError("document text is empty")
    return document_id, canonical_type, pages


def _type_is_valid(value: Any, spec: FieldSpec) -> bool:
    if spec.data_type == "string":
        return isinstance(value, str)
    if spec.data_type == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if spec.data_type == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
    if spec.data_type == "boolean":
        return isinstance(value, bool)
    return False


def _validate_quote(
    evidence: Any, page_number: Any, page_text: dict[int, str], location: str
) -> None:
    if not isinstance(evidence, str) or not evidence:
        raise ExtractionResponseError(f"{location} needs an evidence quote")
    if isinstance(page_number, bool) or not isinstance(page_number, int):
        raise ExtractionResponseError(f"{location} needs an integer page number")
    if page_number not in page_text:
        raise ExtractionResponseError(f"{location} cites a page absent from the source")
    if evidence not in page_text[page_number]:
        raise ExtractionResponseError(f"{location} evidence is not an exact quote from the cited page")


def _validate_response(
    raw_response: str, canonical_type: str, pages: list[dict[str, Any]]
) -> dict[str, Any]:
    try:
        parsed = json.loads(raw_response)
    except (json.JSONDecodeError, TypeError) as exc:
        raise ExtractionResponseError("response is not valid JSON") from exc
    if not isinstance(parsed, dict) or set(parsed) != {"fields"}:
        raise ExtractionResponseError("response must contain only a fields object")
    received = parsed["fields"]
    expected_specs = DOCUMENT_SCHEMAS[canonical_type]
    if not isinstance(received, dict) or set(received) != set(expected_specs):
        raise ExtractionResponseError("fields do not match the document schema")

    page_text = {page["page_number"]: page["text"] for page in pages}
    validated: dict[str, Any] = {}
    required_keys = {"value", "confidence", "evidence", "page_number", "uncertain", "alternatives"}
    for field_name, spec in expected_specs.items():
        field_value = received[field_name]
        if not isinstance(field_value, dict) or set(field_value) != required_keys:
            raise ExtractionResponseError(f"{field_name} has an invalid field structure")

        value = field_value["value"]
        confidence = field_value["confidence"]
        evidence = field_value["evidence"]
        page_number = field_value["page_number"]
        uncertain = field_value["uncertain"]
        alternatives = field_value["alternatives"]

        if value is not None and not _type_is_valid(value, spec):
            raise ExtractionResponseError(f"{field_name} has the wrong value type")
        if isinstance(confidence, bool) or not isinstance(confidence, (int, float)):
            raise ExtractionResponseError(f"{field_name} confidence must be numeric")
        if not math.isfinite(confidence) or not 0 <= confidence <= 1:
            raise ExtractionResponseError(f"{field_name} confidence must be between 0 and 1")
        if not isinstance(uncertain, bool) or not isinstance(alternatives, list):
            raise ExtractionResponseError(f"{field_name} uncertainty metadata is invalid")

        if value is not None:
            _validate_quote(evidence, page_number, page_text, field_name)
        elif evidence is not None or page_number is not None:
            _validate_quote(evidence, page_number, page_text, field_name)
            if not uncertain:
                raise ExtractionResponseError(f"{field_name} has evidence but is not marked uncertain")
        elif confidence != 0:
            raise ExtractionResponseError(f"missing {field_name} must have confidence 0")

        if value is None and alternatives and not uncertain:
            raise ExtractionResponseError(f"{field_name} alternatives require uncertain=true")
        if value is not None and alternatives and not uncertain:
            raise ExtractionResponseError(f"{field_name} alternatives require uncertain=true")
        if not alternatives and value is None and uncertain and evidence is None:
            raise ExtractionResponseError(f"{field_name} uncertainty needs cited evidence or alternatives")

        clean_alternatives: list[dict[str, Any]] = []
        for alternative_index, alternative in enumerate(alternatives):
            location = f"{field_name}.alternatives[{alternative_index}]"
            if not isinstance(alternative, dict) or set(alternative) != {"value", "evidence", "page_number"}:
                raise ExtractionResponseError(f"{location} has an invalid structure")
            alt_value = alternative["value"]
            if not _type_is_valid(alt_value, spec):
                raise ExtractionResponseError(f"{location} has the wrong value type")
            _validate_quote(alternative["evidence"], alternative["page_number"], page_text, location)
            clean_alternatives.append({
                "value": alt_value,
                "evidence": alternative["evidence"],
                "page_number": alternative["page_number"],
            })

        validated[field_name] = {
            "value": value,
            "confidence": float(confidence),
            "evidence": evidence,
            "page_number": page_number,
            "uncertain": uncertain,
            "alternatives": clean_alternatives,
        }
    return validated


def extract_document(
    document: dict[str, Any],
    *,
    client: LLMClient | None = None,
    max_retries: int = 1,
) -> dict[str, Any]:
    """Extract schema fields with exact page evidence and validated metadata.

    ``document`` accepts the page-wise ``pages`` shape and the current verifier
    input's single ``text`` string. A malformed model response is retried only
    up to ``max_retries`` times. Provider failures return a failed result.
    """
    if isinstance(max_retries, bool) or not isinstance(max_retries, int) or not 0 <= max_retries <= 2:
        raise ValueError("max_retries must be an integer from 0 to 2")

    doc_id = document.get("document_id") if isinstance(document, dict) else None
    raw_type = document.get("document_type") if isinstance(document, dict) else None
    doc_id = doc_id.strip() if isinstance(doc_id, str) and doc_id.strip() else None
    raw_type = raw_type.strip() if isinstance(raw_type, str) and raw_type.strip() else None
    canonical_type = get_document_type(raw_type) if raw_type else None

    try:
        doc_id, canonical_type, pages = _normalize_pages(document)
    except ExtractionInputError as exc:
        logger.info("Document extraction input rejected: %s", str(exc))
        return _result(
            doc_id,
            raw_type,
            canonical_type,
            "failed",
            _empty_fields(canonical_type),
            error_code="unsupported_document_type" if "unsupported" in str(exc) else "invalid_input",
        )

    if client is None:
        try:
            client = OpenAIChatClient.from_environment()
        except LLMConfigurationError:
            logger.warning("LLM extraction is not configured")
            return _result(doc_id, raw_type, canonical_type, "failed", _empty_fields(canonical_type), error_code="llm_not_configured")

    system_prompt, user_prompt = build_prompts(canonical_type, doc_id, pages)
    last_error: ExtractionResponseError | None = None
    for attempt in range(max_retries + 1):
        try:
            raw_response = client.generate(system_prompt, user_prompt)
        except Exception as exc:
            logger.warning("LLM request failed (%s)", type(exc).__name__)
            return _result(doc_id, raw_type, canonical_type, "failed", _empty_fields(canonical_type), error_code="llm_api_error")

        try:
            fields = _validate_response(raw_response, canonical_type, pages)
        except ExtractionResponseError as exc:
            last_error = exc
            if attempt < max_retries:
                # The retry receives the same source plus non-sensitive validation guidance.
                user_prompt += (
                    "\nYour previous JSON did not pass validation: "
                    f"{str(exc)}. Return a corrected complete JSON object."
                )
                continue
            break

        complete = all(
            item["value"] is not None and not item["uncertain"]
            for item in fields.values()
        )
        status = "success" if complete else "partial_success"
        return _result(doc_id, raw_type, canonical_type, status, fields)

    logger.warning("LLM response rejected (%s)", type(last_error).__name__)
    return _result(doc_id, raw_type, canonical_type, "failed", _empty_fields(canonical_type), error_code="invalid_llm_response")


_MEMBER3_FIELD_MAP: dict[str, dict[str, str]] = {
    "commercial_invoice": {
        "invoice_number": "invoice_number",
        "invoice_date": "issue_date",
        "seller": "seller",
        "buyer": "buyer",
        "currency": "currency",
        "goods_description": "goods_description",
        "quantity": "quantity",
        "unit_price": "unit_price",
        "subtotal": "subtotal",
        "adjustment_amount": "adjustment_amount",
        "total_amount": "total_amount",
        "lc_number": "lc_number",
    },
    "packing_list": {
        "packing_list_number": "packing_list_number",
        "exporter": "exporter",
        "importer": "consignee",
        "goods_description": "goods_description",
        "quantity": "quantity",
        "package_count": "packages",
        "net_weight": "net_weight_kg",
        "gross_weight": "gross_weight_kg",
        "lc_number": "lc_number",
    },
    "bill_of_lading": {
        "bl_number": "bl_number",
        "shipper": "shipper",
        "consignee": "consignee",
        "vessel_name": "vessel",
        "voyage_number": "vessel_voyage",
        "port_of_loading": "port_of_loading",
        "port_of_discharge": "port_of_discharge",
        "place_of_receipt": "place_of_receipt",
        "place_of_delivery": "place_of_delivery",
        "goods_description": "goods_description",
        "package_count": "packages",
        "gross_weight": "gross_weight_kg",
        "shipment_date": "shipped_on_board_date",
        "shipped_on_board_date": "shipped_on_board_date",
        "freight_terms": "freight_terms",
        "originals_issued": "originals_issued",
        "is_partial": "is_partial",
        "lc_number": "lc_number",
    },
    "certificate_of_origin": {
        "certificate_number": "certificate_number",
        "exporter": "exporter",
        "importer": "consignee",
        "country_of_origin": "country_of_origin",
        "goods_description": "goods_description",
        "quantity": "quantity",
        "issuing_authority": "issuing_authority",
        "lc_number": "lc_number",
    },
}


_NUMBER_PATTERN = re.compile(r"[-+]?\d[\d,]*(?:\.\d+)?")
_NUMERIC_MEMBER3_FIELDS = {
    "quantity", "unit_price", "subtotal", "adjustment_amount", "total_amount",
    "packages", "net_weight_kg", "gross_weight_kg", "originals_issued",
}


def _member3_value(value: Any, target_field: str) -> Any:
    if target_field not in _NUMERIC_MEMBER3_FIELDS or not isinstance(value, str):
        return value
    match = _NUMBER_PATTERN.search(value)
    if not match:
        return None
    try:
        number = float(match.group(0).replace(",", ""))
    except ValueError:
        return None
    if target_field in {"packages", "originals_issued"} and number.is_integer():
        return int(number)
    return number


def to_member3_fields(result: dict[str, Any]) -> dict[str, Any]:
    """Adapt extraction metadata to the verifier's existing flat value format.

    Uncertain values are intentionally mapped to null so the consumer can
    request review instead of making a decision from ambiguous extraction.
    """
    canonical_type = result.get("document_type")
    mapping = _MEMBER3_FIELD_MAP.get(canonical_type, {})
    fields = result.get("fields", {})
    adapted: dict[str, Any] = {
        "document_id": result.get("document_id"),
        "lc_number": None,
    }
    for source_name, target_name in mapping.items():
        item = fields.get(source_name, {})
        value = item.get("value") if isinstance(item, dict) and not item.get("uncertain") else None
        if target_name not in adapted or value is not None:
            adapted[target_name] = _member3_value(value, target_name)
    return adapted

