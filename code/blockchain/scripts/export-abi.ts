import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, toHex } from "viem";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ARTIFACTS_DIR = path.resolve(__dirname, "../artifacts/contracts");
const ABI_OUT_DIR = path.resolve(__dirname, "../abi");

interface ArtifactJson {
  contractName: string;
  abi: Array<{ type: string; name?: string; [key: string]: unknown }>;
}

function loadArtifact(relPath: string): ArtifactJson {
  const fullPath = path.join(ARTIFACTS_DIR, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(
      `Missing artifact at ${fullPath}. Run 'npx hardhat compile' first.`,
    );
  }
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

function mergeErrorItems(
  baseAbi: ArtifactJson["abi"],
  extraSources: ArtifactJson["abi"][],
): ArtifactJson["abi"] {
  const seenErrors = new Set(
    baseAbi.filter((item) => item.type === "error").map((item) => item.name),
  );
  const merged = [...baseAbi];
  for (const src of extraSources) {
    for (const item of src) {
      if (item.type === "error" && item.name && !seenErrors.has(item.name)) {
        seenErrors.add(item.name);
        merged.push(item);
      }
    }
  }
  return merged;
}

function main() {
  fs.mkdirSync(ABI_OUT_DIR, { recursive: true });

  const lcArt = loadArtifact("TradeChainLC.sol/TradeChainLC.json");
  const vaultArt = loadArtifact(
    "TradeChainDocumentVault.sol/TradeChainDocumentVault.json",
  );
  const regArt = loadArtifact("TradeChainRegistry.sol/TradeChainRegistry.json");
  const tokenArt = loadArtifact("TradeStablecoin.sol/TradeStablecoin.json");
  const errArt = loadArtifact(
    "libraries/TradeChainErrors.sol/TradeChainErrors.json",
  );

  // Enrich TradeChainLC ABI with custom errors from TradeChainErrors, Vault, and Registry
  // so Go, Python, and Frontend clients decode nested custom revert errors automatically.
  const enrichedLCAbi = mergeErrorItems(lcArt.abi, [
    errArt.abi,
    vaultArt.abi,
    regArt.abi,
  ]);

  const exportsMap: Record<string, unknown> = {
    "TradeChainLC.json": {
      contractName: "TradeChainLC",
      abi: enrichedLCAbi,
    },
    "TradeChainDocumentVault.json": {
      contractName: "TradeChainDocumentVault",
      abi: mergeErrorItems(vaultArt.abi, [errArt.abi]),
    },
    "TradeChainRegistry.json": {
      contractName: "TradeChainRegistry",
      abi: mergeErrorItems(regArt.abi, [errArt.abi]),
    },
    "TradeStablecoin.json": {
      contractName: "TradeStablecoin",
      abi: mergeErrorItems(tokenArt.abi, [errArt.abi]),
    },
    "constants.json": {
      tokenDecimals: 6,
      LCState: {
        0: "DRAFT",
        1: "ISSUED",
        2: "FUNDED",
        3: "DOCUMENTS_SUBMITTED",
        4: "UNDER_REVIEW",
        5: "APPROVED",
        6: "DISPUTED",
        7: "SETTLED",
        8: "EXPIRED",
      },
      ActorRole: {
        0: "NONE",
        1: "IMPORTER",
        2: "EXPORTER",
        3: "ISSUING_BANK",
        4: "ADVISING_BANK",
        5: "VERIFIER",
      },
      DocumentType: {
        0: "commercial_invoice",
        1: "packing_list",
        2: "bill_of_lading",
        3: "certificate_of_origin",
      },
      VerificationOutcome: {
        0: "NONE",
        1: "PASS",
        2: "FAIL",
        3: "REVIEW",
      },
      RoleHashes: {
        DEFAULT_ADMIN_ROLE:
          "0x0000000000000000000000000000000000000000000000000000000000000000",
        IMPORTER_ROLE: keccak256(toHex("IMPORTER_ROLE")),
        EXPORTER_ROLE: keccak256(toHex("EXPORTER_ROLE")),
        ISSUING_BANK_ROLE: keccak256(toHex("ISSUING_BANK_ROLE")),
        ADVISING_BANK_ROLE: keccak256(toHex("ADVISING_BANK_ROLE")),
        VERIFIER_ROLE: keccak256(toHex("VERIFIER_ROLE")),
      },
      LifecycleActions: [
        "create",
        "issue",
        "advise",
        "fund",
        "submit_documents",
        "attest_documents",
        "begin_review",
        "record_verification",
        "approve",
        "dispute",
        "amend",
        "settle",
        "expire",
      ],
    },
  };

  for (const [fileName, payload] of Object.entries(exportsMap)) {
    const outPath = path.join(ABI_OUT_DIR, fileName);
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
    console.log(`Exported ${outPath}`);
  }
}

main();
