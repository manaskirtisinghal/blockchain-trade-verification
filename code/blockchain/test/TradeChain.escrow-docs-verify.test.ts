import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keccak256, toHex } from "viem";
import {
  ActorRole,
  DocumentType,
  LCState,
  VerificationOutcome,
  deployTradeChainFixture,
} from "./helpers/setupTradeChain.js";

describe("TradeChain — Escrow, Documents, AI Verification, Disputes, Settlement & Security", function () {
  it("enforces strict escrow funding rules, counterparty isolation, and demo faucet limits", async function () {
    const {
      viem,
      admin,
      importer,
      otherImporter,
      exporter,
      outsider,
      issuingBank,
      mUSD,
      tradeChainLC,
      buildSampleLCParams,
    } = await deployTradeChainFixture();

    await tradeChainLC.write.createLC(
      [buildSampleLCParams({ lcId: "LC-ESCROW-01" }), "Create"],
      { account: importer.account },
    );

    // Cannot fund while still in DRAFT
    await mUSD.write.approve([tradeChainLC.address, 105_000_000_000n], {
      account: importer.account,
    });
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.fundLC(
        ["LC-ESCROW-01", 105_000_000_000n, "Premature fund"],
        { account: importer.account },
      ),
      tradeChainLC,
      "InvalidState",
    );

    await tradeChainLC.write.issueLC(["LC-ESCROW-01", "Issue"], {
      account: issuingBank.account,
    });

    // Different registered importer (not assigned to this LC) cannot fund it
    await mUSD.write.mint([otherImporter.account.address, 105_000_000_000n], {
      account: admin.account,
    });
    await mUSD.write.approve([tradeChainLC.address, 105_000_000_000n], {
      account: otherImporter.account,
    });
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.fundLC(
        ["LC-ESCROW-01", 105_000_000_000n, "Wrong importer"],
        { account: otherImporter.account },
      ),
      tradeChainLC,
      "UnauthorizedRole",
    );

    // Exporter cannot fund
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.fundLC(
        ["LC-ESCROW-01", 105_000_000_000n, "Exporter try"],
        { account: exporter.account },
      ),
      tradeChainLC,
      "UnauthorizedRole",
    );

    // Underfunding and overfunding both revert with FundingAmountMismatch
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.fundLC(
        ["LC-ESCROW-01", 100_000_000_000n, "Underfunded"],
        { account: importer.account },
      ),
      tradeChainLC,
      "FundingAmountMismatch",
    );
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.fundLC(
        ["LC-ESCROW-01", 106_000_000_000n, "Overfunded"],
        { account: importer.account },
      ),
      tradeChainLC,
      "FundingAmountMismatch",
    );

    // Exact maximumClaimUnits succeeds and locks tokens in contract
    const beforeBal = await mUSD.read.balanceOf([importer.account.address]);
    await tradeChainLC.write.fundLC(
      ["LC-ESCROW-01", 105_000_000_000n, "Lock full tolerance capacity"],
      { account: importer.account },
    );
    const afterBal = await mUSD.read.balanceOf([importer.account.address]);
    assert.equal(beforeBal - afterBal, 105_000_000_000n);
    assert.equal(
      await mUSD.read.balanceOf([tradeChainLC.address]),
      105_000_000_000n,
    );

    const escrow = await tradeChainLC.read.getEscrowStatus(["LC-ESCROW-01"]);
    assert.equal(escrow.depositedUnits, 105_000_000_000n);
    assert.equal(escrow.escrowUnits, 105_000_000_000n);

    // Cannot fund twice
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.fundLC(
        ["LC-ESCROW-01", 105_000_000_000n, "Double fund"],
        { account: importer.account },
      ),
      tradeChainLC,
      "InvalidState",
    );

    // TradeStablecoin faucet controls
    await mUSD.write.claimDemoFunds([250_000_000n], {
      account: outsider.account,
    });
    assert.equal(
      await mUSD.read.balanceOf([outsider.account.address]),
      250_000_000n,
    );
    await mUSD.write.setFaucetEnabled([false], { account: admin.account });
    await viem.assertions.revertWithCustomError(
      mUSD.write.claimDemoFunds([250_000_000n], { account: outsider.account }),
      mUSD,
      "FaucetDisabled",
    );
  });

  it("registers versioned off-chain document manifests, checks completeness, and supports advising attestation", async function () {
    const {
      viem,
      importer,
      exporter,
      otherExporter,
      issuingBank,
      advisingBank,
      mUSD,
      documentVault,
      tradeChainLC,
      buildSampleLCParams,
      buildSampleDocuments,
    } = await deployTradeChainFixture();

    await tradeChainLC.write.createLC(
      [buildSampleLCParams({ lcId: "LC-DOCS-01" }), "Create"],
      { account: importer.account },
    );
    await tradeChainLC.write.issueLC(["LC-DOCS-01", "Issue"], {
      account: issuingBank.account,
    });
    await mUSD.write.approve([tradeChainLC.address, 105_000_000_000n], {
      account: importer.account,
    });
    await tradeChainLC.write.fundLC(
      ["LC-DOCS-01", 105_000_000_000n, "Fund"],
      { account: importer.account },
    );

    // Reject empty document list
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.submitDocuments(["LC-DOCS-01", [], "Empty"], {
        account: exporter.account,
      }),
      documentVault,
      "EmptyDocumentSubmission",
    );

    // Reject zero sha256Hash
    const badDocs = buildSampleDocuments("BAD");
    badDocs[0].sha256Hash =
      "0x0000000000000000000000000000000000000000000000000000000000000000";
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.submitDocuments(["LC-DOCS-01", badDocs, "Zero hash"], {
        account: exporter.account,
      }),
      documentVault,
      "InvalidDocumentEntry",
    );

    // Reject unassigned exporter
    const validDocs = buildSampleDocuments("V1");
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.submitDocuments(
        ["LC-DOCS-01", validDocs, "Wrong exporter"],
        { account: otherExporter.account },
      ),
      tradeChainLC,
      "UnauthorizedRole",
    );

    // Submit incomplete 3-doc set first to verify checkDocumentCompleteness detects missing COO
    const partialDocs = validDocs.slice(0, 3);
    await tradeChainLC.write.submitDocuments(
      ["LC-DOCS-01", partialDocs, "Missing COO presentation"],
      { account: exporter.account },
    );

    const [allSatisfied, observedCounts] =
      await documentVault.read.checkDocumentCompleteness(["LC-DOCS-01", 1]);
    assert.equal(allSatisfied, false);
    assert.deepEqual(observedCounts, [1n, 1n, 1n, 0n]);

    const subView = await documentVault.read.getSubmission(["LC-DOCS-01", 1]);
    assert.equal(subView.version, 1);
    assert.equal(subView.documentCount, 3n);
    assert.equal(subView.attestedByAdvisingBank, false);

    // Advising bank attests presentation receipt
    await tradeChainLC.write.attestDocumentPresentation(
      ["LC-DOCS-01", 1, "Received 3 documents; COO absent"],
      { account: advisingBank.account },
    );
    const attestedView = await documentVault.read.getSubmission([
      "LC-DOCS-01",
      1,
    ]);
    assert.equal(attestedView.attestedByAdvisingBank, true);
    assert.equal(
      attestedView.advisingBankNotes,
      "Received 3 documents; COO absent",
    );

    // Cannot attest same submission version twice
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.attestDocumentPresentation(
        ["LC-DOCS-01", 1, "Duplicate attestation"],
        { account: advisingBank.account },
      ),
      documentVault,
      "AlreadyAttested",
    );
  });

  it("separates AI verification from bank approval, preserves dispute/version history, and settles atomically", async function () {
    const {
      viem,
      importer,
      exporter,
      issuingBank,
      verifier,
      mUSD,
      documentVault,
      tradeChainLC,
      buildSampleLCParams,
      buildSampleDocuments,
    } = await deployTradeChainFixture();

    const lcId = "LC-VERIFY-SETTLE-01";
    await tradeChainLC.write.createLC(
      [buildSampleLCParams({ lcId }), "Create"],
      { account: importer.account },
    );
    await tradeChainLC.write.issueLC([lcId, "Issue"], {
      account: issuingBank.account,
    });
    await mUSD.write.approve([tradeChainLC.address, 105_000_000_000n], {
      account: importer.account,
    });
    await tradeChainLC.write.fundLC([lcId, 105_000_000_000n, "Fund"], {
      account: importer.account,
    });

    // Version 1 submission (discrepant invoice amount)
    const docsV1 = buildSampleDocuments("V1");
    await tradeChainLC.write.submitDocuments(
      [lcId, docsV1, "Initial presentation"],
      { account: exporter.account },
    );
    const sub1 = await documentVault.read.getSubmission([lcId, 1]);

    // Verifier cannot record verification before Issuing Bank calls beginReview
    const failVerificationParams = {
      lcId,
      submissionVersion: 1,
      bundleHash: sub1.bundleHash,
      outcome: VerificationOutcome.FAIL,
      invoiceClaimUnits: 105_010_000_000n,
      discrepancyCodes: ["AMOUNT_EXCEEDS_TOLERANCE"],
      reportHash: keccak256(toHex("report-v1-fail")),
      reportUri: "reports/LC-VERIFY-SETTLE-01/v1.json",
      aiSummaryHash: keccak256(toHex("AI narrative: invoice exceeds 5% cap")),
      aiConfidenceBps: 9600,
    };
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.recordVerification(
        [failVerificationParams, "Too early"],
        { account: verifier.account },
      ),
      tradeChainLC,
      "InvalidState",
    );

    await tradeChainLC.write.beginReview([lcId, "Start examination"], {
      account: issuingBank.account,
    });

    // Issuing Bank itself cannot forge AI verification (distinct VERIFIER role)
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.recordVerification(
        [failVerificationParams, "Bank impersonating verifier"],
        { account: issuingBank.account },
      ),
      tradeChainLC,
      "UnauthorizedRole",
    );

    // Mismatched bundleHash is rejected
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.recordVerification(
        [
          {
            ...failVerificationParams,
            bundleHash: keccak256(toHex("tampered-bundle")),
          },
          "Wrong bundle hash",
        ],
        { account: verifier.account },
      ),
      documentVault,
      "StaleSubmissionVerification",
    );

    // Authorized Verifier records FAIL verification
    await tradeChainLC.write.recordVerification(
      [failVerificationParams, "Deterministic FAIL: AMOUNT_EXCEEDS_TOLERANCE"],
      { account: verifier.account },
    );

    // Issuing Bank cannot approve a FAIL verification
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.approveLC([lcId, 100_000_000_000n, "Try approve"], {
        account: issuingBank.account,
      }),
      tradeChainLC,
      "VerificationNotPass",
    );

    // Issuing Bank disputes the presentation
    await tradeChainLC.write.disputeLC(
      [
        lcId,
        ["AMOUNT_EXCEEDS_TOLERANCE"],
        "Invoice exceeds tolerance by $10.00; submit corrected invoice",
      ],
      { account: issuingBank.account },
    );
    let overview = await tradeChainLC.read.getLCOverview([lcId]);
    assert.equal(overview.state, LCState.DISPUTED);
    assert.equal(overview.disputeCount, 1);

    // Exporter submits corrected Version 2 documents (invalidates active verification)
    const docsV2 = buildSampleDocuments("V2");
    await tradeChainLC.write.submitDocuments(
      [lcId, docsV2, "Corrected invoice presentation"],
      { account: exporter.account },
    );
    overview = await tradeChainLC.read.getLCOverview([lcId]);
    assert.equal(overview.state, LCState.DOCUMENTS_SUBMITTED);
    assert.equal(overview.currentSubmissionVersion, 2);
    assert.equal(overview.currentVerificationOutcome, VerificationOutcome.NONE);

    // Historical V1 verification and documents remain preserved for audit trail
    const v1Record = await documentVault.read.getVerification([lcId, 1]);
    assert.equal(v1Record.outcome, VerificationOutcome.FAIL);
    assert.deepEqual(v1Record.discrepancyCodes, ["AMOUNT_EXCEEDS_TOLERANCE"]);
    assert.equal(v1Record.aiConfidenceBps, 9600);

    // Begin review on Version 2 and record PASS
    await tradeChainLC.write.beginReview([lcId, "Begin V2 review"], {
      account: issuingBank.account,
    });
    const sub2 = await documentVault.read.getSubmission([lcId, 2]);
    // A PASS without a verified invoice claim is rejected (the claim caps the approval).
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.recordVerification(
        [
          {
            lcId,
            submissionVersion: 2,
            bundleHash: sub2.bundleHash,
            outcome: VerificationOutcome.PASS,
            invoiceClaimUnits: 0n,
            discrepancyCodes: [],
            reportHash: keccak256(toHex("report-v2-no-claim")),
            reportUri: "reports/LC-VERIFY-SETTLE-01/v2-no-claim.json",
            aiSummaryHash: keccak256(toHex("no claim")),
            aiConfidenceBps: 9000,
          },
          "PASS without claim",
        ],
        { account: verifier.account },
      ),
      documentVault,
      "InvalidVerificationOutcome",
    );
    await tradeChainLC.write.recordVerification(
      [
        {
          lcId,
          submissionVersion: 2,
          bundleHash: sub2.bundleHash,
          outcome: VerificationOutcome.PASS,
          invoiceClaimUnits: 100_000_000_000n,
          discrepancyCodes: [],
          reportHash: keccak256(toHex("report-v2-pass")),
          reportUri: "reports/LC-VERIFY-SETTLE-01/v2.json",
          aiSummaryHash: keccak256(toHex("AI narrative: all 4 documents match LC")),
          aiConfidenceBps: 9900,
        },
        "All deterministic checks passed",
      ],
      { account: verifier.account },
    );

    // Crucial requirement: AI PASS does NOT auto-approve or release escrow!
    overview = await tradeChainLC.read.getLCOverview([lcId]);
    assert.equal(overview.state, LCState.UNDER_REVIEW);
    assert.equal(overview.escrow.escrowUnits, 105_000_000_000n);
    assert.equal(overview.escrow.exporterReleasedUnits, 0n);

    // Reject payout exceeding maximumClaimUnits
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.approveLC([lcId, 105_000_000_001n, "Over cap"], {
        account: issuingBank.account,
      }),
      tradeChainLC,
      "InvalidPayoutAmount",
    );

    // Reject payout above the verified invoice claim, even though it is within escrow and the LC cap
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.approveLC([lcId, 100_000_000_001n, "Above verified claim"], {
        account: issuingBank.account,
      }),
      tradeChainLC,
      "InvalidPayoutAmount",
    );

    // Issuing Bank approves $100,000.00 claim
    await tradeChainLC.write.approveLC(
      [lcId, 100_000_000_000n, "Compliant presentation approved"],
      { account: issuingBank.account },
    );
    overview = await tradeChainLC.read.getLCOverview([lcId]);
    assert.equal(overview.state, LCState.APPROVED);
    assert.equal(overview.escrow.approvedPayoutUnits, 100_000_000_000n);

    // Settlement atomically transfers 100k to exporter and refunds 5k residual to importer
    const expBefore = await mUSD.read.balanceOf([exporter.account.address]);
    const impBefore = await mUSD.read.balanceOf([importer.account.address]);

    await tradeChainLC.write.settleLC(
      [lcId, exporter.account.address, "Settle approved claim"],
      { account: issuingBank.account },
    );

    const expAfter = await mUSD.read.balanceOf([exporter.account.address]);
    const impAfter = await mUSD.read.balanceOf([importer.account.address]);
    assert.equal(expAfter - expBefore, 100_000_000_000n);
    assert.equal(impAfter - impBefore, 5_000_000_000n);

    overview = await tradeChainLC.read.getLCOverview([lcId]);
    assert.equal(overview.state, LCState.SETTLED);
    assert.equal(overview.escrow.escrowUnits, 0n);
    assert.equal(overview.escrow.exporterReleasedUnits, 100_000_000_000n);
    assert.equal(overview.escrow.importerRefundedUnits, 5_000_000_000n);
  });

  it("blocks malicious token reentrancy during settlement via ReentrancyGuard + CEI", async function () {
    const {
      viem,
      admin,
      importer,
      exporter,
      issuingBank,
      verifier,
      registry,
      documentVault,
      tradeChainLC,
      buildSampleLCParams,
      buildSampleDocuments,
    } = await deployTradeChainFixture();

    const malToken = await viem.deployContract("MaliciousReentrantToken");
    await registry.write.registerCurrencyToken(["MAL", malToken.address], {
      account: admin.account,
    });
    await malToken.write.mint([importer.account.address, 210_000_000_000n], {
      account: admin.account,
    });

    const lcId = "LC-REENTRANT-01";
    await tradeChainLC.write.createLC(
      [buildSampleLCParams({ lcId, currency: "MAL" }), "Create"],
      { account: importer.account },
    );
    await tradeChainLC.write.issueLC([lcId, "Issue"], {
      account: issuingBank.account,
    });
    await malToken.write.approve([tradeChainLC.address, 105_000_000_000n], {
      account: importer.account,
    });
    await tradeChainLC.write.fundLC([lcId, 105_000_000_000n, "Fund"], {
      account: importer.account,
    });
    await tradeChainLC.write.submitDocuments(
      [lcId, buildSampleDocuments("RE"), "Submit"],
      { account: exporter.account },
    );
    await tradeChainLC.write.beginReview([lcId, "Review"], {
      account: issuingBank.account,
    });
    const sub = await documentVault.read.getSubmission([lcId, 1]);
    await tradeChainLC.write.recordVerification(
      [
        {
          lcId,
          submissionVersion: 1,
          bundleHash: sub.bundleHash,
          outcome: VerificationOutcome.PASS,
          invoiceClaimUnits: 100_000_000_000n,
          discrepancyCodes: [],
          reportHash: keccak256(toHex("reentrant-report")),
          reportUri: "reports/reentrant.json",
          aiSummaryHash: keccak256(toHex("ok")),
          aiConfidenceBps: 9500,
        },
        "Pass",
      ],
      { account: verifier.account },
    );
    await tradeChainLC.write.approveLC([lcId, 100_000_000_000n, "Approve"], {
      account: issuingBank.account,
    });

    // Enable reentrant callback on MaliciousReentrantToken.transfer()
    await malToken.write.configureAttack(
      [tradeChainLC.address, lcId, exporter.account.address, true],
      { account: admin.account },
    );

    // Even if called by issuingBank while token re-enters, ReentrancyGuard/role check reverts!
    await assert.rejects(
      tradeChainLC.write.settleLC(
        [lcId, exporter.account.address, "Settle under attack"],
        { account: issuingBank.account },
      ),
    );

    // Escrow stays 100% intact after reverted attack
    const escrow = await tradeChainLC.read.getEscrowStatus([lcId]);
    assert.equal(escrow.escrowUnits, 105_000_000_000n);
    assert.equal(escrow.exporterReleasedUnits, 0n);
  });
});
