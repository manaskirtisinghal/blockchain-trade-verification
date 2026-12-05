import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Hardhat Ignition deployment module for the TradeChain blockchain layer.
 * Deploys 6-decimal settlement tokens (USD, EUR, GBP), TradeChainRegistry,
 * TradeChainDocumentVault, and TradeChainLC, and wires authorization + currencies.
 */
export default buildModule("TradeChainModule", (m) => {
  const admin = m.getAccount(0);
  const faucetEnabled = m.getParameter("faucetEnabled", true);

  const mUSD = m.contract(
    "TradeStablecoin",
    ["TradeChain Mock USD", "mUSD", "USD", admin, faucetEnabled],
    { id: "TradeStablecoinUSD" },
  );
  const mEUR = m.contract(
    "TradeStablecoin",
    ["TradeChain Mock EUR", "mEUR", "EUR", admin, faucetEnabled],
    { id: "TradeStablecoinEUR" },
  );
  const mGBP = m.contract(
    "TradeStablecoin",
    ["TradeChain Mock GBP", "mGBP", "GBP", admin, faucetEnabled],
    { id: "TradeStablecoinGBP" },
  );

  const registry = m.contract("TradeChainRegistry", [admin]);
  const documentVault = m.contract("TradeChainDocumentVault", [admin]);
  const tradeChainLC = m.contract("TradeChainLC", [registry, documentVault]);

  m.call(documentVault, "setLCController", [tradeChainLC], {
    id: "SetDocumentVaultController",
  });

  m.call(registry, "registerCurrencyToken", ["USD", mUSD], {
    id: "RegisterUSD",
  });
  m.call(registry, "registerCurrencyToken", ["EUR", mEUR], {
    id: "RegisterEUR",
  });
  m.call(registry, "registerCurrencyToken", ["GBP", mGBP], {
    id: "RegisterGBP",
  });

  return {
    mUSD,
    mEUR,
    mGBP,
    registry,
    documentVault,
    tradeChainLC,
  };
});
