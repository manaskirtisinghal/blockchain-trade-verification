import { network } from "hardhat";
import { keccak256, toHex, type Address } from "viem";

export const LCState = {
  DRAFT: 0,
  ISSUED: 1,
  FUNDED: 2,
  DOCUMENTS_SUBMITTED: 3,
  UNDER_REVIEW: 4,
  APPROVED: 5,
  DISPUTED: 6,
  SETTLED: 7,
  EXPIRED: 8,
} as const;

export const ActorRole = {
  NONE: 0,
  IMPORTER: 1,
  EXPORTER: 2,
  ISSUING_BANK: 3,
  ADVISING_BANK: 4,
  VERIFIER: 5,
} as const;

export const DocumentType = {
  COMMERCIAL_INVOICE: 0,
  PACKING_LIST: 1,
  BILL_OF_LADING: 2,
  CERTIFICATE_OF_ORIGIN: 3,
} as const;

export const VerificationOutcome = {
  NONE: 0,
  PASS: 1,
  FAIL: 2,
  REVIEW: 3,
} as const;

export async function deployTradeChainFixture() {
  const conn = await network.create();
  const { viem } = conn;
  const publicClient = await viem.getPublicClient();
  const testClient = await viem.getTestClient();
  const walletClients = await viem.getWalletClients();

  const [
    admin,
    importer,
    exporter,
    issuingBank,
    advisingBank,
    verifier,
    otherImporter,
    otherExporter,
    outsider,
  ] = walletClients;

  // Deploy 6-decimal settlement tokens for USD, EUR, GBP
  const mUSD = await viem.deployContract("TradeStablecoin", [
    "TradeChain Mock USD",
    "mUSD",
    "USD",
    admin.account.address,
    true,
  ]);
  const mEUR = await viem.deployContract("TradeStablecoin", [
    "TradeChain Mock EUR",
    "mEUR",
    "EUR",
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

  // Deploy Registry, DocumentVault, and TradeChainLC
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

  // Wire DocumentVault controller
  await documentVault.write.setLCController([tradeChainLC.address], {
    account: admin.account,
  });

  // Register currencies
  await registry.write.registerCurrencyToken(["USD", mUSD.address], {
    account: admin.account,
  });
  await registry.write.registerCurrencyToken(["EUR", mEUR.address], {
    account: admin.account,
  });
  await registry.write.registerCurrencyToken(["GBP", mGBP.address], {
    account: admin.account,
  });

  // Grant participant roles
  await registry.write.grantParticipantRoles(
    [
      [
        importer.account.address,
        exporter.account.address,
        issuingBank.account.address,
        advisingBank.account.address,
        verifier.account.address,
        otherImporter.account.address,
        otherExporter.account.address,
      ],
      [
        ActorRole.IMPORTER,
        ActorRole.EXPORTER,
        ActorRole.ISSUING_BANK,
        ActorRole.ADVISING_BANK,
        ActorRole.VERIFIER,
        ActorRole.IMPORTER,
        ActorRole.EXPORTER,
      ],
    ],
    { account: admin.account },
  );

  // Mint initial token balances to importers for testing
  const initialMint = 5_000_000_000_000n; // 5,000,000.00 in 6-decimal units
  await mUSD.write.mint([importer.account.address, initialMint], {
    account: admin.account,
  });
  await mGBP.write.mint([importer.account.address, initialMint], {
    account: admin.account,
  });
  await mEUR.write.mint([importer.account.address, initialMint], {
    account: admin.account,
  });

  const block = await publicClient.getBlock();
  const baseTime = block.timestamp;

  function buildSampleLCParams(overrides?: {
    lcId?: string;
    currency?: string;
    settlementToken?: Address;
    amountUnits?: bigint;
    amountToleranceBps?: number;
    issueDate?: bigint;
    latestShipmentDate?: bigint;
    expiryTimestamp?: bigint;
    presentationDays?: number;
    partialShipmentsAllowed?: boolean;
  }) {
    return {
      lcId: overrides?.lcId ?? "LC-LIFECYCLE-001",
      parties: {
        importer: importer.account.address,
        applicantName: "Atlas Medical Supplies Ltd.",
        applicantCountry: "Kenya",
        exporter: exporter.account.address,
        beneficiaryName: "Sakura Diagnostics K.K.",
        beneficiaryCountry: "Japan",
        issuingBank: issuingBank.account.address,
        issuingBankName: "Meridian Trade Bank N.A.",
        advisingBank: advisingBank.account.address,
        advisingBankName: "Continental Commerce Bank plc",
      },
      financials: {
        currency: overrides?.currency ?? "USD",
        settlementToken:
          overrides?.settlementToken ??
          ("0x0000000000000000000000000000000000000000" as Address),
        amountUnits: overrides?.amountUnits ?? 100_000_000_000n, // 100,000.00 USD
        amountToleranceBps: overrides?.amountToleranceBps ?? 500, // 5%
        quantityToleranceBps: 0,
      },
      goods: {
        description: "Portable ultrasound diagnostic systems, model U7",
        acceptedAliases: ["Ultrasound systems U-7"],
        hsCode: "901812",
        quantity: 65n,
        unit: "units",
        unitPriceUnits: 1_538_461_538n,
        countryOfOrigin: "Japan",
      },
      shipment: {
        portOfLoading: "Yokohama, Japan",
        portOfDischarge: "Mombasa, Kenya",
        incoterm: "CFR",
        partialShipmentsAllowed: overrides?.partialShipmentsAllowed ?? false,
        transshipmentAllowed: true,
      },
      timeline: {
        issueDate: overrides?.issueDate ?? baseTime,
        latestShipmentDate: overrides?.latestShipmentDate ?? baseTime + 86400n * 20n,
        expiryTimestamp: overrides?.expiryTimestamp ?? baseTime + 86400n * 45n,
        presentationDays: overrides?.presentationDays ?? 21,
      },
      requiredDocuments: [
        {
          docType: DocumentType.COMMERCIAL_INVOICE,
          minimumCount: 1,
          minimumOriginals: 1,
        },
        {
          docType: DocumentType.PACKING_LIST,
          minimumCount: 1,
          minimumOriginals: 1,
        },
        {
          docType: DocumentType.BILL_OF_LADING,
          minimumCount: 1,
          minimumOriginals: 3,
        },
        {
          docType: DocumentType.CERTIFICATE_OF_ORIGIN,
          minimumCount: 1,
          minimumOriginals: 1,
        },
      ],
      specialConditions: [
        "Documents must quote the LC number.",
        "Data comparison must ignore casing and repeated whitespace.",
      ],
    };
  }

  function buildSampleDocuments(tag = "V1") {
    return [
      {
        documentId: `TRN003-INV-${tag}`,
        docType: DocumentType.COMMERCIAL_INVOICE,
        storageUri: `cases/TRN-003/${tag}/commercial_invoice.pdf`,
        mimeType: "application/pdf",
        sha256Hash: keccak256(toHex(`invoice-${tag}`)),
        widthPx: 0,
        heightPx: 0,
      },
      {
        documentId: `TRN003-PKL-${tag}`,
        docType: DocumentType.PACKING_LIST,
        storageUri: `cases/TRN-003/${tag}/packing_list.pdf`,
        mimeType: "application/pdf",
        sha256Hash: keccak256(toHex(`packing-${tag}`)),
        widthPx: 0,
        heightPx: 0,
      },
      {
        documentId: `TRN003-BOL-${tag}`,
        docType: DocumentType.BILL_OF_LADING,
        storageUri: `cases/TRN-003/${tag}/bill_of_lading.pdf`,
        mimeType: "application/pdf",
        sha256Hash: keccak256(toHex(`bol-${tag}`)),
        widthPx: 0,
        heightPx: 0,
      },
      {
        documentId: `TRN003-COO-${tag}`,
        docType: DocumentType.CERTIFICATE_OF_ORIGIN,
        storageUri: `cases/TRN-003/${tag}/certificate_of_origin.png`,
        mimeType: "image/png",
        sha256Hash: keccak256(toHex(`coo-${tag}`)),
        widthPx: 1240,
        heightPx: 1754,
      },
    ];
  }

  return {
    conn,
    viem,
    publicClient,
    testClient,
    admin,
    importer,
    exporter,
    issuingBank,
    advisingBank,
    verifier,
    otherImporter,
    otherExporter,
    outsider,
    mUSD,
    mEUR,
    mGBP,
    registry,
    documentVault,
    tradeChainLC,
    baseTime,
    buildSampleLCParams,
    buildSampleDocuments,
  };
}
