import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { network } from "hardhat";
import { keccak256, toHex } from "viem";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SAMPLE_INPUT_PATH = path.resolve(
  __dirname,
  "../../../docs/Data and FAQs/UC03_TradeChain_Sample_Data/TradeChain_Participant_Dataset_v1.1/sample_io/sample_input.json",
);

const STATE_LABELS = [
  "DRAFT",
  "ISSUED",
  "FUNDED",
  "DOCUMENTS_SUBMITTED",
  "UNDER_REVIEW",
  "APPROVED",
  "DISPUTED",
  "SETTLED",
  "EXPIRED",
] as const;

function formatUnits6(units: bigint, currency: string): string {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(6, "0").slice(0, 2);
  return `${whole.toLocaleString("en-US")}.${frac} ${currency} (${units.toString()} units)`;
}

/**
 * Executes a live end-to-end TradeChain blockchain demonstration covering:
 *  Scenario 1 — Happy Path (LIFE-001): Create -> Issue -> Advise -> Fund -> Submit -> Review -> AI PASS -> Approve -> Settle + Residual Refund
 *  Scenario 2 — Discrepancy, Dispute, Consented Amendment & Corrected Resubmission (TRN-003 / LIFE-002)
 */
async function main() {
  const { viem } = await network.getOrCreate();
  const publicClient = await viem.getPublicClient();
  const [admin, importer, exporter, issuingBank, advisingBank, verifier] =
    await viem.getWalletClients();

  console.log("=== TradeChain Live Blockchain Demo ===");
  const mUSD = await viem.deployContract("TradeStablecoin", [
    "TradeChain Mock USD",
    "mUSD",
    "USD",
    admin.account.address,
    true,
  ]);
  const mGBP = await viem.deployContract("TradeStablecoin", [
    "TradeChain Mock GBP",
    "mGBP",
    "GBP",
    admin.account.address,
    true,
  ]);
  const registry = await viem.deployContract("TradeChainRegistry", [
    admin.account.address,
  ]);
  const documentVault = await viem.deployContract("TradeChainDocumentVault", [
    admin.account.address,
  ]);
  const tradeChainLC = await viem.deployContract("TradeChainLC", [
    registry.address,
    documentVault.address,
  ]);

  await documentVault.write.setLCController([tradeChainLC.address], {
    account: admin.account,
  });
  await registry.write.registerCurrencyToken(["USD", mUSD.address], {
    account: admin.account,
  });
  await registry.write.registerCurrencyToken(["GBP", mGBP.address], {
    account: admin.account,
  });
  await registry.write.grantParticipantRoles(
    [
      [
        importer.account.address,
        exporter.account.address,
        issuingBank.account.address,
        advisingBank.account.address,
        verifier.account.address,
      ],
      [1, 2, 3, 4, 5],
    ],
    { account: admin.account },
  );

  await mUSD.write.mint([importer.account.address, 500_000_000_000n], {
    account: admin.account,
  });
  await mGBP.write.mint([importer.account.address, 5_000_000_000_000n], {
    account: admin.account,
  });

  const nowTs = (await publicClient.getBlock()).timestamp;
  const sampleTrn003 = JSON.parse(fs.readFileSync(SAMPLE_INPUT_PATH, "utf8"));

  // ---------------------------------------------------------------------------
  // Scenario 1: Happy Path with Residual Tolerance Refund
  // ---------------------------------------------------------------------------
  console.log("\n--- Scenario 1: Happy Path Settlement (LC-DEMO-HAPPY) ---");
  const happyId = "LC-DEMO-HAPPY";
  await tradeChainLC.write.createLC(
    [
      {
        lcId: happyId,
        parties: {
          importer: importer.account.address,
          applicantName: "Pacific Agri Imports Inc.",
          applicantCountry: "United States",
          exporter: exporter.account.address,
          beneficiaryName: "Andes Specialty Coffee S.A.",
          beneficiaryCountry: "Colombia",
          issuingBank: issuingBank.account.address,
          issuingBankName: "Wells Trade Issuing Bank",
          advisingBank: advisingBank.account.address,
          advisingBankName: "Bogota Commercial Bank",
        },
        financials: {
          currency: "USD",
          settlementToken: "0x0000000000000000000000000000000000000000",
          amountUnits: 100_000_000_000n,
          amountToleranceBps: 500,
          quantityToleranceBps: 500,
        },
        goods: {
          description: "Washed Arabica green coffee beans, EP grade",
          acceptedAliases: ["Arabica green coffee EP"],
          hsCode: "090111",
          quantity: 20_000n,
          unit: "kilograms",
          unitPriceUnits: 5_000_000n,
          countryOfOrigin: "Colombia",
        },
        shipment: {
          portOfLoading: "Cartagena, Colombia",
          portOfDischarge: "Oakland, United States",
          incoterm: "FOB",
          partialShipmentsAllowed: false,
          transshipmentAllowed: true,
        },
        timeline: {
          issueDate: nowTs,
          latestShipmentDate: nowTs + 86400n * 20n,
          expiryTimestamp: nowTs + 86400n * 45n,
          presentationDays: 21,
        },
        requiredDocuments: [
          { docType: 0, minimumCount: 1, minimumOriginals: 1 },
          { docType: 1, minimumCount: 1, minimumOriginals: 1 },
          { docType: 2, minimumCount: 1, minimumOriginals: 3 },
          { docType: 3, minimumCount: 1, minimumOriginals: 1 },
        ],
        specialConditions: ["Documents must quote LC-DEMO-HAPPY."],
      },
      "Importer requests USD 100,000 LC (+5% tolerance)",
    ],
    { account: importer.account },
  );

  await tradeChainLC.write.issueLC([happyId, "Issuing Bank issues LC"], {
    account: issuingBank.account,
  });
  await tradeChainLC.write.adviseLC(
    [happyId, "Advising Bank authenticates LC for exporter"],
    { account: advisingBank.account },
  );
  await mUSD.write.approve([tradeChainLC.address, 105_000_000_000n], {
    account: importer.account,
  });
  await tradeChainLC.write.fundLC(
    [happyId, 105_000_000_000n, "Importer locks 105,000.00 USD in escrow"],
    { account: importer.account },
  );

  const happyDocs = sampleTrn003.documents.map(
    (
      d: {
        document_id: string;
        file_name: string;
        mime_type: string;
        sha256: string;
        width_px?: number;
        height_px?: number;
      },
      idx: number,
    ) => ({
      documentId: `HAPPY-DOC-${idx + 1}`,
      docType: idx,
      storageUri: d.file_name,
      mimeType: d.mime_type,
      sha256Hash: `0x${d.sha256}` as `0x${string}`,
      widthPx: d.width_px ?? 0,
      heightPx: d.height_px ?? 0,
    }),
  );
  await tradeChainLC.write.submitDocuments(
    [happyId, happyDocs, "Exporter uploads 4 compliant trade documents"],
    { account: exporter.account },
  );
  await tradeChainLC.write.beginReview(
    [happyId, "Issuing Bank opens document examination"],
    { account: issuingBank.account },
  );

  const happySub = await documentVault.read.getSubmission([happyId, 1]);
  await tradeChainLC.write.recordVerification(
    [
      {
        lcId: happyId,
        submissionVersion: 1,
        bundleHash: happySub.bundleHash,
        outcome: 1, // PASS
        invoiceClaimUnits: 100_000_000_000n,
        discrepancyCodes: [],
        reportHash: keccak256(toHex("happy-verification-json")),
        reportUri: "reports/LC-DEMO-HAPPY/v1.json",
        aiSummaryHash: keccak256(
          toHex("AI summary: all 4 trade documents reconcile cleanly"),
        ),
        aiConfidenceBps: 9850,
      },
      "Python GenAI verifier recorded PASS",
    ],
    { account: verifier.account },
  );

  await tradeChainLC.write.approveLC(
    [happyId, 100_000_000_000n, "Issuing Bank approves 100,000.00 USD claim"],
    { account: issuingBank.account },
  );
  await tradeChainLC.write.settleLC(
    [happyId, exporter.account.address, "Atomic settlement + residual refund"],
    { account: issuingBank.account },
  );

  const happyFinal = await tradeChainLC.read.getLCOverview([happyId]);
  console.log(`Final State: ${STATE_LABELS[happyFinal.state]}`);
  console.log(
    `Exporter Paid:     ${formatUnits6(happyFinal.escrow.exporterReleasedUnits, "USD")}`,
  );
  console.log(
    `Importer Refunded: ${formatUnits6(happyFinal.escrow.importerRefundedUnits, "USD")}`,
  );

  // ---------------------------------------------------------------------------
  // Scenario 2: TRN-003 Discrepancy -> Bank Dispute -> Dual-Consent Amendment -> Resubmission -> Settlement
  // ---------------------------------------------------------------------------
  console.log(
    "\n--- Scenario 2: TRN-003 Discrepancy, Dispute, Amendment & Resolution (TC2600003) ---",
  );
  const trnId = sampleTrn003.lc.lc_number as string;
  const baseGbpUnits = 1_201_027_750_000n; // 1,201,027.75 GBP
  const maxGbpUnits = await tradeChainLC.read.calculateMaximumClaimUnits([
    baseGbpUnits,
    200,
  ]); // 1,225,048.31 GBP = 1_225_048_310_000

  await tradeChainLC.write.createLC(
    [
      {
        lcId: trnId,
        parties: {
          importer: importer.account.address,
          applicantName: sampleTrn003.lc.applicant.name,
          applicantCountry: sampleTrn003.lc.applicant.country,
          exporter: exporter.account.address,
          beneficiaryName: sampleTrn003.lc.beneficiary.name,
          beneficiaryCountry: sampleTrn003.lc.beneficiary.country,
          issuingBank: issuingBank.account.address,
          issuingBankName: sampleTrn003.lc.issuing_bank,
          advisingBank: advisingBank.account.address,
          advisingBankName: sampleTrn003.lc.advising_bank,
        },
        financials: {
          currency: "GBP",
          settlementToken: "0x0000000000000000000000000000000000000000",
          amountUnits: baseGbpUnits,
          amountToleranceBps: 200,
          quantityToleranceBps: 0,
        },
        goods: {
          description: sampleTrn003.lc.goods.description,
          acceptedAliases: sampleTrn003.lc.goods.accepted_aliases,
          hsCode: sampleTrn003.lc.goods.hs_code,
          quantity: BigInt(sampleTrn003.lc.goods.quantity),
          unit: sampleTrn003.lc.goods.unit,
          unitPriceUnits: 18_477_350_000n,
          countryOfOrigin: sampleTrn003.lc.goods.country_of_origin,
        },
        shipment: {
          portOfLoading: sampleTrn003.lc.shipment.port_of_loading,
          portOfDischarge: sampleTrn003.lc.shipment.port_of_discharge,
          incoterm: sampleTrn003.lc.shipment.incoterm,
          partialShipmentsAllowed: false,
          transshipmentAllowed: true,
        },
        timeline: {
          issueDate: nowTs,
          latestShipmentDate: nowTs + 86400n * 20n,
          expiryTimestamp: nowTs + 86400n * 60n,
          presentationDays: 21,
        },
        requiredDocuments: [
          { docType: 0, minimumCount: 1, minimumOriginals: 1 },
          { docType: 1, minimumCount: 1, minimumOriginals: 1 },
          { docType: 2, minimumCount: 1, minimumOriginals: 3 },
          { docType: 3, minimumCount: 1, minimumOriginals: 1 },
        ],
        specialConditions: sampleTrn003.lc.special_conditions,
      },
      "Create TRN-003 LC",
    ],
    { account: importer.account },
  );

  await tradeChainLC.write.issueLC([trnId, "Issue TRN-003"], {
    account: issuingBank.account,
  });
  await mGBP.write.approve([tradeChainLC.address, maxGbpUnits], {
    account: importer.account,
  });
  await tradeChainLC.write.fundLC(
    [trnId, maxGbpUnits, "Importer locks 1,225,048.31 GBP max claim"],
    { account: importer.account },
  );

  const trnDocsV1 = sampleTrn003.documents.map(
    (
      d: {
        document_id: string;
        file_name: string;
        mime_type: string;
        sha256: string;
        width_px?: number;
        height_px?: number;
      },
      idx: number,
    ) => ({
      documentId: d.document_id,
      docType: idx,
      storageUri: d.file_name,
      mimeType: d.mime_type,
      sha256Hash: `0x${d.sha256}` as `0x${string}`,
      widthPx: d.width_px ?? 0,
      heightPx: d.height_px ?? 0,
    }),
  );
  await tradeChainLC.write.submitDocuments(
    [trnId, trnDocsV1, "Exporter submits TRN-003 V1 documents"],
    { account: exporter.account },
  );
  await tradeChainLC.write.beginReview([trnId, "Issuing Bank begins V1 review"], {
    account: issuingBank.account,
  });

  const trnSub1 = await documentVault.read.getSubmission([trnId, 1]);
  await tradeChainLC.write.recordVerification(
    [
      {
        lcId: trnId,
        submissionVersion: 1,
        bundleHash: trnSub1.bundleHash,
        outcome: 2, // FAIL
        invoiceClaimUnits: 1_225_048_320_000n, // 1,225,048.32 GBP (0.01 GBP over cap!)
        discrepancyCodes: ["AMOUNT_EXCEEDS_TOLERANCE"],
        reportHash: keccak256(toHex("trn003-v1-output")),
        reportUri: "sample_io/sample_output.json",
        aiSummaryHash: keccak256(
          toHex("Invoice claim 1,225,048.32 GBP exceeds 1,225,048.31 GBP cap"),
        ),
        aiConfidenceBps: 9900,
      },
      "TRN-003 V1 verification failed: AMOUNT_EXCEEDS_TOLERANCE",
    ],
    { account: verifier.account },
  );

  await tradeChainLC.write.disputeLC(
    [
      trnId,
      ["AMOUNT_EXCEEDS_TOLERANCE"],
      "Invoice total 1,225,048.32 GBP is 0.01 GBP above permitted 2% tolerance",
    ],
    { account: issuingBank.account },
  );
  console.log(
    `After V1 Review: State=${STATE_LABELS[(await tradeChainLC.read.getLCOverview([trnId])).state]} (Discrepancy: AMOUNT_EXCEEDS_TOLERANCE)`,
  );

  // Consented amendment + corrected invoice resubmission
  await tradeChainLC.write.proposeAmendment(
    [
      trnId,
      {
        newLatestShipmentDate: nowTs + 86400n * 25n,
        newPresentationDays: 21,
        newGoodsDescription: sampleTrn003.lc.goods.description,
        newAcceptedAlias: "",
        newPortOfLoading: sampleTrn003.lc.shipment.port_of_loading,
        newPortOfDischarge: sampleTrn003.lc.shipment.port_of_discharge,
        newPartialShipmentsAllowed: false,
        rationale: "Extend presentation window for corrected invoice V2",
      },
    ],
    { account: importer.account },
  );
  await tradeChainLC.write.consentAmendment([trnId, 1], {
    account: exporter.account,
  });
  await tradeChainLC.write.executeAmendment(
    [trnId, 1, "Both trade parties consented to amendment #1"],
    { account: issuingBank.account },
  );

  const trnDocsV2 = trnDocsV1.map((doc: (typeof trnDocsV1)[number], idx: number) =>
    idx === 0
      ? {
          ...doc,
          documentId: "TRN003-INV-REV2",
          storageUri: "documents/commercial_invoice_rev2.pdf",
          sha256Hash: keccak256(toHex("corrected-trn003-invoice-1225048.31")),
        }
      : doc,
  );
  await tradeChainLC.write.submitDocuments(
    [trnId, trnDocsV2, "Exporter submits corrected invoice capped at 1,225,048.31 GBP"],
    { account: exporter.account },
  );
  await tradeChainLC.write.beginReview([trnId, "Begin V2 review"], {
    account: issuingBank.account,
  });

  const trnSub2 = await documentVault.read.getSubmission([trnId, 2]);
  await tradeChainLC.write.recordVerification(
    [
      {
        lcId: trnId,
        submissionVersion: 2,
        bundleHash: trnSub2.bundleHash,
        outcome: 1, // PASS
        invoiceClaimUnits: maxGbpUnits,
        discrepancyCodes: [],
        reportHash: keccak256(toHex("trn003-v2-pass")),
        reportUri: "reports/TC2600003/v2.json",
        aiSummaryHash: keccak256(toHex("Revised invoice matches 2% cap")),
        aiConfidenceBps: 9920,
      },
      "TRN-003 V2 verification passed",
    ],
    { account: verifier.account },
  );

  await tradeChainLC.write.approveLC(
    [trnId, maxGbpUnits, "Approved revised compliant presentation"],
    { account: issuingBank.account },
  );
  await tradeChainLC.write.settleLC(
    [trnId, exporter.account.address, "Settled TC2600003"],
    { account: issuingBank.account },
  );

  const trnFinal = await tradeChainLC.read.getLCOverview([trnId]);
  console.log(
    `After Amendment + V2 Resubmission: State=${STATE_LABELS[trnFinal.state]}, Amendments=${trnFinal.amendmentCount}, Disputes=${trnFinal.disputeCount}, Submissions=${trnFinal.currentSubmissionVersion}`,
  );
  console.log(
    `Exporter Paid:     ${formatUnits6(trnFinal.escrow.exporterReleasedUnits, "GBP")}`,
  );
  console.log(
    `Importer Refunded: ${formatUnits6(trnFinal.escrow.importerRefundedUnits, "GBP")}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
