"""web3.py adapter for the TradeChain contracts used by the verifier service.

Reads LC terms and the active document submission from the chain, converts
them to the dataset's ``case_input`` shape (so the same deterministic rules
run for on-chain LCs and for dataset cases), and records verification results
with the separately authorized VERIFIER key.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Any

from eth_account import Account
from web3 import Web3
from web3.exceptions import ContractCustomError, ContractLogicError

TOKEN_SCALE = Decimal(10) ** 6
DOCUMENT_TYPES = ["commercial_invoice", "packing_list", "bill_of_lading", "certificate_of_origin"]
LC_STATES = ["DRAFT", "ISSUED", "FUNDED", "DOCUMENTS_SUBMITTED", "UNDER_REVIEW", "APPROVED", "DISPUTED",
             "SETTLED", "EXPIRED"]
OUTCOME_CODES = {"APPROVE": 1, "DISPUTE": 2, "MANUAL_REVIEW": 3}  # PASS / FAIL / REVIEW

# Hardhat's publicly documented test account #5 (mnemonic "test test ... junk").
# It is NOT a secret and is only used when explicitly allowed on chain 31337.
_HARDHAT_ACCOUNT_5_KEY = "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba"


class ChainError(RuntimeError):
    """Raised for unreachable nodes, missing deployments or reverted calls."""


def units_from_decimal(value: Any) -> int:
    amount = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return int(amount * TOKEN_SCALE)


def decimal_from_units(units: int) -> float:
    return float((Decimal(units) / TOKEN_SCALE).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def iso_date(timestamp: int) -> str:
    return datetime.fromtimestamp(int(timestamp), tz=timezone.utc).date().isoformat()


def to_plain(value: Any) -> Any:
    """Convert web3 named tuples / bytes into JSON-friendly Python values."""
    if hasattr(value, "_asdict"):
        return {k: to_plain(v) for k, v in value._asdict().items()}
    if isinstance(value, (list, tuple)):
        return [to_plain(v) for v in value]
    if isinstance(value, (bytes, bytearray)):
        return "0x" + bytes(value).hex()
    return value


def terms_to_case_lc(terms: dict[str, Any]) -> dict[str, Any]:
    """Map on-chain LCTermsView to the dataset ``lc`` object."""
    parties, fin, goods = terms["parties"], terms["financials"], terms["goods"]
    shipment, timeline = terms["shipment"], terms["timeline"]
    quantity = goods["quantity"]
    return {
        "lc_number": terms["lcId"],
        "issue_date": iso_date(timeline["issueDate"]),
        "expiry_date": iso_date(timeline["expiryTimestamp"]),
        "latest_shipment_date": iso_date(timeline["latestShipmentDate"]),
        "presentation_days": int(timeline["presentationDays"]),
        "applicant": {"name": parties["applicantName"], "country": parties["applicantCountry"]},
        "beneficiary": {"name": parties["beneficiaryName"], "country": parties["beneficiaryCountry"]},
        "issuing_bank": parties["issuingBankName"],
        "advising_bank": parties["advisingBankName"],
        "currency": fin["currency"],
        "amount": decimal_from_units(fin["amountUnits"]),
        "amount_tolerance_pct": fin["amountToleranceBps"] / 100,
        "quantity_tolerance_pct": fin["quantityToleranceBps"] / 100,
        "goods": {
            "description": goods["description"],
            "accepted_aliases": list(goods["acceptedAliases"]),
            "hs_code": goods["hsCode"],
            "quantity": quantity,
            "unit": goods["unit"],
            "unit_price": decimal_from_units(goods["unitPriceUnits"]),
            "country_of_origin": goods["countryOfOrigin"],
        },
        "shipment": {
            "port_of_loading": shipment["portOfLoading"],
            "port_of_discharge": shipment["portOfDischarge"],
            "incoterm": shipment["incoterm"],
            "partial_shipments": "ALLOWED" if shipment["partialShipmentsAllowed"] else "NOT_ALLOWED",
            "transshipment": "ALLOWED" if shipment["transshipmentAllowed"] else "NOT_ALLOWED",
        },
        "required_documents": [
            {"document_type": DOCUMENT_TYPES[r["docType"]], "minimum_count": r["minimumCount"],
             **({"minimum_originals": r["minimumOriginals"]} if r["docType"] == 2 else {})}
            for r in terms["requiredDocuments"]
        ],
        "special_conditions": list(terms["specialConditions"]),
    }


def submission_to_documents(documents: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Map on-chain SubmittedDocument[] to the dataset document manifest."""
    out = []
    for doc in documents:
        entry = {
            "document_id": doc["documentId"],
            "document_type": DOCUMENT_TYPES[doc["docType"]],
            "file_name": doc["storageUri"],
            "mime_type": doc["mimeType"],
            "sha256": doc["sha256Hash"].removeprefix("0x").lower(),
            "storage_uri": doc["storageUri"],
        }
        if doc["mimeType"] in {"image/png", "image/jpeg"}:
            entry["width_px"], entry["height_px"] = doc["widthPx"], doc["heightPx"]
        out.append(entry)
    return out


class TradeChainClient:
    def __init__(self, rpc_url: str, deployment: dict[str, Any], abi_dir: Path,
                 verifier_key: str | None = None, web3: Web3 | None = None):
        self.w3 = web3 or Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
        self.deployment = deployment
        contracts = deployment["contracts"]
        self.lc = self.w3.eth.contract(address=Web3.to_checksum_address(contracts["TradeChainLC"]),
                                       abi=_load_abi(abi_dir, "TradeChainLC.json"), decode_tuples=True)
        self.vault = self.w3.eth.contract(address=Web3.to_checksum_address(contracts["TradeChainDocumentVault"]),
                                          abi=_load_abi(abi_dir, "TradeChainDocumentVault.json"), decode_tuples=True)
        self._verifier = Account.from_key(verifier_key) if verifier_key else None

    @classmethod
    def from_environment(cls) -> "TradeChainClient":
        deployment_file = Path(os.getenv("DEPLOYMENT_FILE", "code/blockchain/deployments/localhost.json"))
        try:
            deployment = json.loads(deployment_file.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise ChainError(f"deployment manifest unavailable: {deployment_file.name}") from exc
        key = os.getenv("VERIFIER_PRIVATE_KEY", "").strip() or None
        if key is None and os.getenv("ALLOW_HARDHAT_DEV_KEYS", "false").lower() == "true" \
                and int(deployment.get("chainId", 0)) == 31337:
            key = _HARDHAT_ACCOUNT_5_KEY
        return cls(os.getenv("BLOCKCHAIN_RPC_URL", "http://127.0.0.1:8545"), deployment,
                   Path(os.getenv("TRADECHAIN_ABI_DIR", "code/blockchain/abi")), key)

    # ------------------------------------------------------------------ reads
    def _call(self, fn) -> Any:
        try:
            return to_plain(fn.call())
        except (ContractLogicError, ContractCustomError) as exc:
            raise ChainError(f"contract call reverted: {exc}") from exc
        except Exception as exc:  # connection errors from the provider
            raise ChainError(f"chain unavailable: {type(exc).__name__}") from exc

    def overview(self, lc_id: str) -> dict[str, Any]:
        if not self._call(self.lc.functions.lcExists(lc_id)):
            raise ChainError(f"LC {lc_id} does not exist")
        data = self._call(self.lc.functions.getLCOverview(lc_id))
        data["stateName"] = LC_STATES[data["state"]]
        return data

    def terms(self, lc_id: str) -> dict[str, Any]:
        return self._call(self.vault.functions.getLCTerms(lc_id))

    def submission(self, lc_id: str, version: int) -> dict[str, Any]:
        return self._call(self.vault.functions.getSubmission(lc_id, version))

    def submission_documents(self, lc_id: str, version: int) -> list[dict[str, Any]]:
        return self._call(self.vault.functions.getSubmissionDocuments(lc_id, version))

    def verification(self, lc_id: str, version: int) -> dict[str, Any]:
        return self._call(self.vault.functions.getVerification(lc_id, version))

    def build_case_input(self, lc_id: str) -> dict[str, Any]:
        """Assemble the dataset-shaped case for the active submission version."""
        overview = self.overview(lc_id)
        version = overview["currentSubmissionVersion"]
        if version == 0:
            raise ChainError("no documents have been submitted for this LC")
        submission = self.submission(lc_id, version)
        documents = submission_to_documents(self.submission_documents(lc_id, version))
        return {
            "case_id": f"{lc_id}-v{version}",
            # Presentation date = the on-chain submission time of this version.
            "submission_date": iso_date(submission["submittedAt"]),
            "lifecycle_state": overview["stateName"],
            "lc": terms_to_case_lc(self.terms(lc_id)),
            "documents": documents,
            "terms_version": overview["amendmentCount"],
            "document_version": version,
            "_chain": {"overview": overview, "submission": submission},
        }

    # ----------------------------------------------------------------- writes
    @property
    def verifier_address(self) -> str | None:
        return self._verifier.address if self._verifier else None

    def record_verification(self, params: dict[str, Any], rationale: str) -> str:
        """Send recordVerification signed by the VERIFIER key; returns the tx hash."""
        if self._verifier is None:
            raise ChainError("VERIFIER_PRIVATE_KEY is not configured")
        fn = self.lc.functions.recordVerification(params, rationale)
        try:
            # Node estimates for this cross-contract write have proven exact to
            # the gas unit, leaving no margin; add headroom (unused gas is refunded).
            estimate = fn.estimate_gas({"from": self._verifier.address})
            tx = fn.build_transaction({
                "from": self._verifier.address,
                "nonce": self.w3.eth.get_transaction_count(self._verifier.address, "pending"),
                "chainId": self.w3.eth.chain_id,
                "gas": int(estimate * 1.3) + 50_000,
            })
            signed = self._verifier.sign_transaction(tx)
            tx_hash = self.w3.eth.send_raw_transaction(signed.raw_transaction)
            receipt = self.w3.eth.wait_for_transaction_receipt(tx_hash, timeout=60)
        except (ContractLogicError, ContractCustomError) as exc:
            raise ChainError(f"recordVerification reverted: {exc}") from exc
        except Exception as exc:
            raise ChainError(f"recordVerification failed: {type(exc).__name__}: {exc}") from exc
        if receipt["status"] != 1:
            raise ChainError("recordVerification transaction failed")
        return "0x" + bytes(tx_hash).hex().removeprefix("0x")

    def chain_time(self) -> int:
        return int(self.w3.eth.get_block("latest")["timestamp"])


def _load_abi(abi_dir: Path, name: str) -> list[dict[str, Any]]:
    data = json.loads((abi_dir / name).read_text(encoding="utf-8"))
    return data["abi"] if isinstance(data, dict) else data
