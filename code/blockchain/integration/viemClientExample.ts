/**
 * Integration helper utilities for Frontend (React + viem) and TypeScript services.
 * Uses 6-decimal token integer arithmetic matching FAQ Q34 and How_To_Use_Data.md.
 */
import {
  createPublicClient,
  createWalletClient,
  getContract,
  http,
  type Address,
  type Chain,
  type Transport,
  type WalletClient,
} from "viem";
import { hardhat } from "viem/chains";

import TradeChainLCArtifact from "../abi/TradeChainLC.json" with { type: "json" };
import TradeChainDocumentVaultArtifact from "../abi/TradeChainDocumentVault.json" with { type: "json" };
import TradeChainRegistryArtifact from "../abi/TradeChainRegistry.json" with { type: "json" };
import TradeStablecoinArtifact from "../abi/TradeStablecoin.json" with { type: "json" };

export const TOKEN_DECIMALS = 6;
export const UNITS_PER_WHOLE = 1_000_000n;
export const UNITS_PER_CENT = 10_000n;

/**
 * Converts a decimal currency string (up to 2 decimal places, e.g. "1201027.75")
 * into 6-decimal integer token units (`1201027750000n`) without floating-point precision loss.
 */
export function decimalAmountToUnits(amount: string | number): bigint {
  const normalized = String(amount).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new Error(`Invalid currency amount '${amount}' (expected up to 2 decimal places)`);
  }
  const [whole, frac = ""] = normalized.split(".");
  const cents = BigInt(whole) * 100n + BigInt(frac.padEnd(2, "0"));
  return cents * UNITS_PER_CENT;
}

/**
 * Formats 6-decimal integer token units back into a 2-decimal display string (e.g. "105000.00").
 */
export function unitsToDecimalAmount(units: bigint): string {
  const cents = units / UNITS_PER_CENT;
  const whole = cents / 100n;
  const rem = (cents % 100n).toString().padStart(2, "0");
  return `${whole.toString()}.${rem}`;
}

/**
 * Converts a percentage tolerance (e.g. 5 or 2.5) to basis points (`500` or `250`).
 */
export function pctToBps(pct: number): number {
  return Math.round(pct * 100);
}

export interface TradeChainAddresses {
  TradeChainLC: Address;
  TradeChainDocumentVault: Address;
  TradeChainRegistry: Address;
  tokens: Record<string, Address>;
}

export function createTradeChainClients(params: {
  rpcUrl?: string;
  chain?: Chain;
  addresses: TradeChainAddresses;
  walletClient?: WalletClient<Transport, Chain>;
}) {
  const chain = params.chain ?? hardhat;
  const transport = http(params.rpcUrl ?? "http://127.0.0.1:8545");
  const publicClient = createPublicClient({ chain, transport });

  const clientConfig = params.walletClient
    ? { public: publicClient, wallet: params.walletClient }
    : publicClient;

  return {
    publicClient,
    createWalletForAccount: (account: Address) =>
      createWalletClient({ account, chain, transport }),
    lc: getContract({
      address: params.addresses.TradeChainLC,
      abi: TradeChainLCArtifact.abi,
      client: clientConfig,
    }),
    documentVault: getContract({
      address: params.addresses.TradeChainDocumentVault,
      abi: TradeChainDocumentVaultArtifact.abi,
      client: clientConfig,
    }),
    registry: getContract({
      address: params.addresses.TradeChainRegistry,
      abi: TradeChainRegistryArtifact.abi,
      client: clientConfig,
    }),
    getToken: (currency: string) => {
      const tokenAddress = params.addresses.tokens[currency];
      if (!tokenAddress) {
        throw new Error(`No token configured for currency '${currency}'`);
      }
      return getContract({
        address: tokenAddress,
        abi: TradeStablecoinArtifact.abi,
        client: clientConfig,
      });
    },
  };
}
