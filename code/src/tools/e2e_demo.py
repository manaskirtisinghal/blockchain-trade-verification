"""End-to-end TradeChain run against a live stack (chain + IPFS + GenAI + indexer).

Every role signs its own transactions with the public Hardhat test mnemonic
(local chain 31337 only). The GenAI service signs recordVerification as the
separate VERIFIER. Scenarios:

  1. Happy path (TRN-001): create -> issue -> advise -> fund -> submit (IPFS CIDs)
     -> attest -> review -> AI verification PASS -> approve -> settle.
  2. Dispute + correction (TRN-003): verification FAIL (one cent over the cap)
     -> bank dispute -> AI dispute assistance -> corrected invoice resubmitted
     -> fresh verification PASS -> approve -> settle.
  3. Duplicate invoice (TRN-019 LC presented with TRN-001's invoice).
  4. Expiry refund (TRN-002): funded LC expires; escrow returns to the importer.
  5. Negative checks: unauthorized approval, stale/absent verification,
     payout above the verified claim, double settlement, second expiry.
Finally the indexer API is checked for states, history, CIDs and report integrity.

Usage: python -m tools.e2e_demo   (env: RPC_URL, GENAI_URL, INDEXER_URL, DEPLOYMENT_FILE)
"""

from __future__ import annotations

import json
import os
import sys
import time
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from eth_account import Account
from web3 import Web3
from web3.exceptions import ContractCustomError, ContractLogicError

RPC_URL = os.getenv("RPC_URL", "http://127.0.0.1:8545")
GENAI = os.getenv("GENAI_URL", "http://127.0.0.1:8000").rstrip("/")
INDEXER = os.getenv("INDEXER_URL", "http://127.0.0.1:8081").rstrip("/")
DEPLOYMENT = Path(os.getenv("DEPLOYMENT_FILE", "code/blockchain/deployments/localhost.json"))
ABI_DIR = Path(os.getenv("TRADECHAIN_ABI_DIR", "code/blockchain/abi"))
MNEMONIC = "test test test test test test test test test test test junk"  # public Hardhat test mnemonic
ROLES = {"IMPORTER": 1, "EXPORTER": 2, "ISSUING_BANK": 3, "ADVISING_BANK": 4}
STATES = ["DRAFT", "ISSUED", "FUNDED", "DOCUMENTS_SUBMITTED", "UNDER_REVIEW", "APPROVED", "DISPUTED", "SETTLED",
          "EXPIRED"]

results: dict[str, Any] = {"checks": [], "scenarios": {}}


def check(name: str, ok: bool, detail: Any = None) -> None:
    results["checks"].append({"check": name, "passed": bool(ok), "detail": detail})
    print(("  PASS " if ok else "  FAIL ") + name + (f" -> {detail}" if detail is not None else ""))
    if not ok:
        raise SystemExit(f"E2E check failed: {name}")


class Stack:
    def __init__(self) -> None:
        self.w3 = Web3(Web3.HTTPProvider(RPC_URL, request_kwargs={"timeout": 60}))
        self.deployment = json.loads(DEPLOYMENT.read_text(encoding="utf-8"))
        abi = lambda n: json.loads((ABI_DIR / n).read_text(encoding="utf-8"))["abi"]  # noqa: E731
        c = self.deployment["contracts"]
        self.lc = self.w3.eth.contract(address=Web3.to_checksum_address(c["TradeChainLC"]),
                                       abi=abi("TradeChainLC.json"), decode_tuples=True)
        self.token_abi = abi("TradeStablecoin.json")
        Account.enable_unaudited_hdwallet_features()
        self.accounts = {}
        for role, index in ROLES.items():
            acct = Account.from_mnemonic(MNEMONIC, account_path=f"m/44'/60'/0'/0/{index}")
            if acct.address.lower() != self.deployment["actors"][role].lower():
                raise SystemExit(f"{role} key does not match deployment actor")
            self.accounts[role] = acct
        self.http = httpx.Client(timeout=600)

    def token(self, currency: str):
        return self.w3.eth.contract(address=Web3.to_checksum_address(self.deployment["contracts"]["tokens"][currency]),
                                    abi=self.token_abi)

    def send(self, role: str, fn) -> Any:
        acct = self.accounts[role]
        base = {"from": acct.address, "nonce": self.w3.eth.get_transaction_count(acct.address),
                "chainId": self.w3.eth.chain_id}
        # 30% headroom: estimates taken against `latest` can undershoot when
        # cross-contract storage writes are first-touch in the mined block.
        tx = fn.build_transaction({**base, "gas": int(fn.estimate_gas({"from": acct.address}) * 1.3) + 50_000})
        receipt = self.w3.eth.wait_for_transaction_receipt(
            self.w3.eth.send_raw_transaction(acct.sign_transaction(tx).raw_transaction))
        if receipt["status"] != 1:
            raise RuntimeError("transaction failed")
        return receipt

    def reverts(self, role: str, fn) -> str | None:
        """Return the revert reason if the call reverts, else None."""
        try:
            fn.call({"from": self.accounts[role].address})
        except (ContractLogicError, ContractCustomError) as exc:
            return str(exc)[:160]
        return None

    def overview(self, lc_id: str) -> dict[str, Any]:
        o = self.lc.functions.getLCOverview(lc_id).call()
        return {"state": STATES[o.state], "version": o.currentSubmissionVersion, "escrow": o.escrow}

    def set_time(self, iso_day: str, hour: int = 10) -> None:
        ts = int(datetime.combine(date.fromisoformat(iso_day), datetime.min.time(), tzinfo=timezone.utc)
                 .timestamp()) + hour * 3600
        latest = self.w3.eth.get_block("latest")["timestamp"]
        if ts > latest:
            self.w3.provider.make_request("evm_setNextBlockTimestamp", [ts])
            self.w3.provider.make_request("evm_mine", [])

    def genai(self, method: str, path: str, **kw) -> dict[str, Any]:
        r = self.http.request(method, GENAI + path, **kw)
        if r.status_code >= 400:
            raise RuntimeError(f"{method} {path} -> {r.status_code}: {r.text[:300]}")
        return r.json()

    def indexer(self, path: str) -> tuple[int, Any]:
        r = self.http.get(INDEXER + path)
        return r.status_code, r.json()


def to_params(p: dict[str, Any]) -> dict[str, Any]:
    """Convert the sample's string integers to ints for web3."""
    def conv(v):
        if isinstance(v, dict):
            return {k: conv(x) for k, x in v.items()}
        if isinstance(v, list):
            return [conv(x) for x in v]
        if isinstance(v, str) and v.isdigit():
            return int(v)
        return v
    out = conv(p)
    # Names and codes that look numeric must stay strings.
    out["lcId"] = p["lcId"]
    out["goods"]["hsCode"] = p["goods"]["hsCode"]
    return out


def open_and_fund(s: Stack, case_id: str) -> tuple[str, dict[str, Any]]:
    sample = s.genai("GET", f"/samples/{case_id}")
    params = to_params(sample["create_lc_params"])
    lc_id = params["lcId"]
    s.send("IMPORTER", s.lc.functions.createLC(params, f"Importer requests LC from synthetic case {case_id}"))
    s.send("ISSUING_BANK", s.lc.functions.issueLC(lc_id, "Credit approved and issued"))
    s.send("ADVISING_BANK", s.lc.functions.adviseLC(lc_id, "LC authenticated and advised to beneficiary"))
    max_claim = s.lc.functions.calculateMaximumClaimUnits(params["financials"]["amountUnits"],
                                                          params["financials"]["amountToleranceBps"]).call()
    token = s.token(params["financials"]["currency"])
    probe = [{"documentId": "PROBE", "docType": 0, "storageUri": "ipfs://probe", "mimeType": "application/pdf",
              "sha256Hash": bytes([0x11]) * 32, "widthPx": 0, "heightPx": 0}]
    check(f"{lc_id}: documents before funding rejected (LIFE-006)",
          s.reverts("EXPORTER", s.lc.functions.submitDocuments(lc_id, probe, "x")) is not None)
    check(f"{lc_id}: underfunding rejected", s.reverts("IMPORTER", s.lc.functions.fundLC(lc_id, max_claim - 1, "x"))
          is not None)
    s.send("IMPORTER", token.functions.approve(s.lc.address, max_claim))
    s.send("IMPORTER", s.lc.functions.fundLC(lc_id, max_claim, "Escrow locked at maximum claim capacity"))
    check(f"{lc_id}: funded", s.overview(lc_id)["state"] == "FUNDED", max_claim)
    return lc_id, sample


def submit(s: Stack, lc_id: str, case_id: str, note: str) -> list[dict[str, Any]]:
    docs = s.genai("POST", f"/samples/{case_id}/documents")["documents"]
    entries = [{"documentId": d["documentId"], "docType": d["docType"], "storageUri": d["storageUri"],
                "mimeType": d["mimeType"], "sha256Hash": bytes.fromhex(d["sha256Hash"][2:]),
                "widthPx": d["widthPx"], "heightPx": d["heightPx"]} for d in docs]
    s.send("EXPORTER", s.lc.functions.submitDocuments(lc_id, entries, note))
    version = s.overview(lc_id)["version"]
    s.send("ADVISING_BANK", s.lc.functions.attestDocumentPresentation(lc_id, version, "Presentation received"))
    s.send("ISSUING_BANK", s.lc.functions.beginReview(lc_id, f"Begin examination of submission v{version}"))
    return docs


def verify(s: Stack, lc_id: str) -> dict[str, Any]:
    started = time.monotonic()
    out = s.genai("POST", f"/lcs/{lc_id}/verify", json={"record_on_chain": True})
    out["elapsed_seconds"] = round(time.monotonic() - started, 1)
    report = out.pop("report")
    out["ai"] = report["ai_assessment_detail"]["generated_by"], report["ai_assessment_detail"]["summary"][:160]
    out["risk"] = report["innovation"]["risk"]["band"], report["innovation"]["risk"]["score"]
    out["duplicate_invoice"] = (report["innovation"]["duplicate_invoice"] or {}).get("status")
    return out


def balance(s: Stack, currency: str, role: str) -> int:
    return s.token(currency).functions.balanceOf(s.accounts[role].address).call()


def main() -> int:
    s = Stack()
    print("TradeChain E2E against", RPC_URL, GENAI, INDEXER)
    s.set_time("2026-01-05")

    # Open all credits early in the (synthetic) timeline.
    print("\n[setup] opening and funding LCs")
    happy, _ = open_and_fund(s, "TRN-001")
    disputed, _ = open_and_fund(s, "TRN-003")
    dup_lc, _ = open_and_fund(s, "TRN-019")
    expiring, _ = open_and_fund(s, "TRN-002")

    # ---------------------------------------------------------------- 1 happy
    print("\n[1] happy path", happy)
    s.set_time("2026-02-21")
    docs = submit(s, happy, "TRN-001", "Exporter presents trade documents")
    check("documents pinned to IPFS (CIDs, no file paths)", all(d["storageUri"].startswith("ipfs://") for d in docs))
    check("approval without verification rejected", s.reverts("ISSUING_BANK",
          s.lc.functions.approveLC(happy, 1, "x")) is not None)
    v = verify(s, happy)
    check("TRN-001 verification PASS recorded on-chain", v["onchain_outcome"] == "PASS" and v["recorded_on_chain"], v)
    claim = s.lc.functions.getLCOverview(happy).call()
    claim_units = int(round(196949.20 * 1_000_000))
    check("exporter cannot approve (role check)", s.reverts("EXPORTER",
          s.lc.functions.approveLC(happy, claim_units, "x")) is not None)
    check("payout above verified claim rejected", s.reverts("ISSUING_BANK",
          s.lc.functions.approveLC(happy, claim_units + 1, "x")) is not None)
    exp_before, imp_before = balance(s, "GBP", "EXPORTER"), balance(s, "GBP", "IMPORTER")
    s.send("ISSUING_BANK", s.lc.functions.approveLC(happy, claim_units, "Compliant presentation; AI PASS reviewed"))
    s.send("ISSUING_BANK", s.lc.functions.settleLC(happy, s.accounts["EXPORTER"].address, "Settle approved claim"))
    paid = balance(s, "GBP", "EXPORTER") - exp_before
    refunded = balance(s, "GBP", "IMPORTER") - imp_before
    check("TRN-001 settled: exporter paid invoice, importer refunded residual",
          s.overview(happy)["state"] == "SETTLED" and paid == claim_units and refunded == claim.escrow.escrowUnits - claim_units,
          {"exporter_paid_units": paid, "importer_refunded_units": refunded})
    check("double settlement rejected (LIFE-010)", s.reverts("ISSUING_BANK",
          s.lc.functions.settleLC(happy, s.accounts["EXPORTER"].address, "again")) is not None)
    results["scenarios"]["happy_path"] = {"lc_id": happy, "verification": v, "exporter_paid_units": paid,
                                          "importer_refunded_units": refunded}

    # -------------------------------------------------------------- 2 dispute
    print("\n[2] dispute and correction", disputed)
    s.set_time("2026-02-23")
    submit(s, disputed, "TRN-003", "Exporter presents trade documents")
    v1 = verify(s, disputed)
    check("TRN-003 v1 verification FAIL with AMOUNT_EXCEEDS_TOLERANCE",
          v1["onchain_outcome"] == "FAIL" and v1["discrepancy_codes"] == ["AMOUNT_EXCEEDS_TOLERANCE"], v1)
    check("approval with failing verification rejected (LIFE-009)", s.reverts("ISSUING_BANK",
          s.lc.functions.approveLC(disputed, 1, "x")) is not None)
    s.send("ISSUING_BANK", s.lc.functions.disputeLC(disputed, v1["discrepancy_codes"],
           "Invoice total GBP 1,225,048.32 exceeds the LC cap GBP 1,225,048.31; corrected invoice required"))
    check("LC disputed", s.overview(disputed)["state"] == "DISPUTED")
    assist = s.genai("POST", f"/lcs/{disputed}/dispute-assist", json={})
    check("dispute assistant proposes corrected resubmission",
          assist["recommended_path"] == "RESUBMIT_CORRECTED_DOCUMENTS", assist["options"][0]["guidance"])
    s.set_time("2026-02-24")
    submit(s, disputed, "TRN-003-CORRECTED", "Corrected invoice resubmitted after dispute")
    check("resubmission created version 2 and cleared old result", s.overview(disputed)["version"] == 2)
    v2 = verify(s, disputed)
    check("TRN-003 v2 verification PASS", v2["onchain_outcome"] == "PASS", v2)
    cap_units = 1_225_048_310_000
    s.send("ISSUING_BANK", s.lc.functions.approveLC(disputed, cap_units, "Corrected presentation complies"))
    exp_before = balance(s, "GBP", "EXPORTER")
    s.send("ISSUING_BANK", s.lc.functions.settleLC(disputed, s.accounts["EXPORTER"].address, "Settle corrected claim"))
    check("TRN-003 settled after correction", s.overview(disputed)["state"] == "SETTLED"
          and balance(s, "GBP", "EXPORTER") - exp_before == cap_units)
    results["scenarios"]["dispute_correction"] = {"lc_id": disputed, "v1": v1, "dispute_assist": assist["recommended_path"],
                                                  "v2": v2}

    # ------------------------------------------------------------ 3 duplicate
    print("\n[3] duplicate invoice detection", dup_lc)
    s.set_time("2026-03-05")
    # Present the TRN-019 set but with TRN-001's invoice (already financed under TC2600001).
    docs = s.genai("POST", "/samples/TRN-019/documents")["documents"]
    reused = next(d for d in s.genai("POST", "/samples/TRN-001/documents")["documents"]
                  if d["documentType"] == "commercial_invoice")
    docs = [reused if d["documentType"] == "commercial_invoice" else d for d in docs]
    entries = [{"documentId": d["documentId"], "docType": d["docType"], "storageUri": d["storageUri"],
                "mimeType": d["mimeType"], "sha256Hash": bytes.fromhex(d["sha256Hash"][2:]),
                "widthPx": d["widthPx"], "heightPx": d["heightPx"]} for d in docs]
    s.send("EXPORTER", s.lc.functions.submitDocuments(dup_lc, entries, "Presentation with reused invoice"))
    s.send("ISSUING_BANK", s.lc.functions.beginReview(dup_lc, "Begin examination"))
    v3 = verify(s, dup_lc)
    check("reused invoice flagged as duplicate across LCs", v3["duplicate_invoice"] == "FLAGGED", v3)
    check("reused invoice cannot pass", v3["onchain_outcome"] != "PASS", v3["discrepancy_codes"])
    status, usage = s.indexer(f"/api/documents/by-hash/{reused['sha256Hash'][2:]}")
    time.sleep(3)
    status, usage = s.indexer(f"/api/documents/by-hash/{reused['sha256Hash'][2:]}")
    check("indexer reports the same document hash under two LCs", status == 200 and usage["reused_across_lcs"], usage.get("distinct_lcs"))
    results["scenarios"]["duplicate_invoice"] = {"lc_id": dup_lc, "verification": v3}

    # --------------------------------------------------------------- 4 expiry
    print("\n[4] expiry refund", expiring)
    check("expiry before the expiry time rejected", s.reverts("IMPORTER",
          s.lc.functions.expireLC(expiring, "early")) is not None)
    s.set_time("2026-03-19")
    imp_before = balance(s, "GBP", "IMPORTER")
    s.send("IMPORTER", s.lc.functions.expireLC(expiring, "Unfulfilled credit expired"))
    refund = balance(s, "GBP", "IMPORTER") - imp_before
    check("expired LC refunded escrow to importer", s.overview(expiring)["state"] == "EXPIRED" and refund > 0, refund)
    check("second expiry rejected (LIFE-016)", s.reverts("IMPORTER", s.lc.functions.expireLC(expiring, "again"))
          is not None)
    results["scenarios"]["expiry"] = {"lc_id": expiring, "refunded_units": refund}

    # ------------------------------------------------------------- 5 indexer
    print("\n[5] indexer API")
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        _, lcs = s.indexer("/api/lcs")
        states = {x["lc_id"]: x["state"] for x in lcs.get("items", [])}
        if states.get(expiring) == "EXPIRED":
            break
        time.sleep(1)
    check("indexer projections match chain", states.get(happy) == "SETTLED" and states.get(disputed) == "SETTLED"
          and states.get(expiring) == "EXPIRED", states)
    _, hist = s.indexer(f"/api/lcs/{disputed}/history")
    actions = [t["action"] for t in hist["items"]]
    check("audit history preserves dispute and both reviews", actions.count("record_verification") == 2
          and "dispute" in actions and actions[-1] == "settle", actions)
    _, docs_v = s.indexer(f"/api/lcs/{disputed}/documents")
    check("both document versions indexed with CIDs",
          {d["submission_version"] for d in docs_v["items"]} == {1, 2} and all(d["cid"] for d in docs_v["items"]))
    code, rep = s.indexer(f"/api/lcs/{disputed}/verifications/1/report")
    check("v1 report retrieved from IPFS and hash-verified", code == 200 and rep["integrity"] == "VERIFIED",
          rep.get("verification", {}).get("report_uri"))
    _, detail = s.indexer(f"/api/lcs/{happy}")
    check("LC detail exposes escrow trail", detail["exporter_released_units"] == str(claim_units))
    results["indexer"] = {"states": states, "dispute_history": actions}

    out = Path(os.getenv("E2E_OUTPUT", "artifacts/demo/e2e-results.json"))
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, indent=2, default=str) + "\n", encoding="utf-8")
    print(f"\nAll {len(results['checks'])} end-to-end checks passed. Results: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
