import "dotenv/config";
import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { configVariable, defineConfig } from "hardhat/config";

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.39",
        settings: {
          optimizer: {
            enabled: true,
            runs: 10,
          },
          viaIR: true,
        },
      },
      production: {
        version: "0.8.39",
        settings: {
          optimizer: {
            enabled: true,
            runs: 10,
          },
          viaIR: true,
        },
      },
    },
  },
  networks: {
    // Used by `hardhat node`. CHAIN_INITIAL_DATE lets the demo chain start
    // before the synthetic dataset's 2026 trade dates (tests use their own network).
    node: {
      type: "edr-simulated",
      chainType: "l1",
      ...(process.env.CHAIN_INITIAL_DATE
        ? { initialDate: process.env.CHAIN_INITIAL_DATE }
        : {}),
    },
    hardhatMainnet: {
      type: "edr-simulated",
      chainType: "l1",
    },
    hardhatOp: {
      type: "edr-simulated",
      chainType: "op",
    },
    localhost: {
      type: "http",
      chainType: "l1",
      url: process.env.LOCAL_RPC_URL || "http://127.0.0.1:8545",
    },
    sepolia: {
      type: "http",
      chainType: "l1",
      url: configVariable("SEPOLIA_RPC_URL"),
      accounts: [configVariable("SEPOLIA_PRIVATE_KEY")],
    },
  },
});
