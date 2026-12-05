import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ActorRole,
  LCState,
  deployTradeChainFixture,
} from "./helpers/setupTradeChain.js";

describe("TradeChain — Roles, Registry, LC Creation, Lifecycle & Amendments", function () {
  it("enforces role grants, revocations, actor role inspection, and pause controls", async function () {
    const {
      viem,
      admin,
      importer,
      exporter,
      issuingBank,
      advisingBank,
      verifier,
      outsider,
      registry,
      documentVault,
      tradeChainLC,
      buildSampleLCParams,
    } = await deployTradeChainFixture();

    const importerRoles = await registry.read.getActorRoles([
      importer.account.address,
    ]);
    assert.deepEqual(importerRoles, [false, true, false, false, false, false]);

    const verifierRoles = await registry.read.getActorRoles([
      verifier.account.address,
    ]);
    assert.deepEqual(verifierRoles, [false, false, false, false, false, true]);

    // Non-admin cannot grant roles or register currencies
    await assert.rejects(
      registry.write.grantParticipantRole(
        [outsider.account.address, ActorRole.IMPORTER],
        { account: outsider.account },
      ),
    );

    // Direct writes to TradeChainDocumentVault by non-controller must revert
    await viem.assertions.revertWithCustomError(
      documentVault.write.syncIssueDate([
        "0x0000000000000000000000000000000000000000000000000000000000000001",
        100n,
      ]),
      documentVault,
      "UnauthorizedRole",
    );

    // Pause blocks LC creation, unpause restores normal execution
    await registry.write.pause({ account: admin.account });
    assert.equal(await registry.read.paused(), true);

    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.createLC(
        [buildSampleLCParams({ lcId: "LC-PAUSED-01" }), "Should fail while paused"],
        { account: importer.account },
      ),
      registry,
      "EnforcedPause",
    );

    await registry.write.unpause({ account: admin.account });
    assert.equal(await registry.read.paused(), false);

    // Role revocation removes privileges
    await registry.write.grantParticipantRole(
      [outsider.account.address, ActorRole.ADVISING_BANK],
      { account: admin.account },
    );
    assert.equal(
      await registry.read.hasParticipantRole([
        outsider.account.address,
        ActorRole.ADVISING_BANK,
      ]),
      true,
    );
    await registry.write.revokeParticipantRole(
      [outsider.account.address, ActorRole.ADVISING_BANK],
      { account: admin.account },
    );
    assert.equal(
      await registry.read.hasParticipantRole([
        outsider.account.address,
        ActorRole.ADVISING_BANK,
      ]),
      false,
    );

    // Sanity check bank roles remain intact
    assert.equal(
      await registry.read.hasParticipantRole([
        issuingBank.account.address,
        ActorRole.ISSUING_BANK,
      ]),
      true,
    );
    assert.equal(
      await registry.read.hasParticipantRole([
        advisingBank.account.address,
        ActorRole.ADVISING_BANK,
      ]),
      true,
    );
    assert.equal(
      await registry.read.hasParticipantRole([
        exporter.account.address,
        ActorRole.EXPORTER,
      ]),
      true,
    );
  });

  it("creates multiple LCs with full Docs/Data fields and exact cent half-up tolerance caps", async function () {
    const {
      viem,
      importer,
      exporter,
      outsider,
      mUSD,
      mGBP,
      documentVault,
      tradeChainLC,
      buildSampleLCParams,
    } = await deployTradeChainFixture();

    // Case 1: LIFE-001 parameters (100,000.00 USD + 5% tolerance => 105,000.00 USD = 105_000_000_000)
    const usdParams = buildSampleLCParams({
      lcId: "LC-USD-001",
      currency: "USD",
      amountUnits: 100_000_000_000n,
      amountToleranceBps: 500,
    });
    await tradeChainLC.write.createLC([usdParams, "Importer requests USD LC"], {
      account: importer.account,
    });

    // Case 2: TRN-003 parameters (1,201,027.75 GBP + 2% tolerance => 1,225,048.31 GBP = 1_225_048_310_000)
    const gbpParams = buildSampleLCParams({
      lcId: "TC2600003",
      currency: "GBP",
      amountUnits: 1_201_027_750_000n,
      amountToleranceBps: 200,
    });
    await tradeChainLC.write.createLC([gbpParams, "TRN-003 GBP LC creation"], {
      account: importer.account,
    });

    assert.equal(await tradeChainLC.read.getLCCount(), 2n);
    assert.deepEqual(await tradeChainLC.read.getAllLCIds(), [
      "LC-USD-001",
      "TC2600003",
    ]);

    const usdOverview = await tradeChainLC.read.getLCOverview(["LC-USD-001"]);
    assert.equal(usdOverview.state, LCState.DRAFT);
    assert.equal(usdOverview.settlementToken.toLowerCase(), mUSD.address.toLowerCase());
    assert.equal(usdOverview.escrow.maximumClaimUnits, 105_000_000_000n);

    const gbpOverview = await tradeChainLC.read.getLCOverview(["TC2600003"]);
    assert.equal(gbpOverview.state, LCState.DRAFT);
    assert.equal(gbpOverview.settlementToken.toLowerCase(), mGBP.address.toLowerCase());
    assert.equal(gbpOverview.escrow.maximumClaimUnits, 1_225_048_310_000n);

    const storedTerms = await documentVault.read.getLCTerms(["TC2600003"]);
    assert.equal(storedTerms.parties.applicantName, "Atlas Medical Supplies Ltd.");
    assert.equal(storedTerms.parties.beneficiaryName, "Sakura Diagnostics K.K.");
    assert.equal(storedTerms.goods.hsCode, "901812");
    assert.equal(storedTerms.goods.quantity, 65n);
    assert.equal(storedTerms.shipment.portOfLoading, "Yokohama, Japan");
    assert.equal(storedTerms.shipment.incoterm, "CFR");
    assert.equal(storedTerms.requiredDocuments.length, 4);
    assert.equal(storedTerms.requiredDocuments[2].minimumOriginals, 3);
    assert.equal(storedTerms.specialConditions.length, 2);

    // Reject duplicate LC ID
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.createLC([usdParams, "Duplicate LC"], {
        account: importer.account,
      }),
      tradeChainLC,
      "LCAlreadyExists",
    );

    // Reject unauthorized LC creator (Exporter or Outsider)
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.createLC(
        [buildSampleLCParams({ lcId: "LC-BAD-ROLE" }), "Exporter cannot create"],
        { account: exporter.account },
      ),
      tradeChainLC,
      "UnauthorizedRole",
    );
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.createLC(
        [buildSampleLCParams({ lcId: "LC-OUTSIDER" }), "Outsider cannot create"],
        { account: outsider.account },
      ),
      tradeChainLC,
      "UnauthorizedRole",
    );

    // Reject unsupported currency
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.createLC(
        [buildSampleLCParams({ lcId: "LC-BAD-CUR", currency: "JPY" }), "Unsupported"],
        { account: importer.account },
      ),
      tradeChainLC,
      "UnsupportedCurrency",
    );

    // Reject invalid timeline (latestShipmentDate > expiryTimestamp)
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.createLC(
        [
          buildSampleLCParams({
            lcId: "LC-BAD-TIME",
            latestShipmentDate: usdParams.timeline.expiryTimestamp + 100n,
          }),
          "Invalid dates",
        ],
        { account: importer.account },
      ),
      tradeChainLC,
      "InvalidTimeline",
    );
  });

  it("enforces issuance and advising role boundaries and state transitions", async function () {
    const {
      viem,
      importer,
      exporter,
      issuingBank,
      advisingBank,
      tradeChainLC,
      buildSampleLCParams,
    } = await deployTradeChainFixture();

    await tradeChainLC.write.createLC(
      [buildSampleLCParams({ lcId: "LC-ISSUE-01" }), "Draft"],
      { account: importer.account },
    );

    // Advising bank cannot advise while still in DRAFT
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.adviseLC(["LC-ISSUE-01", "Too early"], {
        account: advisingBank.account,
      }),
      tradeChainLC,
      "InvalidState",
    );

    // Exporter and Advising Bank cannot issue LC
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.issueLC(["LC-ISSUE-01", "Exporter try"], {
        account: exporter.account,
      }),
      tradeChainLC,
      "UnauthorizedRole",
    );
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.issueLC(["LC-ISSUE-01", "Advising try"], {
        account: advisingBank.account,
      }),
      tradeChainLC,
      "UnauthorizedRole",
    );

    // Issuing Bank issues LC (DRAFT -> ISSUED)
    await tradeChainLC.write.issueLC(["LC-ISSUE-01", "Issued on-chain"], {
      account: issuingBank.account,
    });
    let overview = await tradeChainLC.read.getLCOverview(["LC-ISSUE-01"]);
    assert.equal(overview.state, LCState.ISSUED);

    // Cannot issue twice
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.issueLC(["LC-ISSUE-01", "Repeat issue"], {
        account: issuingBank.account,
      }),
      tradeChainLC,
      "InvalidState",
    );

    // Issuing bank cannot advise; Advising Bank advises LC once
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.adviseLC(["LC-ISSUE-01", "Wrong bank"], {
        account: issuingBank.account,
      }),
      tradeChainLC,
      "UnauthorizedRole",
    );

    await tradeChainLC.write.adviseLC(
      ["LC-ISSUE-01", "Authenticated and advised to beneficiary"],
      { account: advisingBank.account },
    );
    overview = await tradeChainLC.read.getLCOverview(["LC-ISSUE-01"]);
    assert.equal(overview.advised, true);
    assert.ok(overview.advisedAt > 0n);

    // Duplicate advise is rejected
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.adviseLC(["LC-ISSUE-01", "Duplicate advise"], {
        account: advisingBank.account,
      }),
      tradeChainLC,
      "AlreadyAdvised",
    );
  });

  it("enforces two-party consented amendments without altering amount or expiry", async function () {
    const {
      viem,
      importer,
      exporter,
      issuingBank,
      advisingBank,
      documentVault,
      tradeChainLC,
      baseTime,
      buildSampleLCParams,
    } = await deployTradeChainFixture();

    const params = buildSampleLCParams({ lcId: "LC-AMEND-01" });
    await tradeChainLC.write.createLC([params, "Create draft"], {
      account: importer.account,
    });

    const newShipDate = baseTime + 86400n * 30n;
    const amendParams = {
      newLatestShipmentDate: newShipDate,
      newPresentationDays: 15,
      newGoodsDescription: "Portable ultrasound diagnostic systems, model U7 Pro",
      newAcceptedAlias: "Ultrasound U7-Pro",
      newPortOfLoading: "Kobe, Japan",
      newPortOfDischarge: "Mombasa, Kenya",
      newPartialShipmentsAllowed: true,
      rationale: "Extend latest shipment window and allow partial shipment",
    };

    // Cannot amend in DRAFT
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.proposeAmendment(["LC-AMEND-01", amendParams], {
        account: importer.account,
      }),
      tradeChainLC,
      "InvalidState",
    );

    await tradeChainLC.write.issueLC(["LC-AMEND-01", "Issue"], {
      account: issuingBank.account,
    });

    // Advising bank cannot propose amendment
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.proposeAmendment(["LC-AMEND-01", amendParams], {
        account: advisingBank.account,
      }),
      tradeChainLC,
      "UnauthorizedRole",
    );

    // Importer proposes amendment (importerConsented = true, exporterConsented = false)
    await tradeChainLC.write.proposeAmendment(["LC-AMEND-01", amendParams], {
      account: importer.account,
    });
    assert.equal(await documentVault.read.getAmendmentCount(["LC-AMEND-01"]), 1);

    let proposal = await documentVault.read.getAmendment(["LC-AMEND-01", 1]);
    assert.equal(proposal.importerConsented, true);
    assert.equal(proposal.exporterConsented, false);
    assert.equal(proposal.executed, false);

    // Issuing bank cannot execute before exporter consents (MissingAmendmentConsent)
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.executeAmendment(
        ["LC-AMEND-01", 1, "Attempt premature execution"],
        { account: issuingBank.account },
      ),
      documentVault,
      "MissingAmendmentConsent",
    );

    // Exporter consents from own wallet
    await tradeChainLC.write.consentAmendment(["LC-AMEND-01", 1], {
      account: exporter.account,
    });

    // Exporter cannot execute amendment (Issuing Bank only)
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.executeAmendment(["LC-AMEND-01", 1, "Exporter try"], {
        account: exporter.account,
      }),
      tradeChainLC,
      "UnauthorizedRole",
    );

    // Issuing Bank executes amendment once both parties consented
    await tradeChainLC.write.executeAmendment(
      ["LC-AMEND-01", 1, "Executed dual-consented amendment"],
      { account: issuingBank.account },
    );

    proposal = await documentVault.read.getAmendment(["LC-AMEND-01", 1]);
    assert.equal(proposal.executed, true);

    const overview = await tradeChainLC.read.getLCOverview(["LC-AMEND-01"]);
    assert.equal(overview.amendmentCount, 1);
    assert.equal(overview.latestShipmentDate, newShipDate);
    assert.equal(overview.amountUnits, params.financials.amountUnits);
    assert.equal(overview.expiryTimestamp, params.timeline.expiryTimestamp);
    assert.equal(overview.escrow.maximumClaimUnits, 105_000_000_000n);

    const updatedTerms = await documentVault.read.getLCTerms(["LC-AMEND-01"]);
    assert.equal(
      updatedTerms.goods.description,
      "Portable ultrasound diagnostic systems, model U7 Pro",
    );
    assert.deepEqual(updatedTerms.goods.acceptedAliases, [
      "Ultrasound systems U-7",
      "Ultrasound U7-Pro",
    ]);
    assert.equal(updatedTerms.shipment.portOfLoading, "Kobe, Japan");
    assert.equal(updatedTerms.shipment.partialShipmentsAllowed, true);

    // Cannot execute the same amendment twice
    await viem.assertions.revertWithCustomError(
      tradeChainLC.write.executeAmendment(["LC-AMEND-01", 1, "Double execute"], {
        account: issuingBank.account,
      }),
      documentVault,
      "AmendmentAlreadyExecuted",
    );
  });
});
