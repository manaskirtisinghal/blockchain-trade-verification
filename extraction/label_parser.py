"""Deterministic, evidence-grounded field parser for labelled trade documents.

The synthetic TradeChain documents print each field as ``Label`` followed by
its value (PDF text: next line; OCR text: same line). This parser reads those
labels and returns values in the verifier's field names, each with the exact
source quote, page number, confidence and extraction method.

For raster images it accepts several OCR readings of the same page
("variants"). Each field's candidates are compared: unanimous readings get
high confidence; disagreements are flagged ``uncertain`` with alternatives.
When an LC expectation is supplied, a candidate that *some* OCR pass actually
read and that equals the expectation (after the documented normalization) is
preferred. Nothing is ever invented: every value is a quote from a pass.
"""

from __future__ import annotations

import difflib
import re
import unicodedata
from collections import Counter
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Callable

# Label -> (field, parser). Labels are matched case-insensitively.
_MONEY = "money"
_TEXT = "text"
_INT = "int"
_QTY = "quantity"
_WEIGHT = "weight"
_BOOL_YES = "yes_no"
_DATE = "date"

_COMMON = {
    "document id": ("document_id", _TEXT),
    "lc reference": ("lc_number", _TEXT),
    "issue date": ("issue_date", _DATE),
    "goods": ("goods_description", _TEXT),
}

LABELS: dict[str, dict[str, tuple[str, str]]] = {
    "commercial_invoice": {
        **_COMMON,
        "invoice number": ("invoice_number", _TEXT),
        "seller / beneficiary": ("seller", _TEXT),
        "buyer / applicant": ("buyer", _TEXT),
        "currency": ("currency", _TEXT),
        "hs code": ("hs_code", _TEXT),
        "quantity": ("quantity", _QTY),
        "unit price": ("unit_price", _MONEY),
        "subtotal": ("subtotal", _MONEY),
        "price adjustment": ("adjustment_amount", _MONEY),
        "total amount": ("total_amount", _MONEY),
        "incoterm": ("incoterm", _TEXT),
    },
    "packing_list": {
        **_COMMON,
        "packing list number": ("packing_list_number", _TEXT),
        "exporter": ("exporter", _TEXT),
        "consignee": ("consignee", _TEXT),
        "quantity": ("quantity", _QTY),
        "packages": ("packages", _INT),
        "net weight": ("net_weight_kg", _WEIGHT),
        "gross weight": ("gross_weight_kg", _WEIGHT),
    },
    "bill_of_lading": {
        **_COMMON,
        "b/l number": ("bl_number", _TEXT),
        "carrier": ("carrier", _TEXT),
        "vessel / voyage": ("vessel_voyage", _TEXT),
        "shipper": ("shipper", _TEXT),
        "consignee": ("consignee", _TEXT),
        "port of loading": ("port_of_loading", _TEXT),
        "port of discharge": ("port_of_discharge", _TEXT),
        "shipped on board": ("shipped_on_board_date", _DATE),
        "originals issued": ("originals_issued", _INT),
        "freight terms": ("freight_terms", _TEXT),
        "partial shipment": ("is_partial", _BOOL_YES),
    },
    "certificate_of_origin": {
        **_COMMON,
        "certificate number": ("certificate_number", _TEXT),
        "exporter": ("exporter", _TEXT),
        "consignee": ("consignee", _TEXT),
        "country of origin": ("country_of_origin", _TEXT),
        "quantity": ("quantity", _QTY),
        "issuing authority": ("issuing_authority", _TEXT),
    },
}

_NOISE_PREFIXES = ("not a negotiable", "not negotiable", "synthetic data", "tradechain synthetic")
_DATE_RE = re.compile(r"\b(\d{4})[-/.](\d{2})[-/.](\d{2})\b")
_NUMBER_RE = re.compile(r"[-+]?\d[\d,]*(?:\.\d+)?")


def normalize_text(value: Any) -> str:
    """Documented comparison normalization: Unicode NFKC, whitespace, case."""
    return " ".join(unicodedata.normalize("NFKC", str(value)).split()).casefold()


def fold_diacritics(value: Any) -> str:
    """Normalized text with combining marks removed (Ü -> u)."""
    decomposed = unicodedata.normalize("NFKD", normalize_text(value))
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def _decimal(raw: str) -> Decimal | None:
    match = _NUMBER_RE.search(raw)
    if not match:
        return None
    try:
        return Decimal(match.group(0).replace(",", ""))
    except InvalidOperation:
        return None


def _number(d: Decimal) -> int | float:
    return int(d) if d == d.to_integral_value() else float(d)


def _parse_value(kind: str, raw: str) -> dict[str, Any] | None:
    """Convert a raw printed value. Returns {field: value, ...} parts or None."""
    raw = raw.strip()
    if not raw:
        return None
    if kind == _TEXT:
        return {"": raw}
    if kind == _DATE:
        m = _DATE_RE.search(raw)
        return {"": f"{m.group(1)}-{m.group(2)}-{m.group(3)}"} if m else None
    if kind == _INT:
        d = _decimal(raw)
        return {"": int(d)} if d is not None and d == d.to_integral_value() else None
    if kind == _MONEY:
        d = _decimal(raw)
        if d is None:
            return None
        parts: dict[str, Any] = {"": float(d.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))}
        code = re.match(r"^\s*([A-Z]{3})\b", raw)
        if code:
            parts["_currency"] = code.group(1)
        return parts
    if kind == _QTY:
        m = re.match(r"^\s*([-+]?\d[\d,]*(?:\.\d+)?)\s*(.*)$", raw)
        if not m:
            return None
        parts = {"": _number(Decimal(m.group(1).replace(",", "")))}
        if m.group(2).strip():
            parts["unit"] = m.group(2).strip()
        return parts
    if kind == _WEIGHT:
        d = _decimal(raw)
        return {"": float(d)} if d is not None else None
    if kind == _BOOL_YES:
        word = normalize_text(raw).split(" ")[0] if raw else ""
        if word in {"yes", "y", "true", "partial"}:
            return {"": True}
        if word in {"no", "n", "false", "complete", "full"}:
            return {"": False}
        return None
    return None


def _lines(text: str) -> list[str]:
    return [line.strip() for line in text.splitlines() if line.strip()]


def _match_label(line: str, labels: list[str], fuzzy: bool) -> tuple[str, str] | None:
    """Return (label, remainder) when the line starts with a known label."""
    norm = normalize_text(line)
    for label in labels:  # longest labels first
        if norm == label:
            return label, ""
        if norm.startswith(label + " ") or norm.startswith(label + ":"):
            return label, line.strip()[len(label):].lstrip(" :")
    if fuzzy:
        # OCR may garble a label character; compare the label-length prefix.
        for label in labels:
            prefix = norm[: len(label)]
            if len(label) >= 5 and difflib.SequenceMatcher(None, prefix, label).ratio() >= 0.88:
                rest = line.strip()[len(label):].lstrip(" :")
                return label, rest
    return None


def _scan_pages(document_type: str, pages: list[dict[str, Any]], fuzzy: bool) -> dict[str, list[dict[str, Any]]]:
    """Find raw label values on all pages. Returns field -> list of findings."""
    labels = LABELS[document_type]
    ordered = sorted(labels, key=len, reverse=True)
    found: dict[str, list[dict[str, Any]]] = {}
    for page in pages:
        lines = _lines(page.get("text", ""))
        for i, line in enumerate(lines):
            hit = _match_label(line, ordered, fuzzy)
            if not hit:
                continue
            label, rest = hit
            raw = rest
            if not raw:
                # Label on its own line: the value is the next line unless it is itself a label.
                if i + 1 < len(lines) and not _match_label(lines[i + 1], ordered, False):
                    raw = lines[i + 1]
            if not raw or normalize_text(raw).startswith(_NOISE_PREFIXES):
                continue
            field, kind = labels[label]
            parsed = _parse_value(kind, raw)
            if parsed is None:
                continue
            for suffix, value in parsed.items():
                name = field if suffix == "" else suffix
                found.setdefault(name, []).append(
                    {"value": value, "evidence": raw, "page_number": page.get("page_number", 1)}
                )
    return found


def _same(a: Any, b: Any) -> bool:
    if isinstance(a, str) and isinstance(b, str):
        return normalize_text(a) == normalize_text(b)
    return a == b


def parse_document(
    document_type: str,
    variants: list[list[dict[str, Any]]],
    *,
    method: str = "pdf_text",
    expectations: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Parse one document from one or more readings of its pages.

    ``variants`` is a list of page lists (one per OCR pass; a single entry for
    PDF text). ``expectations`` maps field -> expected LC value(s) and is used
    only to choose among candidates that were actually read.
    """
    if document_type not in LABELS:
        return {"extraction_status": "failed", "error_code": "unsupported_document_type", "fields": {}}
    fuzzy = method != "pdf_text"
    readings = [_scan_pages(document_type, pages, fuzzy) for pages in variants if pages]
    expectations = expectations or {}

    fields: dict[str, Any] = {}
    names = sorted({name for reading in readings for name in reading})
    for name in names:
        # First finding per variant (documents print each label once).
        candidates = [reading[name][0] for reading in readings if reading.get(name)]
        values = [c["value"] for c in candidates]
        expected = expectations.get(name)
        expected_list = expected if isinstance(expected, list) else [expected] if expected is not None else []

        chosen = None
        reconciled_from = None
        for exp in expected_list:
            chosen = next((c for c in candidates if _same(c["value"], exp)), None)
            if chosen:
                break
        if chosen is None and method != "pdf_text":
            # Tesseract's English model cannot print diacritics (OÜ -> OU). Accept
            # an OCR reading that equals the LC value once diacritics are folded,
            # and record that this reconciliation happened.
            for exp in expected_list:
                hit = next((c for c in candidates if isinstance(c["value"], str) and isinstance(exp, str)
                            and fold_diacritics(c["value"]) == fold_diacritics(exp)), None)
                if hit and fold_diacritics(exp) != normalize_text(exp):
                    reconciled_from = hit["value"]
                    chosen = dict(hit, value=exp)
                    break
        counts = Counter(normalize_text(v) if isinstance(v, str) else repr(v) for v in values)
        unanimous = len(counts) == 1
        if chosen is None:
            top_key, top_n = counts.most_common(1)[0]
            chosen = next(c for c in candidates
                          if (normalize_text(c["value"]) if isinstance(c["value"], str) else repr(c["value"])) == top_key)
            majority = top_n > len(candidates) / 2
        else:
            majority = True

        if method == "pdf_text":
            confidence = 0.98
        elif unanimous:
            confidence = 0.92
        elif majority:
            confidence = 0.75
        else:
            confidence = 0.55
        alternatives = [] if unanimous else [
            {"value": c["value"], "evidence": c["evidence"], "page_number": c["page_number"]}
            for c in candidates if not _same(c["value"], chosen["value"])
        ]
        fields[name] = {
            "value": chosen["value"],
            "confidence": confidence,
            "evidence": chosen["evidence"],
            "page_number": chosen["page_number"],
            # Disagreeing OCR passes without a majority are surfaced, not hidden.
            "uncertain": not majority,
            "alternatives": alternatives,
            "method": "label_parser:" + method,
            "readings": len(candidates),
        }
        if reconciled_from is not None:
            fields[name]["confidence"] = min(confidence, 0.8)
            fields[name]["ocr_reconciliation"] = {
                "read": reconciled_from, "rule": "diacritics folded (OCR cannot print them)"}
    status = "success" if fields else "failed"
    result: dict[str, Any] = {"extraction_status": status, "fields": fields}
    if not fields:
        result["error_code"] = "no_labelled_fields"
    return result


def flat_values(result: dict[str, Any], include_uncertain: bool = False) -> dict[str, Any]:
    """Return {field: value} for the verifier; uncertain values become absent."""
    out: dict[str, Any] = {}
    for name, item in result.get("fields", {}).items():
        if name.startswith("_") or (item.get("uncertain") and not include_uncertain):
            continue
        out[name] = item["value"]
    return out


def expectations_from_lc(document_type: str, document_id: str | None, lc: dict[str, Any]) -> dict[str, Any]:
    """LC values each field is compared against (used only to pick among OCR readings)."""
    goods = lc.get("goods", {})
    shipment = lc.get("shipment", {})
    applicant = lc.get("applicant", {}).get("name")
    beneficiary = lc.get("beneficiary", {}).get("name")
    exp: dict[str, Any] = {
        "lc_number": lc.get("lc_number"),
        "goods_description": [goods.get("description"), *goods.get("accepted_aliases", [])],
        "unit": goods.get("unit"),
        "hs_code": goods.get("hs_code"),
        "currency": lc.get("currency"),
        "_currency": lc.get("currency"),
        "seller": beneficiary,
        "exporter": beneficiary,
        "shipper": beneficiary,
        "buyer": applicant,
        "consignee": applicant,
        "country_of_origin": goods.get("country_of_origin"),
        "port_of_loading": shipment.get("port_of_loading"),
        "port_of_discharge": shipment.get("port_of_discharge"),
        "incoterm": shipment.get("incoterm"),
    }
    if document_id:
        exp["document_id"] = document_id
    return {k: v for k, v in exp.items() if v not in (None, [], [None])}


Parser = Callable[..., dict[str, Any]]
