// Local Demo scenario definitions & live Hardhat runner.
// Clearly separates real on-chain local-testnet execution (chainId 31337)
// from synthetic/simulated preview metadata.
import { getAddress } from 'viem'
import { genai } from './api'
import { tokenAbi } from './chain'
import { logger } from './logger'
import { toCreateParams, toDocumentInput } from './format'

export const DEMO_SCENARIOS = [
  {
    id: 'happy',
    title: 'Happy Path Settlement',
    badge: 'TRN-001 · Clean Presentation',
    description:
      'Creates LC, issues, advises, locks escrow in mock tokens, presents 4 synthetic documents, verifies PASS, approves payout, and settles with residual tolerance refund.',
    steps: ['Create LC', 'Issue LC', 'Advise LC', 'Fund Escrow', 'Submit Docs', 'Begin Review', 'Verify (PASS)', 'Approve', 'Settle'],
    preferredCasePrefix: 'TRN-001',
  },
  {
    id: 'dispute',
    title: 'Discrepancy & Dispute Recovery',
    badge: 'TRN-003 · Amount Over Cap → Fix',
    description:
      'Presents an invoice exceeding the tolerance cap, triggers deterministic FAIL + Issuing Bank dispute, then resubmits corrected documents for review and settlement.',
    steps: ['Create LC', 'Issue LC', 'Fund Escrow', 'Submit Discrepant Docs', 'Verify (FAIL)', 'Dispute LC'],
    preferredCasePrefix: 'TRN-003',
  },
  {
    id: 'amendment',
    title: 'Dual-Consent Amendment',
    badge: 'LIFE-002 · Importer + Exporter Consent',
    description:
      'Issues and funds an LC, proposes a shipment/presentation amendment, records both Importer and Exporter consent, and executes the amendment via Issuing Bank.',
    steps: ['Create LC', 'Issue LC', 'Fund Escrow', 'Propose Amendment', 'Importer Consent', 'Exporter Consent', 'Execute Amendment'],
    preferredCasePrefix: 'TRN-002',
  },
  {
    id: 'expiry',
    title: 'Expiry & Escrow Refund',
    badge: 'LIFE-003 · Strict Timestamp Refund',
    description:
      'Issues and funds an LC, advances local Hardhat chain time strictly past expiryTimestamp, and triggers expireLC to return 100% of locked escrow to the Importer.',
    steps: ['Create LC', 'Issue LC', 'Fund Escrow', 'Advance Chain Clock', 'Expire & Refund'],
    preferredCasePrefix: 'TRN-004',
  },
]

/**
 * Execute a real multi-step scenario on the local Hardhat chain (31337)
 * using the deployed TradeChainLC contract and synthetic dataset samples.
 */
export async function executeLocalDemoScenario(scenarioId, { chain, onProgress }) {
  const step = (msg) => {
    logger.info('DEMO', `[${scenarioId}] ${msg}`)
    if (onProgress) onProgress(msg)
  }

  step('Loading synthetic sample catalog…')
  const { items: samples = [] } = await genai.samples()
  const scenario = DEMO_SCENARIOS.find((s) => s.id === scenarioId)
  const chosen =
    samples.find((s) => !s.synthetic_extension && s.case_id === scenario?.preferredCasePrefix) ||
    samples.find((s) => !s.synthetic_extension)
  if (!chosen) throw new Error('No synthetic sample cases available from GenAI service.')

  const sample = await genai.sample(chosen.case_id)
  const rawParams = structuredClone(sample.create_lc_params)
  const suffix = Math.floor(Date.now() % 10000)
  const lcId = `${rawParams.lcId}-D${suffix}`
  rawParams.lcId = lcId

  const chainNow = await chain.chainTime()
  const baseIssue = Math.max(Number(rawParams.timeline.issueDate), chainNow)
  if (scenarioId === 'expiry') {
    rawParams.timeline.issueDate = String(chainNow)
    rawParams.timeline.latestShipmentDate = String(chainNow + 86400)
    rawParams.timeline.expiryTimestamp = String(chainNow + 172800)
  } else {
    const exp = Number(rawParams.timeline.expiryTimestamp)
    if (exp <= chainNow + 3600) {
      rawParams.timeline.issueDate = String(chainNow)
      rawParams.timeline.latestShipmentDate = String(chainNow + 86400 * 15)
      rawParams.timeline.expiryTimestamp = String(chainNow + 86400 * 45)
    } else {
      rawParams.timeline.issueDate = String(baseIssue)
    }
  }

  const createArgs = toCreateParams(rawParams)

  step(`1/5 Creating ${lcId} as Importer…`)
  await chain.write('IMPORTER', {
    functionName: 'createLC',
    args: [createArgs, `Local demo (${scenarioId}) created from synthetic ${chosen.case_id}`],
  })

  step(`2/5 Issuing ${lcId} as Issuing Bank…`)
  await chain.write('ISSUING_BANK', {
    functionName: 'issueLC',
    args: [lcId, 'Demo: credit approved and issued'],
  })

  if (scenarioId === 'happy') {
    step(`Advising ${lcId} as Advising Bank…`)
    await chain.write('ADVISING_BANK', {
      functionName: 'adviseLC',
      args: [lcId, 'Demo: LC authenticated and advised'],
    })
  }

  const overview = await chain.read('getLCOverview', [lcId])
  const maxClaim = BigInt(overview.escrow.maximumClaimUnits)
  const token = getAddress(overview.settlementToken)
  const importerAddr = chain.account('IMPORTER').address
  const allowance = await chain.read('allowance', [importerAddr, chain.lcAddress], { address: token, abi: tokenAbi })
  if (allowance < maxClaim) {
    step('Approving mock token allowance…')
    await chain.write('IMPORTER', {
      address: token,
      abi: tokenAbi,
      functionName: 'approve',
      args: [chain.lcAddress, maxClaim],
    })
  }

  step(`3/5 Funding escrow (${lcId}) as Importer…`)
  await chain.write('IMPORTER', {
    functionName: 'fundLC',
    args: [lcId, maxClaim, 'Demo: escrow funded at maximum claim capacity'],
  })

  if (scenarioId === 'expiry') {
    const target = Number(rawParams.timeline.expiryTimestamp) + 10
    step('Advancing local chain clock past expiry…')
    await chain.advanceTo(target)
    step(`Expiring ${lcId} & refunding escrow to Importer…`)
    await chain.write('IMPORTER', {
      functionName: 'expireLC',
      args: [lcId, 'Demo: LC expired without compliant presentation'],
    })
    return lcId
  }

  if (scenarioId === 'amendment') {
    step('4/5 Proposing amendment as Importer…')
    await chain.write('IMPORTER', {
      functionName: 'proposeAmendment',
      args: [
        lcId,
        {
          newLatestShipmentDate: BigInt(Number(rawParams.timeline.latestShipmentDate) + 86400 * 5),
          newPresentationDays: Number(rawParams.timeline.presentationDays) + 5,
          newGoodsDescription: `${rawParams.goods.description} (Amended)`,
          newAcceptedAlias: 'Amended Goods Alias',
          newPortOfLoading: rawParams.shipment.portOfLoading,
          newPortOfDischarge: rawParams.shipment.portOfDischarge,
          newPartialShipmentsAllowed: true,
          rationale: 'Demo: extend shipment window and allow partial shipments',
        },
      ],
    })
    step('Consenting amendment as Exporter…')
    await chain.write('EXPORTER', {
      functionName: 'consentAmendment',
      args: [lcId, 1],
    })
    step('5/5 Executing dual-consented amendment as Issuing Bank…')
    await chain.write('ISSUING_BANK', {
      functionName: 'executeAmendment',
      args: [lcId, 1, 'Demo: both trade parties consented'],
    })
    return lcId
  }

  // Happy or Dispute path: pin documents & submit
  step('4/5 Pinning synthetic documents to IPFS & submitting on-chain…')
  const pinned = await genai.pinSample(chosen.case_id)
  await chain.write('EXPORTER', {
    functionName: 'submitDocuments',
    args: [lcId, pinned.documents.map(toDocumentInput), `Demo: presented ${chosen.case_id} documents`],
  })

  await chain.write('ISSUING_BANK', {
    functionName: 'beginReview',
    args: [lcId, 'Demo: opening bank examination'],
  })

  step('5/5 Running deterministic verification & recording result on-chain…')
  const verResult = await genai.verify(lcId, true)
  const outcome = verResult?.report?.overall_status || verResult?.outcome

  if (scenarioId === 'happy' && outcome === 'PASS') {
    const claimUnits = BigInt(verResult?.report?.invoice_claim_units || rawParams.financials.amountUnits)
    const payout = claimUnits > maxClaim ? maxClaim : claimUnits
    await chain.write('ISSUING_BANK', {
      functionName: 'approveLC',
      args: [lcId, payout, 'Demo: complying presentation approved'],
    })
    await chain.write('ISSUING_BANK', {
      functionName: 'settleLC',
      args: [lcId, getAddress(rawParams.parties.exporter), 'Demo: atomic settlement executed'],
    })
  } else if (outcome !== 'PASS') {
    const codes = verResult?.report?.discrepancy_codes || ['AMOUNT_EXCEEDS_TOLERANCE']
    await chain.write('ISSUING_BANK', {
      functionName: 'disputeLC',
      args: [lcId, codes, 'Demo: discrepancy detected by deterministic compliance rules'],
    })
  }

  return lcId
}
