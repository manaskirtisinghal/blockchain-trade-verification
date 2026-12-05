"""Verify the active document submission of an on-chain LC.

  chain terms + submission ──► fetch documents from IPFS by CID
        │                       (bytes re-hashed against the on-chain SHA-256)
        ▼
  deterministic rules (+ OCR/LLM extraction)  ──► official dataset result
        │
        ├─► innovation: duplicate invoice, cross-document analysis, risk score
        ├─► AI assessment (narrative + confidence, separate from rules)
        ▼
  canonical JSON report ──► pinned to IPFS ──► recordVerification(reportHash,
  reportUri, outcome, codes, aiSummaryHash, aiConfidenceBps) signed by VERIFIER

The on-chain outcome is PASS / FAIL / REVIEW only; the issuing bank still has
to approve or dispute, and the contract still enforces payout conditions.
"""

from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timezone
from typing import Any

from genai.assessment import explain
from genai.dispute_assistant import assist
from genai.document_pipeline import verify_case_documents
from innovation import cross_document, risk
from innovation.duplicates import InvoiceRegistry
from integrations.ipfs import IPFSClient, IPFSError, cid_from_uri
from integrations.tradechain import OUTCOME_CODES, ChainError, TradeChainClient, units_from_decimal
from reports.report_builder import build_internal_report
from reports.report_hash import canonical_json

logger = logging.getLogger(__name__)
REPORT_SCHEMA_VERSION = "tradechain-verification-report/1"


class VerificationError(RuntimeError):
    """Raised with a client-safe message when verification cannot proceed."""


def _bytes32(hex_digest: str) -> bytes:
    return bytes.fromhex(hex_digest.removeprefix("0x"))


class LCVerificationService:
    def __init__(self, chain: TradeChainClient, ipfs: IPFSClient, registry: InvoiceRegistry, llm: Any | None):
        self.chain, self.ipfs, self.registry, self.llm = chain, ipfs, registry, llm

    def _fetch_documents(self, case: dict[str, Any]) -> tuple[dict[str, bytes], list[dict[str, Any]]]:
        contents, problems = {}, []
        for doc in case["documents"]:
            try:
                contents[doc["document_id"]] = self.ipfs.cat(cid_from_uri(doc["storage_uri"]))
            except (IPFSError, ValueError) as exc:
                # Missing bytes are an ingestion error (reviewed), never silently skipped.
                problems.append({"document_id": doc["document_id"], "error": str(exc)})
        return contents, problems

    def verify(self, lc_id: str, *, record_on_chain: bool = True) -> dict[str, Any]:
        try:
            case = self.chain.build_case_input(lc_id)
        except ChainError as exc:
            raise VerificationError(str(exc)) from exc
        chain_ctx = case.pop("_chain")
        overview, submission = chain_ctx["overview"], chain_ctx["submission"]
        version = case["document_version"]
        if record_on_chain and overview["stateName"] != "UNDER_REVIEW":
            raise VerificationError(
                f"LC is {overview['stateName']}; the issuing bank must begin review before a result is recorded")

        contents, fetch_problems = self._fetch_documents(case)
        processed = verify_case_documents(case, contents, llm_client=self.llm)
        result, documents = processed["result"], processed["documents"]
        lc = case["lc"]

        # ---- innovation (reported separately from scored rule codes) ----
        invoice = result["extracted_fields"].get("commercial_invoice", {})
        invoice_doc = next((d for d in case["documents"] if d["document_type"] == "commercial_invoice"), None)
        duplicate = None
        if invoice_doc and invoice.get("invoice_number"):
            deployment = self.chain.deployment
            scope = ":".join(str(v) for v in (deployment.get("chainId"), deployment["contracts"]["TradeChainLC"],
                                              deployment.get("deployedAtIso"))).lower()
            duplicate = self.registry.check_and_record(lc_id, version, invoice, invoice_doc["sha256"], scope=scope)
            if duplicate["status"] == "FLAGGED":
                result["checks"].append({
                    "rule_id": "INN-DUP-001", "field": "commercial_invoice.invoice_number",
                    "expected": "Invoice not presented under another LC",
                    "actual": [m["other_lc_id"] for m in duplicate["matches"]],
                    "outcome": "REVIEW", "severity": "WARNING", "discrepancy_code": None,
                    "explanation": duplicate["explanation"],
                })
                if result["recommended_decision"] == "APPROVE":
                    result["recommended_decision"] = "MANUAL_REVIEW"
        xdoc = cross_document.analyze(result["extracted_fields"], case["submission_date"])
        risk_score = risk.score(result, documents, lc, case["submission_date"],
                                duplicate_check=duplicate, cross_document=xdoc)
        ai = explain(result, documents, lc, self.llm)
        result["ai_assessment"] = {"summary": ai["summary"], "confidence": float(ai["confidence"])}

        # ---- report ----
        report = build_internal_report(case, result)
        report.update({
            "schema": REPORT_SCHEMA_VERSION,
            "lc_id": lc_id,
            "submission_version": version,
            "bundle_hash": submission["bundleHash"],
            "presentation_date": case["submission_date"],
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "chain": {"chain_id": self.chain.deployment.get("chainId"),
                      "contract": self.chain.deployment["contracts"]["TradeChainLC"],
                      "verifier": self.chain.verifier_address},
            "lc_terms": lc,
            "documents": [{
                "document_id": d["document_id"], "document_type": d["document_type"],
                "storage_uri": next(m["storage_uri"] for m in case["documents"] if m["document_id"] == d["document_id"]),
                "sha256": d["ingestion"]["document_hash"], "integrity_status": d["ingestion"]["integrity_status"],
                "ingestion_status": d["ingestion"]["status"], "extraction_method": d["ingestion"]["extraction_method"],
                "ocr_passes": d["ocr_passes"], "width_px": d["ingestion"]["width_px"],
                "height_px": d["ingestion"]["height_px"], "warnings": d["ingestion"]["warnings"],
                "errors": d["ingestion"]["errors"], "fields": d["extraction"].get("fields", {}),
                "llm_fallback": d["extraction"].get("llm_fallback"),
            } for d in documents],
            "document_fetch_problems": fetch_problems,
            "dataset_result": result,
            "ai_assessment_detail": ai,
            "innovation": {"duplicate_invoice": duplicate, "cross_document": xdoc, "risk": risk_score},
        })
        body = canonical_json(report).encode("utf-8")
        report_hash = hashlib.sha256(body).hexdigest()
        try:
            cid = self.ipfs.add(body, filename=f"{lc_id}-v{version}-report.json")
        except IPFSError as exc:
            raise VerificationError(f"report could not be stored: {exc}") from exc
        report_uri = f"ipfs://{cid}"

        decision = result["recommended_decision"]
        tx_hash = None
        if record_on_chain:
            total = invoice.get("total_amount")
            params = {
                "lcId": lc_id,
                "submissionVersion": version,
                "bundleHash": _bytes32(submission["bundleHash"]),
                "outcome": OUTCOME_CODES[decision],
                "invoiceClaimUnits": units_from_decimal(total) if total is not None else 0,
                "discrepancyCodes": result["discrepancy_codes"],
                "reportHash": _bytes32(report_hash),
                "reportUri": report_uri,
                "aiSummaryHash": hashlib.sha256(ai["summary"].encode("utf-8")).digest(),
                "aiConfidenceBps": max(0, min(10_000, round(float(ai["confidence"]) * 10_000))),
            }
            rationale = (f"{decision}: " + (", ".join(result["discrepancy_codes"]) or "no discrepancies")
                         + f"; risk {risk_score['band']} ({risk_score['score']}); report {report_uri}")
            try:
                tx_hash = self.chain.record_verification(params, rationale[:500])
            except ChainError as exc:
                raise VerificationError(str(exc)) from exc
        return {
            "lc_id": lc_id,
            "submission_version": version,
            "recommended_decision": decision,
            "onchain_outcome": {"APPROVE": "PASS", "DISPUTE": "FAIL", "MANUAL_REVIEW": "REVIEW"}[decision],
            "discrepancy_codes": result["discrepancy_codes"],
            "report_hash": report_hash,
            "report_uri": report_uri,
            "transaction_hash": tx_hash,
            "recorded_on_chain": tx_hash is not None,
            "report": report,
        }

    def dispute_assistance(self, lc_id: str, version: int | None = None) -> dict[str, Any]:
        """Load the recorded report (hash-checked) and build a resolution plan."""
        try:
            overview = self.chain.overview(lc_id)
            version = version or overview["currentSubmissionVersion"]
            record = self.chain.verification(lc_id, version)
        except ChainError as exc:
            raise VerificationError(str(exc)) from exc
        if not record["reportUri"]:
            raise VerificationError("no verification has been recorded for this submission")
        try:
            body = self.ipfs.cat(cid_from_uri(record["reportUri"]))
        except (IPFSError, ValueError) as exc:
            raise VerificationError(f"report unavailable: {exc}") from exc
        if hashlib.sha256(body).hexdigest() != record["reportHash"].removeprefix("0x"):
            raise VerificationError("stored report does not match the on-chain reportHash")
        report = json.loads(body)
        plan = assist(report, self.llm)
        plan["report_uri"] = record["reportUri"]
        plan["lc_state"] = overview["stateName"]
        return plan
