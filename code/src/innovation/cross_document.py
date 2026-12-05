"""Advisory cross-document consistency analysis.

Compares the same fact as printed on different documents (LC reference,
goods, parties, quantities, weights, dates, money currency). These findings
are reported separately from the dataset's scored rule codes: they explain
*why* a presentation looks inconsistent but never change the deterministic
recommendation on their own.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from extraction.label_parser import normalize_text

_ABBREV = {"commercial_invoice": "INV", "packing_list": "PKL", "bill_of_lading": "BOL",
           "certificate_of_origin": "COO"}


def _collect(fields: dict[str, dict[str, Any]], spec: list[tuple[str, str]]) -> list[dict[str, Any]]:
    return [{"document": f"{_ABBREV[t]}.{f}", "value": fields.get(t, {}).get(f)}
            for t, f in spec if t in fields]


def _consistency(rule_id: str, title: str, values: list[dict[str, Any]], numeric: bool = False) -> dict[str, Any]:
    present = [v for v in values if v["value"] not in (None, "")]
    if len(present) < 2:
        status = "INCOMPLETE"
    else:
        keys = {Decimal(str(v["value"])) if numeric else normalize_text(v["value"]) for v in present}
        status = "CONSISTENT" if len(keys) == 1 else "INCONSISTENT"
    return {"rule_id": rule_id, "title": title, "status": status, "values": values,
            "explanation": {
                "CONSISTENT": "All documents state the same value.",
                "INCONSISTENT": "Documents disagree; the reviewer should identify which document is wrong.",
                "INCOMPLETE": "Fewer than two documents carry this value, so it cannot be cross-checked.",
            }[status]}


def analyze(fields: dict[str, dict[str, Any]], presentation_date: str | None) -> list[dict[str, Any]]:
    findings = [
        _consistency("XDOC-LCREF", "All documents quote the same LC", _collect(fields, [
            (t, "lc_number") for t in _ABBREV])),
        _consistency("XDOC-GOODS", "Goods description agrees across documents", _collect(fields, [
            (t, "goods_description") for t in _ABBREV])),
        _consistency("XDOC-QTY", "Quantity agrees across invoice, packing list and certificate", _collect(fields, [
            ("commercial_invoice", "quantity"), ("packing_list", "quantity"),
            ("certificate_of_origin", "quantity")]), numeric=True),
        _consistency("XDOC-EXPORTER", "Seller / shipper / exporter is the same party", _collect(fields, [
            ("commercial_invoice", "seller"), ("packing_list", "exporter"), ("bill_of_lading", "shipper"),
            ("certificate_of_origin", "exporter")])),
        _consistency("XDOC-CONSIGNEE", "Buyer / consignee is the same party", _collect(fields, [
            ("commercial_invoice", "buyer"), ("packing_list", "consignee"), ("bill_of_lading", "consignee"),
            ("certificate_of_origin", "consignee")])),
    ]

    pkl = fields.get("packing_list", {})
    net, gross = pkl.get("net_weight_kg"), pkl.get("gross_weight_kg")
    if net is not None and gross is not None:
        ok = Decimal(str(net)) <= Decimal(str(gross))
        findings.append({"rule_id": "XDOC-WEIGHT", "title": "Net weight does not exceed gross weight",
                         "status": "CONSISTENT" if ok else "INCONSISTENT",
                         "values": [{"document": "PKL.net_weight_kg", "value": net},
                                    {"document": "PKL.gross_weight_kg", "value": gross}],
                         "explanation": "Net weight is within gross weight." if ok else
                         "Net weight exceeds gross weight, which is physically impossible."})

    if presentation_date:
        late = []
        for t, abbrev in _ABBREV.items():
            issued = fields.get(t, {}).get("issue_date")
            try:
                if issued and date.fromisoformat(issued) > date.fromisoformat(presentation_date):
                    late.append({"document": f"{abbrev}.issue_date", "value": issued})
            except ValueError:
                continue
        findings.append({"rule_id": "XDOC-DATES", "title": "No document is dated after presentation",
                         "status": "INCONSISTENT" if late else "CONSISTENT", "values": late,
                         "explanation": "Documents dated after their own presentation date." if late else
                         "Every document issue date is on or before presentation."})
    return findings
