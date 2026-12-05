import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { network } from "hardhat";

import TradeChainModule from "../ignition/modules/TradeChain.js";
import {
  decimalAmountToUnits,
  pctToBps,
  unitsToDecimalAmount,
} from "../integration/viemClientExample.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ABI_DIR = path.resolve(__dirname, "../abi");

describe("TradeChain — Ignition Deployment, Exported ABIs & Integration Helpers", function () {
  it("deploys full contract suite via Hardhat Ignition and wires currencies & controller", async function () {
    const conn = await network.create();
    const { ignition } = conn;

    const deployed = await ignition.deploy(TradeChainModule);

    assert.equal(await deployed.mUSD.read.decimals(), 6);
    assert.equal(await deployed.mEUR.read.decimals(), 6);
    assert.equal(await deployed.mGBP.read.decimals(), 6);

    assert.equal(
      (await deployed.documentVault.read.lcController()).toLowerCase(),
      deployed.tradeChainLC.address.toLowerCase(),
    );
    assert.equal(
      (await deployed.registry.read.getCurrencyToken(["USD"])).toLowerCase(),
      deployed.mUSD.address.toLowerCase(),
    );
    assert.equal(
      (await deployed.registry.read.getCurrencyToken(["EUR"])).toLowerCase(),
      deployed.mEUR.address.toLowerCase(),
    );
    assert.equal(
      (await deployed.registry.read.getCurrencyToken(["GBP"])).toLowerCase(),
      deployed.mGBP.address.toLowerCase(),
    );
  });

  it("exports valid committed ABIs and lossless decimal/unit conversion helpers", async function () {
    const expectedFiles = [
      "TradeChainLC.json",
      "TradeChainDocumentVault.json",
      "TradeChainRegistry.json",
      "TradeStablecoin.json",
      "constants.json",
    ];
    for (const file of expectedFiles) {
      assert.equal(
        fs.existsSync(path.join(ABI_DIR, file)),
        true,
        `Missing exported file: ${file}`,
      );
    }

    const lcJson = JSON.parse(
      fs.readFileSync(path.join(ABI_DIR, "TradeChainLC.json"), "utf8"),
    );
    const eventNames = new Set(
      lcJson.abi
        .filter((x: { type: string }) => x.type === "event")
        .map((x: { name: string }) => x.name),
    );
    for (const requiredEvent of [
      "LCLifecycleTransition",
      "LCCreated",
      "LCIssued",
      "LCAdvised",
      "LCFunded",
      "DocumentsSubmitted",
      "DocumentPresentationAttested",
      "ReviewStarted",
      "VerificationRecorded",
      "LCApproved",
      "LCDisputed",
      "AmendmentProposed",
      "AmendmentConsented",
      "LCAmended",
      "LCSettled",
      "LCExpiredEvent",
    ]) {
      assert.equal(
        eventNames.has(requiredEvent),
        true,
        `Missing event ${requiredEvent} in TradeChainLC ABI`,
      );
    }

    const errorNames = new Set(
      lcJson.abi
        .filter((x: { type: string }) => x.type === "error")
        .map((x: { name: string }) => x.name),
    );
    for (const requiredErr of [
      "UnauthorizedRole",
      "InvalidState",
      "FundingAmountMismatch",
      "VerificationNotPass",
      "BeneficiaryMismatch",
      "NotExpired",
      "LCExpired",
      "MissingAmendmentConsent",
    ]) {
      assert.equal(
        errorNames.has(requiredErr),
        true,
        `Missing error ${requiredErr} in TradeChainLC ABI`,
      );
    }

    // Verify lossless conversion helpers
    assert.equal(decimalAmountToUnits("105000"), 105_000_000_000n);
    assert.equal(decimalAmountToUnits("1201027.75"), 1_201_027_750_000n);
    assert.equal(unitsToDecimalAmount(1_225_048_310_000n), "1225048.31");
    assert.equal(pctToBps(5), 500);
    assert.equal(pctToBps(2), 200);
  });
});
