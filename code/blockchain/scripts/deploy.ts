import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { network } from "hardhat";
import type { Address } from "viem";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEPLOYMENTS_DIR = path.resolve(__dirname, "../deployments");

const ActorRole = {
  IMPORTER: 1,
  EXPORTER: 2,
  ISSUING_BANK: 3,
  ADVISING_BANK: 4,
  VERIFIER: 5,
} as const;

async function main() {
  const conn = await network.getOrCreate();
  const { viem, networkName } = conn;
  const publicClient = await viem.getPublicClient();
  const walletClients = await viem.getWalletClients();

  const admin = walletClients[0];
  const chainId = await publicClient.getChainId();
  const faucetEnabled = process.env.ENABLE_DEMO_FAUCET !== "false";

  const importerAddr =
    (process.env.IMPORTER_ADDRESS as Address | undefined) ??
    walletClients[1]?.account.address ??
    admin.account.address;
  const exporterAddr =
    (process.env.EXPORTER_ADDRESS as Address | undefined) ??
    walletClients[2]?.account.address ??
    admin.account.address;
  const issuingBankAddr =
    (process.env.ISSUING_BANK_ADDRESS as Address | undefined) ??
    walletClients[3]?.account.address ??
    admin.account.address;
  const advisingBankAddr =
    (process.env.ADVISING_BANK_ADDRESS as Address | undefined) ??
    walletClients[4]?.account.address ??
    admin.account.address;
  const verifierAddr =
    (process.env.VERIFIER_ADDRESS as Address | undefined) ??
    walletClients[5]?.account.address ??
    admin.account.address;

  console.log(
    `Deploying TradeChain contracts to network '${networkName}' (chainId=${chainId})...`,
  );

  const mUSD = await viem.deployContract("TradeStablecoin", [
    "TradeChain Mock USD",
    "mUSD",
    "USD",
    admin.account.address,
    faucetEnabled,
  ]);
  const mEUR = await viem.deployContract("TradeStablecoin", [
    "TradeChain Mock EUR",
    "mEUR",
    "EUR",
    admin.account.address,
    faucetEnabled,
  ]);
  const mGBP = await viem.deployContract("TradeStablecoin", [
    "TradeChain Mock GBP",
    "mGBP",
    "GBP",
    admin.account.address,
    faucetEnabled,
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
  await registry.write.registerCurrencyToken(["EUR", mEUR.address], {
    account: admin.account,
  });
  await registry.write.registerCurrencyToken(["GBP", mGBP.address], {
    account: admin.account,
  });

  await registry.write.grantParticipantRoles(
    [
      [
        importerAddr,
        exporterAddr,
        issuingBankAddr,
        advisingBankAddr,
        verifierAddr,
      ],
      [
        ActorRole.IMPORTER,
        ActorRole.EXPORTER,
        ActorRole.ISSUING_BANK,
        ActorRole.ADVISING_BANK,
        ActorRole.VERIFIER,
      ],
    ],
    { account: admin.account },
  );

  // Seed synthetic importer treasury balances on local chains (10,000,000.00 per currency)
  if (faucetEnabled) {
    const initialTreasury = 10_000_000_000_000n;
    await mUSD.write.mint([importerAddr, initialTreasury], {
      account: admin.account,
    });
    await mEUR.write.mint([importerAddr, initialTreasury], {
      account: admin.account,
    });
    await mGBP.write.mint([importerAddr, initialTreasury], {
      account: admin.account,
    });
  }

  const deploymentBlock = await publicClient.getBlockNumber();

  const manifest = {
    network: networkName,
    chainId,
    deployedAtBlock: Number(deploymentBlock),
    deployedAtIso: new Date().toISOString(),
    tokenDecimals: 6,
    contracts: {
      TradeChainLC: tradeChainLC.address,
      TradeChainDocumentVault: documentVault.address,
      TradeChainRegistry: registry.address,
      tokens: {
        USD: mUSD.address,
        EUR: mEUR.address,
        GBP: mGBP.address,
      },
    },
    actors: {
      ADMIN: admin.account.address,
      IMPORTER: importerAddr,
      EXPORTER: exporterAddr,
      ISSUING_BANK: issuingBankAddr,
      ADVISING_BANK: advisingBankAddr,
      VERIFIER: verifierAddr,
    },
  };

  fs.mkdirSync(DEPLOYMENTS_DIR, { recursive: true });
  const manifestPath = path.join(DEPLOYMENTS_DIR, `${networkName}.json`);
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(manifest, null, 2) + "\n",
    "utf8",
  );

  console.log("Deployment complete:");
  console.log(JSON.stringify(manifest, null, 2));
  console.log(`Saved deployment manifest to ${manifestPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
