"""Synthetic sample cases for demos: LC terms -> createLC parameters, and
sample document sets pinned to IPFS ready for on-chain registration.

Only the supplied synthetic dataset (read-only) and the labelled demo
extension under code/demo-data are used.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from datetime import date, datetime, time, timezone
from pathlib import Path
from typing import Any

from web3 import Web3

from integrations.tradechain import DOCUMENT_TYPES, units_from_decimal
from services.documents import register_document

CASE_ID_PATTERN = re.compile(r"^(TRN|PUB)-\d{3}(-CORRECTED)?$")


def dataset_root() -> Path:
    return Path(os.getenv("DATASET_DIR", "docs/Data and FAQs/UC03_TradeChain_Sample_Data/"
                                         "TradeChain_Participant_Dataset_v1.1"))


def demo_root() -> Path:
    return Path(os.getenv("DEMO_DATA_DIR", "code/demo-data"))


def _start_of_day(iso: str) -> int:
    return int(datetime.combine(date.fromisoformat(iso), time.min, tzinfo=timezone.utc).timestamp())


def _end_of_day(iso: str) -> int:
    # Expiry is inclusive: presentation on the expiry date is allowed.
    return _start_of_day(iso) + 86_399


def _case_dir(case_id: str) -> Path:
    if not CASE_ID_PATTERN.match(case_id):
        raise KeyError(case_id)
    base = case_id.removesuffix("-CORRECTED")
    split = "public_train" if base.startswith("TRN") else "public_challenge"
    path = dataset_root() / split / "cases" / base
    if not (path / "input.json").is_file():
        raise KeyError(case_id)
    return path


def load_case(case_id: str) -> dict[str, Any]:
    return json.loads((_case_dir(case_id) / "input.json").read_text(encoding="utf-8"))


def list_samples() -> list[dict[str, Any]]:
    scenarios = {}
    catalog = dataset_root() / "public_train" / "catalog.json"
    if catalog.is_file():
        data = json.loads(catalog.read_text(encoding="utf-8"))
        for entry in data["cases"] if isinstance(data, dict) else data:
            scenarios[entry["case_id"]] = entry.get("scenario")
    out = []
    for path in sorted((dataset_root() / "public_train" / "cases").glob("TRN-*")):
        case = json.loads((path / "input.json").read_text(encoding="utf-8"))
        lc = case["lc"]
        out.append({"case_id": case["case_id"], "lc_number": lc["lc_number"], "scenario": scenarios.get(case["case_id"]),
                    "currency": lc["currency"], "amount": lc["amount"], "applicant": lc["applicant"]["name"],
                    "beneficiary": lc["beneficiary"]["name"], "submission_date": case["submission_date"],
                    "document_count": len(case["documents"])})
    if (demo_root() / "TRN-003-CORRECTED" / "manifest.json").is_file():
        out.append({"case_id": "TRN-003-CORRECTED", "lc_number": "TC2600003", "scenario": "CORRECTED_RESUBMISSION",
                    "synthetic_extension": True, "document_count": 4})
    return out


def create_lc_params(case_id: str, deployment: dict[str, Any]) -> dict[str, Any]:
    """Build TradeChainLC.createLC params (big integers as decimal strings)."""
    case = load_case(case_id)
    lc = case["lc"]
    actors = {k: Web3.to_checksum_address(v) for k, v in deployment["actors"].items()}
    tokens = {k: Web3.to_checksum_address(v) for k, v in deployment["contracts"]["tokens"].items()}
    if lc["currency"] not in tokens:
        raise ValueError(f"no settlement token deployed for {lc['currency']}")
    docs = {d["document_type"]: d for d in lc["required_documents"]}
    return {
        "lcId": lc["lc_number"],
        "parties": {
            "importer": actors["IMPORTER"], "applicantName": lc["applicant"]["name"],
            "applicantCountry": lc["applicant"]["country"],
            "exporter": actors["EXPORTER"], "beneficiaryName": lc["beneficiary"]["name"],
            "beneficiaryCountry": lc["beneficiary"]["country"],
            "issuingBank": actors["ISSUING_BANK"], "issuingBankName": lc["issuing_bank"],
            "advisingBank": actors["ADVISING_BANK"], "advisingBankName": lc["advising_bank"],
        },
        "financials": {
            "currency": lc["currency"], "settlementToken": tokens[lc["currency"]],
            "amountUnits": str(units_from_decimal(lc["amount"])),
            "amountToleranceBps": round(float(lc["amount_tolerance_pct"]) * 100),
            "quantityToleranceBps": round(float(lc["quantity_tolerance_pct"]) * 100),
        },
        "goods": {
            "description": lc["goods"]["description"], "acceptedAliases": lc["goods"]["accepted_aliases"],
            "hsCode": lc["goods"]["hs_code"], "quantity": str(int(lc["goods"]["quantity"])),
            "unit": lc["goods"]["unit"], "unitPriceUnits": str(units_from_decimal(lc["goods"]["unit_price"])),
            "countryOfOrigin": lc["goods"]["country_of_origin"],
        },
        "shipment": {
            "portOfLoading": lc["shipment"]["port_of_loading"], "portOfDischarge": lc["shipment"]["port_of_discharge"],
            "incoterm": lc["shipment"]["incoterm"],
            "partialShipmentsAllowed": lc["shipment"]["partial_shipments"] == "ALLOWED",
            "transshipmentAllowed": lc["shipment"]["transshipment"] == "ALLOWED",
        },
        "timeline": {
            "issueDate": str(_start_of_day(lc["issue_date"])),
            "latestShipmentDate": str(_start_of_day(lc["latest_shipment_date"])),
            "expiryTimestamp": str(_end_of_day(lc["expiry_date"])),
            "presentationDays": int(lc["presentation_days"]),
        },
        "requiredDocuments": [
            {"docType": DOCUMENT_TYPES.index(t), "minimumCount": int(d["minimum_count"]),
             "minimumOriginals": int(d.get("minimum_originals") or 1)}
            for t, d in docs.items()
        ],
        "specialConditions": lc["special_conditions"],
    }


def sample_summary(case_id: str, deployment: dict[str, Any]) -> dict[str, Any]:
    case = load_case(case_id)
    return {"case_id": case_id, "submission_date": case["submission_date"], "lc": case["lc"],
            "documents": [{k: d.get(k) for k in ("document_id", "document_type", "file_name", "mime_type")}
                          for d in case["documents"]],
            "create_lc_params": create_lc_params(case_id, deployment)}


def sample_document_files(case_id: str) -> list[tuple[dict[str, Any], bytes]]:
    """Return (manifest entry, bytes) for every document of a sample case."""
    case_dir = _case_dir(case_id)
    case = json.loads((case_dir / "input.json").read_text(encoding="utf-8"))
    replacements = {}
    if case_id.endswith("-CORRECTED"):
        manifest = json.loads((demo_root() / case_id / "manifest.json").read_text(encoding="utf-8"))
        replacements = manifest["replaces"]
    files = []
    for doc in case["documents"]:
        if doc["document_id"] in replacements:
            path = demo_root() / case_id / replacements[doc["document_id"]]["file_name"]
        else:
            path = (case_dir / doc["file_name"]).resolve()
            if not path.is_relative_to(case_dir.resolve()):
                raise ValueError("unsafe path in sample manifest")
        files.append((doc, path.read_bytes()))
    return files


def pin_sample_documents(case_id: str, ipfs) -> list[dict[str, Any]]:
    """Validate and pin a sample's documents; returns on-chain registration entries."""
    entries = []
    for doc, data in sample_document_files(case_id):
        entries.append(register_document(data, doc["document_id"], doc["document_type"], ipfs,
                                         file_name=Path(doc["file_name"]).name))
    return entries


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
