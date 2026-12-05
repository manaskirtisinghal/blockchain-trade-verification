import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { keccak256, toHex } from "viem";
import {
  ActorRole,
  LCState,
  VerificationOutcome,
  deployTradeChainFixture,
} from "./helpers/setupTradeChain.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LIFECYCLE_DIR = path.resolve(
  __dirname,
  "../../../docs/Data and FAQs/UC03_TradeChain_Sample_Data/TradeChain_Participant_Dataset_v1.1/lifecycle",
);

interface CatalogEntry {
  fixture_id: string;
  title: string;
  path: string;
}

interface FixtureStep {
  step: number;
  action: {
    action: string;
    actor_role: string;
    time: string;
    amount_units?: string;
    result?: "PASS" | "FAIL" | "REVIEW";
    payout_units?: string;
    payee_role?: string;
    importer_consent?: boolean;
    exporter_consent?: boolean;
  };
  expected: {
    accepted: boolean;
    error_code: string | null;
    state: keyof typeof LCState;
    escrow_units: string;
    exporter_released_units: string;
    importer_refunded_units: string;
  };
}

interface LifecycleFixture {
  fixture_id: string;
  title: string;
  initial_state: keyof typeof LCState;
  lc_id: string;
  currency_label: string;
  mock_token_decimals: number;
  maximum_claim_units: string;
  expiry_timestamp: string;
  trace: FixtureStep[];
  expected_final: {
    state: keyof typeof LCState;
    deposited_units: string;
    escrow_units: string;
    exporter_released_units: string;
    importer_refunded_units: string;
  };
}

const STATE_NAMES: Record<number, keyof typeof LCState> = {
  0: "DRAFT",
  1: "ISSUED",
  2: "FUNDED",
  3: "DOCUMENTS_SUBMITTED",
  4: "UNDER_REVIEW",
  5: "APPROVED",
  6: "DISPUTED",
  7: "SETTLED",
  8: "EXPIRED",
};

const ERROR_CODE_TO_SOLIDITY_ERROR = {
  FUNDING_AMOUNT_MISMATCH: "FundingAmountMismatch",
  UNAUTHORIZED_ROLE: "UnauthorizedRole",
  INVALID_STATE: "InvalidState",
  VERIFICATION_NOT_PASS: "VerificationNotPass",
  BENEFICIARY_MISMATCH: "BeneficiaryMismatch",
  NOT_EXPIRED: "NotExpired",
  LC_EXPIRED: "LCExpired",
  MISSING_AMENDMENT_CONSENT: "MissingAmendmentConsent",
} as const satisfies Record<string, string>;

type MappedErrorName =
  (typeof ERROR_CODE_TO_SOLIDITY_ERROR)[keyof typeof ERROR_CODE_TO_SOLIDITY_ERROR];

function parseIsoSeconds(iso: string): bigint {
  return BigInt(Math.floor(new Date(iso).getTime() / 1000));
}

describe("TradeChain — Official Dataset Lifecycle Fixtures (LIFE-001..LIFE-016) & Indexer Events", function () {
  const catalog: CatalogEntry[] = JSON.parse(
    fs.readFileSync(path.join(LIFECYCLE_DIR, "catalog.json"), "utf8"),
  );

  for (const entry of catalog) {
    it(`${entry.fixture_id}: ${entry.title}`, async function () {
      const fixture: LifecycleFixture = JSON.parse(
        fs.readFileSync(path.join(LIFECYCLE_DIR, entry.path), "utf8"),
      );

      const {
        viem,
        publicClient,
        testClient,
        importer,
        exporter,
        issuingBank,
        advisingBank,
        verifier,
        mUSD,
        documentVault,
        tradeChainLC,
        buildSampleLCParams,
        buildSampleDocuments,
      } = await deployTradeChainFixture();

      assert.equal(await mUSD.read.decimals(), fixture.mock_token_decimals);

      // Shift timestamps uniformly forward from current EVM block so every 1-second boundary
      // in the 2026-06/07 fixtures is preserved identically on a live local chain.
      const currentBlock = await publicClient.getBlock();
      const rawFirstStepTs = parseIsoSeconds(fixture.trace[0].action.time);
      const rawExpiryTs = parseIsoSeconds(fixture.expiry_timestamp);
      const timeShift = currentBlock.timestamp + 3600n - rawFirstStepTs;

      const shiftedExpiryTs = rawExpiryTs + timeShift;
      const createTs = rawFirstStepTs + timeShift - 60n;

      // Pre-approve generous ERC-20 allowance so contract-level funding checks are exercised
      await mUSD.write.approve([tradeChainLC.address, 500_000_000_000n], {
        account: importer.account,
      });

      await testClient.setNextBlockTimestamp({ timestamp: createTs });
      const lcParams = buildSampleLCParams({
        lcId: fixture.lc_id,
        currency: fixture.currency_label,
        amountUnits: 100_000_000_000n, // 100,000.00 base + 5% (500 bps) = 105,000,000,000 max claim
        amountToleranceBps: 500,
        issueDate: createTs,
        latestShipmentDate: shiftedExpiryTs - 86400n * 5n,
        expiryTimestamp: shiftedExpiryTs,
      });
      await tradeChainLC.write.createLC(
        [lcParams, `Seed ${fixture.fixture_id}`],
        { account: importer.account },
      );

      const initialOverview = await tradeChainLC.read.getLCOverview([
        fixture.lc_id,
      ]);
      assert.equal(
        STATE_NAMES[initialOverview.state],
        fixture.initial_state,
      );
      assert.equal(
        initialOverview.escrow.maximumClaimUnits.toString(),
        fixture.maximum_claim_units,
      );

      const roleWallets: Record<string, typeof importer> = {
        IMPORTER: importer,
        EXPORTER: exporter,
        ISSUING_BANK: issuingBank,
        ADVISING_BANK: advisingBank,
        VERIFIER: verifier,
      };

      let docRound = 0;

      for (const item of fixture.trace) {
        const actor = roleWallets[item.action.actor_role];
        assert.ok(actor, `Unknown actor_role: ${item.action.actor_role}`);

        let stepTs = parseIsoSeconds(item.action.time) + timeShift;

        const executeStepAction = async () => {
          switch (item.action.action) {
            case "issue": {
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              return tradeChainLC.write.issueLC(
                [fixture.lc_id, `Fixture ${fixture.fixture_id}: issue`],
                { account: actor.account },
              );
            }
            case "fund": {
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              return tradeChainLC.write.fundLC(
                [
                  fixture.lc_id,
                  BigInt(item.action.amount_units!),
                  `Fixture ${fixture.fixture_id}: fund`,
                ],
                { account: actor.account },
              );
            }
            case "submit_documents": {
              docRound++;
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              return tradeChainLC.write.submitDocuments(
                [
                  fixture.lc_id,
                  buildSampleDocuments(`${fixture.fixture_id}-R${docRound}`),
                  `Fixture ${fixture.fixture_id}: submit_documents`,
                ],
                { account: actor.account },
              );
            }
            case "begin_review": {
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              return tradeChainLC.write.beginReview(
                [fixture.lc_id, `Fixture ${fixture.fixture_id}: begin_review`],
                { account: actor.account },
              );
            }
            case "record_verification": {
              const ov = await tradeChainLC.read.getLCOverview([fixture.lc_id]);
              const sub = await documentVault.read.getSubmission([
                fixture.lc_id,
                ov.currentSubmissionVersion,
              ]);
              const outcomeMap = {
                PASS: VerificationOutcome.PASS,
                FAIL: VerificationOutcome.FAIL,
                REVIEW: VerificationOutcome.REVIEW,
              } as const;
              const outcome = outcomeMap[item.action.result!];
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              return tradeChainLC.write.recordVerification(
                [
                  {
                    lcId: fixture.lc_id,
                    submissionVersion: ov.currentSubmissionVersion,
                    bundleHash: sub.bundleHash,
                    outcome,
                    invoiceClaimUnits: 100_000_000_000n,
                    discrepancyCodes:
                      outcome === VerificationOutcome.FAIL
                        ? ["AMOUNT_EXCEEDS_TOLERANCE"]
                        : outcome === VerificationOutcome.REVIEW
                          ? ["LOW_DOCUMENT_QUALITY"]
                          : [],
                    reportHash: keccak256(
                      toHex(`${fixture.fixture_id}-step-${item.step}`),
                    ),
                    reportUri: `reports/${fixture.fixture_id}/step-${item.step}.json`,
                    aiSummaryHash: keccak256(
                      toHex(`summary-${fixture.fixture_id}-${item.step}`),
                    ),
                    aiConfidenceBps: 9400,
                  },
                  `Fixture ${fixture.fixture_id}: record_verification`,
                ],
                { account: actor.account },
              );
            }
            case "approve": {
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              return tradeChainLC.write.approveLC(
                [
                  fixture.lc_id,
                  BigInt(item.action.payout_units!),
                  `Fixture ${fixture.fixture_id}: approve`,
                ],
                { account: actor.account },
              );
            }
            case "dispute": {
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              return tradeChainLC.write.disputeLC(
                [
                  fixture.lc_id,
                  ["LATE_SHIPMENT"],
                  `Fixture ${fixture.fixture_id}: dispute`,
                ],
                { account: actor.account },
              );
            }
            case "amend": {
              // Real multi-party amendment flow: Issuing Bank proposes, consenting trade parties sign,
              // then Issuing Bank executes `executeAmendment`.
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              await tradeChainLC.write.proposeAmendment(
                [
                  fixture.lc_id,
                  {
                    newLatestShipmentDate: shiftedExpiryTs - 86400n * 2n,
                    newPresentationDays: 21,
                    newGoodsDescription:
                      "Portable ultrasound diagnostic systems, model U7 (amended)",
                    newAcceptedAlias: "",
                    newPortOfLoading: "Yokohama, Japan",
                    newPortOfDischarge: "Mombasa, Kenya",
                    newPartialShipmentsAllowed: false,
                    rationale: `Fixture ${fixture.fixture_id}: amend`,
                  },
                ],
                { account: issuingBank.account },
              );
              const amendCount = await documentVault.read.getAmendmentCount([
                fixture.lc_id,
              ]);
              if (item.action.importer_consent) {
                stepTs += 1n;
                await testClient.setNextBlockTimestamp({ timestamp: stepTs });
                await tradeChainLC.write.consentAmendment(
                  [fixture.lc_id, amendCount],
                  { account: importer.account },
                );
              }
              if (item.action.exporter_consent) {
                stepTs += 1n;
                await testClient.setNextBlockTimestamp({ timestamp: stepTs });
                await tradeChainLC.write.consentAmendment(
                  [fixture.lc_id, amendCount],
                  { account: exporter.account },
                );
              }
              stepTs += 1n;
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              return tradeChainLC.write.executeAmendment(
                [
                  fixture.lc_id,
                  amendCount,
                  `Fixture ${fixture.fixture_id}: amend`,
                ],
                { account: actor.account },
              );
            }
            case "settle": {
              const payeeWallet = roleWallets[item.action.payee_role!];
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              return tradeChainLC.write.settleLC(
                [
                  fixture.lc_id,
                  payeeWallet.account.address,
                  `Fixture ${fixture.fixture_id}: settle`,
                ],
                { account: actor.account },
              );
            }
            case "expire": {
              await testClient.setNextBlockTimestamp({ timestamp: stepTs });
              return tradeChainLC.write.expireLC(
                [fixture.lc_id, `Fixture ${fixture.fixture_id}: expire`],
                { account: actor.account },
              );
            }
            default:
              throw new Error(`Unsupported fixture action: ${item.action.action}`);
          }
        };

        if (item.expected.accepted) {
          await executeStepAction();
        } else {
          const expectedErrorName: MappedErrorName | undefined =
            ERROR_CODE_TO_SOLIDITY_ERROR[
              item.expected.error_code as keyof typeof ERROR_CODE_TO_SOLIDITY_ERROR
            ];
          assert.ok(
            expectedErrorName,
            `Unmapped error_code: ${item.expected.error_code}`,
          );
          if (expectedErrorName === "MissingAmendmentConsent") {
            await viem.assertions.revertWithCustomError(
              executeStepAction(),
              documentVault,
              expectedErrorName,
            );
          } else {
            await viem.assertions.revertWithCustomError(
              executeStepAction(),
              tradeChainLC,
              expectedErrorName,
            );
          }
        }

        const ovAfter = await tradeChainLC.read.getLCOverview([fixture.lc_id]);
        assert.equal(
          STATE_NAMES[ovAfter.state],
          item.expected.state,
          `Step ${item.step} state mismatch`,
        );
        assert.equal(
          ovAfter.escrow.escrowUnits.toString(),
          item.expected.escrow_units,
          `Step ${item.step} escrow_units mismatch`,
        );
        assert.equal(
          ovAfter.escrow.exporterReleasedUnits.toString(),
          item.expected.exporter_released_units,
          `Step ${item.step} exporter_released_units mismatch`,
        );
        assert.equal(
          ovAfter.escrow.importerRefundedUnits.toString(),
          item.expected.importer_refunded_units,
          `Step ${item.step} importer_refunded_units mismatch`,
        );
      }

      // Verify final expected projection and on-chain ERC-20 escrow balance
      const finalOverview = await tradeChainLC.read.getLCOverview([
        fixture.lc_id,
      ]);
      assert.equal(
        STATE_NAMES[finalOverview.state],
        fixture.expected_final.state,
      );
      assert.equal(
        finalOverview.escrow.depositedUnits.toString(),
        fixture.expected_final.deposited_units,
      );
      assert.equal(
        finalOverview.escrow.escrowUnits.toString(),
        fixture.expected_final.escrow_units,
      );
      assert.equal(
        finalOverview.escrow.exporterReleasedUnits.toString(),
        fixture.expected_final.exporter_released_units,
      );
      assert.equal(
        finalOverview.escrow.importerRefundedUnits.toString(),
        fixture.expected_final.importer_refunded_units,
      );
      assert.equal(
        (await mUSD.read.balanceOf([tradeChainLC.address])).toString(),
        fixture.expected_final.escrow_units,
      );
    });
  }

  it("emits Go-indexer-compatible LCLifecycleTransition & domain logs with unique deduplication keys", async function () {
    const {
      publicClient,
      importer,
      exporter,
      issuingBank,
      advisingBank,
      verifier,
      mUSD,
      documentVault,
      tradeChainLC,
      buildSampleLCParams,
      buildSampleDocuments,
    } = await deployTradeChainFixture();

    const startBlock = await publicClient.getBlockNumber();
    const lcId = "LC-INDEXER-001";

    await mUSD.write.approve([tradeChainLC.address, 105_000_000_000n], {
      account: importer.account,
    });

    await tradeChainLC.write.createLC(
      [buildSampleLCParams({ lcId }), "Synthetic fixture: create"],
      { account: importer.account },
    );
    await tradeChainLC.write.issueLC([lcId, "Synthetic fixture: issue"], {
      account: issuingBank.account,
    });
    await tradeChainLC.write.adviseLC([lcId, "Synthetic fixture: advise"], {
      account: advisingBank.account,
    });
    await tradeChainLC.write.fundLC(
      [lcId, 105_000_000_000n, "Synthetic fixture: fund"],
      { account: importer.account },
    );
    await tradeChainLC.write.submitDocuments(
      [lcId, buildSampleDocuments("IDX"), "Synthetic fixture: submit_documents"],
      { account: exporter.account },
    );
    await tradeChainLC.write.beginReview(
      [lcId, "Synthetic fixture: begin_review"],
      { account: issuingBank.account },
    );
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
          reportHash: keccak256(toHex("idx-report")),
          reportUri: "reports/idx.json",
          aiSummaryHash: keccak256(toHex("idx-summary")),
          aiConfidenceBps: 9800,
        },
        "Synthetic fixture: record_verification",
      ],
      { account: verifier.account },
    );
    await tradeChainLC.write.approveLC(
      [lcId, 100_000_000_000n, "Synthetic fixture: approve"],
      { account: issuingBank.account },
    );
    await tradeChainLC.write.settleLC(
      [lcId, exporter.account.address, "Synthetic fixture: settle"],
      { account: issuingBank.account },
    );

    const chainId = await publicClient.getChainId();
    const transitions = await publicClient.getContractEvents({
      address: tradeChainLC.address,
      abi: tradeChainLC.abi,
      eventName: "LCLifecycleTransition",
      fromBlock: startBlock,
      strict: true,
    });

    assert.equal(transitions.length, 9);

    const actions = transitions.map((ev) => ev.args.action);
    assert.deepEqual(actions, [
      "create",
      "issue",
      "advise",
      "fund",
      "submit_documents",
      "begin_review",
      "record_verification",
      "approve",
      "settle",
    ]);

    // Check deduplication key uniqueness: (chain_id, contract_address, transaction_hash, log_index)
    const dedupKeys = new Set<string>();
    for (const ev of transitions) {
      assert.equal(ev.args.lcId, lcId);
      assert.equal(ev.args.lcIdHash, keccak256(toHex(lcId)));
      assert.ok(ev.blockHash);
      assert.ok(ev.transactionHash);
      assert.equal(typeof ev.removed, "boolean");

      const key = `${chainId}:${ev.address.toLowerCase()}:${ev.transactionHash}:${ev.logIndex}`;
      assert.equal(dedupKeys.has(key), false, `Duplicate log key: ${key}`);
      dedupKeys.add(key);
    }

    // Verify actor roles match canonical enum values
    assert.equal(transitions[1].args.actorRole, ActorRole.ISSUING_BANK);
    assert.equal(transitions[2].args.actorRole, ActorRole.ADVISING_BANK);
    assert.equal(transitions[3].args.actorRole, ActorRole.IMPORTER);
    assert.equal(transitions[4].args.actorRole, ActorRole.EXPORTER);
    assert.equal(transitions[6].args.actorRole, ActorRole.VERIFIER);
    assert.equal(transitions[8].args.fromState, LCState.APPROVED);
    assert.equal(transitions[8].args.toState, LCState.SETTLED);
  });
});
