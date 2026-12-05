import { useState } from 'react'
import { getAddress } from 'viem'
import { CheckCircle2, Clock, FileCheck2, Landmark, ShieldAlert, Vault } from 'lucide-react'
import { useApp } from '../context'
import { useData } from '../hooks'
import { genai, indexer } from '../lib/api'
import { tokenAbi } from '../lib/chain'
import { formatUnits, shortAddress } from '../lib/format'
import { logger } from '../lib/logger'
import { Button, Card, ErrorText, Field, inputClass, KeyValue, Modal } from './ui'

export default function LCActionBar({ lc, chainTime }) {
  const { role, chain, run, busy } = useApp()
  const { data: verifications } = useData(() => indexer.verifications(lc.lc_id), [lc.lc_id])
  const [rationale, setRationale] = useState('')
  const [discrepancyInput, setDiscrepancyInput] = useState('')
  const [settleOpen, setSettleOpen] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState(null)

  const expired = chainTime && Number(chainTime) > Number(lc.expiry_timestamp)
  const canExpire =
    expired &&
    ['IMPORTER', 'ISSUING_BANK'].includes(role) &&
    !['APPROVED', 'SETTLED', 'EXPIRED'].includes(lc.state)

  const activeVersion = lc.current_submission_version
  const activeVerification = (verifications?.items || []).find(
    (v) => v.submission_version === activeVersion,
  )
  const verifiedClaim = activeVerification ? BigInt(activeVerification.invoice_claim_units || 0) : 0n
  const escrowLocked = BigInt(lc.escrow_units || 0)
  const cappedPayout = verifiedClaim > escrowLocked ? escrowLocked : verifiedClaim
  const approvedPayout = BigInt(lc.approved_payout_units || 0)
  const importerRefund = escrowLocked > approvedPayout ? escrowLocked - approvedPayout : 0n

  // Importer funding action
  const fundEscrow = () =>
    run(`Fund escrow ${lc.lc_id}`, async (hooks) => {
      const amount = BigInt(lc.maximum_claim_units)
      const token = getAddress(lc.settlement_token)
      const account = chain.account('IMPORTER').address
      logger.info('IMPORTER', `Initiating escrow funding for ${lc.lc_id}`, {
        currency: lc.currency,
        amountUnits: amount.toString(),
        importer: account,
      })
      const allowance = await chain.read('allowance', [account, chain.lcAddress], {
        address: token,
        abi: tokenAbi,
      })
      if (allowance < amount) {
        logger.info('IMPORTER', `Approving token allowance for ${lc.lc_id}`, { amountUnits: amount.toString() })
        await chain.write('IMPORTER', {
          address: token,
          abi: tokenAbi,
          functionName: 'approve',
          args: [chain.lcAddress, amount],
        })
      }
      const tx = await chain.write('IMPORTER', {
        functionName: 'fundLC',
        args: [lc.lc_id, amount, 'Escrow locked at maximum claim capacity'],
        ...hooks,
      })
      logger.info('IMPORTER', `Escrow funded for ${lc.lc_id}`, { txHash: tx.transactionHash })
      return tx
    })

  // Issuing Bank: run deterministic verification via Python service
  const runVerification = async () => {
    setVerifying(true)
    setVerifyError(null)
    try {
      await run(`Verify ${lc.lc_id} v${activeVersion}`, () => genai.verify(lc.lc_id, true))
    } catch (e) {
      setVerifyError(e.message)
    } finally {
      setVerifying(false)
    }
  }

  const hasActions =
    (role === 'ISSUING_BANK' && ['DRAFT', 'DOCUMENTS_SUBMITTED', 'UNDER_REVIEW', 'APPROVED'].includes(lc.state)) ||
    (role === 'IMPORTER' && lc.state === 'ISSUED') ||
    (role === 'EXPORTER' && ['FUNDED', 'DISPUTED'].includes(lc.state)) ||
    (role === 'ADVISING_BANK' && ((lc.state === 'ISSUED' && !lc.advised) || lc.state === 'DOCUMENTS_SUBMITTED')) ||
    canExpire

  if (!hasActions) return null

  return (
    <>
      <Card
        title="Role Actions"
        subtitle={`Available on-chain actions for ${role.replace('_', ' ')}`}
        className="border-blue-200 bg-blue-50/30"
      >
        <ErrorText>{verifyError}</ErrorText>

        {/* Issuing Bank: Issue Draft */}
        {role === 'ISSUING_BANK' && lc.state === 'DRAFT' && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-700">
              Review the applicant&apos;s LC terms and issue the irrevocable documentary credit on-chain.
            </p>
            <Button
              busy={Boolean(busy)}
              onClick={() =>
                run(`Issue ${lc.lc_id}`, (hooks) =>
                  chain.write('ISSUING_BANK', {
                    functionName: 'issueLC',
                    args: [lc.lc_id, 'Credit approved and issued'],
                    ...hooks,
                  }),
                )
              }
            >
              <Landmark className="h-4 w-4" /> Issue LC
            </Button>
          </div>
        )}

        {/* Advising Bank: Advise LC */}
        {role === 'ADVISING_BANK' && lc.state === 'ISSUED' && !lc.advised && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-700">
              Authenticate the issued LC and advise it to the exporter ({shortAddress(lc.exporter)}).
            </p>
            <Button
              busy={Boolean(busy)}
              onClick={() =>
                run(`Advise ${lc.lc_id}`, (hooks) =>
                  chain.write('ADVISING_BANK', {
                    functionName: 'adviseLC',
                    args: [lc.lc_id, 'LC authenticated and advised to beneficiary'],
                    ...hooks,
                  }),
                )
              }
            >
              <CheckCircle2 className="h-4 w-4" /> Advise LC
            </Button>
          </div>
        )}

        {/* Importer: Fund Escrow */}
        {role === 'IMPORTER' && lc.state === 'ISSUED' && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-slate-700">
              Lock{' '}
              <strong className="tabular-nums">
                {formatUnits(lc.maximum_claim_units, lc.currency)}
              </strong>{' '}
              (base + tolerance in simulated tokens) into smart-contract escrow.
              {!lc.advised && (
                <span className="ml-2 text-xs text-amber-700">(Advising Bank has not advised yet)</span>
              )}
            </div>
            <Button busy={Boolean(busy)} onClick={fundEscrow}>
              <Vault className="h-4 w-4" /> Approve &amp; Fund Escrow
            </Button>
          </div>
        )}

        {/* Exporter: Document Presentation / Resubmission Guidance */}
        {role === 'EXPORTER' && ['FUNDED', 'DISPUTED'].includes(lc.state) && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-700">
              {lc.state === 'DISPUTED'
                ? 'Presentation was disputed by the Issuing Bank. Open the Documents & Verification tab below to re-upload corrected trade documents.'
                : 'Escrow is funded. Open the Documents & Verification tab below to upload and submit trade documents.'}
            </p>
          </div>
        )}

        {/* Advising Bank: Attest Presentation */}
        {role === 'ADVISING_BANK' && lc.state === 'DOCUMENTS_SUBMITTED' && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-700">
              Attest receipt of presentation v{activeVersion} and forward to Issuing Bank.
            </p>
            <Button
              busy={Boolean(busy)}
              onClick={() =>
                run(`Attest presentation ${lc.lc_id}`, (hooks) =>
                  chain.write('ADVISING_BANK', {
                    functionName: 'attestDocumentPresentation',
                    args: [lc.lc_id, activeVersion, 'Presentation received and forwarded'],
                    ...hooks,
                  }),
                )
              }
            >
              <FileCheck2 className="h-4 w-4" /> Attest Presentation v{activeVersion}
            </Button>
          </div>
        )}

        {/* Issuing Bank: Begin Review */}
        {role === 'ISSUING_BANK' && lc.state === 'DOCUMENTS_SUBMITTED' && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-700">
              Submission v{activeVersion} is on-chain. Open bank examination to enable compliance verification.
            </p>
            <Button
              busy={Boolean(busy)}
              onClick={() =>
                run(`Begin review ${lc.lc_id}`, (hooks) =>
                  chain.write('ISSUING_BANK', {
                    functionName: 'beginReview',
                    args: [lc.lc_id, `Begin examination of submission v${activeVersion}`],
                    ...hooks,
                  }),
                )
              }
            >
              Begin Review
            </Button>
          </div>
        )}

        {/* Issuing Bank: Under Review (Verify -> Approve or Dispute) */}
        {role === 'ISSUING_BANK' && lc.state === 'UNDER_REVIEW' && (
          <div className="space-y-4">
            {!activeVerification ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-700">
                  Run deterministic document verification (PDF/OCR extraction + LC rule checks) and record the hash on-chain as <span className="font-mono text-xs">VERIFIER</span>.
                </p>
                <Button busy={verifying || Boolean(busy)} onClick={runVerification}>
                  <FileCheck2 className="h-4 w-4" /> Run Document Verification
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                  <span>
                    Active Verification v{activeVersion}: <strong>{activeVerification.outcome}</strong> · Claim:{' '}
                    <strong className="tabular-nums">{formatUnits(cappedPayout, lc.currency)}</strong>
                  </span>
                  {activeVerification.outcome !== 'PASS' && (
                    <span className="font-medium text-amber-800">
                      On-chain approval is blocked unless verification outcome is PASS.
                    </span>
                  )}
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <Field label="Bank Decision Rationale" required>
                    <input
                      className={inputClass}
                      placeholder="Enter approval or dispute rationale…"
                      value={rationale}
                      onChange={(e) => setRationale(e.target.value)}
                    />
                  </Field>
                  <Field label="Discrepancy Codes (for dispute, comma separated)">
                    <input
                      className={inputClass}
                      placeholder={(activeVerification.discrepancy_codes || []).join(', ') || 'e.g. AMOUNT_EXCEEDS_TOLERANCE'}
                      value={discrepancyInput}
                      onChange={(e) => setDiscrepancyInput(e.target.value)}
                    />
                  </Field>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="success"
                    busy={Boolean(busy)}
                    disabled={activeVerification.outcome !== 'PASS' || !rationale.trim()}
                    onClick={() =>
                      run(`Approve ${lc.lc_id}`, (hooks) =>
                        chain.write('ISSUING_BANK', {
                          functionName: 'approveLC',
                          args: [lc.lc_id, cappedPayout, rationale.trim()],
                          ...hooks,
                        }),
                      )
                    }
                  >
                    <CheckCircle2 className="h-4 w-4" /> Approve Payout ({formatUnits(cappedPayout, lc.currency)})
                  </Button>
                  <Button
                    variant="danger"
                    busy={Boolean(busy)}
                    onClick={() => {
                      const codesText =
                        discrepancyInput.trim() || (activeVerification.discrepancy_codes || []).join(', ')
                      const codes = codesText
                        .split(',')
                        .map((c) => c.trim())
                        .filter(Boolean)
                      return run(`Dispute ${lc.lc_id}`, (hooks) =>
                        chain.write('ISSUING_BANK', {
                          functionName: 'disputeLC',
                          args: [lc.lc_id, codes, rationale.trim() || 'Discrepant presentation'],
                          ...hooks,
                        }),
                      )
                    }}
                  >
                    <ShieldAlert className="h-4 w-4" /> Record Dispute
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Issuing Bank: Settle Approved LC (Separate Confirmation Modal) */}
        {role === 'ISSUING_BANK' && lc.state === 'APPROVED' && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-slate-700">
              Approved payout{' '}
              <strong className="tabular-nums">{formatUnits(approvedPayout, lc.currency)}</strong> is ready for
              atomic settlement (residual{' '}
              <strong className="tabular-nums">{formatUnits(importerRefund, lc.currency)}</strong> refunds to importer).
            </div>
            <Button variant="success" busy={Boolean(busy)} onClick={() => setSettleOpen(true)}>
              <Landmark className="h-4 w-4" /> Review &amp; Execute Settlement
            </Button>
          </div>
        )}

        {/* Expiry Refund */}
        {canExpire && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
            <p className="flex items-center gap-1.5 text-xs text-rose-800">
              <Clock className="h-4 w-4" /> LC has passed expiry timestamp. Trigger expiry to refund locked escrow to importer.
            </p>
            <Button
              size="sm"
              variant="danger"
              busy={Boolean(busy)}
              onClick={() =>
                run(`Expire ${lc.lc_id}`, (hooks) =>
                  chain.write(role, {
                    functionName: 'expireLC',
                    args: [lc.lc_id, 'LC expired without compliant settlement'],
                    ...hooks,
                  }),
                )
              }
            >
              Expire LC &amp; Refund Escrow
            </Button>
          </div>
        )}
      </Card>

      {/* Settlement Confirmation Modal */}
      <Modal
        open={settleOpen}
        onClose={() => setSettleOpen(false)}
        title="Confirm Atomic Escrow Settlement"
        subtitle="Verify beneficiary and exact token distribution before signing"
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <KeyValue
            rows={[
              ['LC Reference', <span key="id" className="font-mono">{lc.lc_id}</span>],
              ['Exporter (Beneficiary)', <span key="exp" className="font-mono text-xs">{lc.exporter}</span>],
              ['Exporter Payout', <strong key="pay" className="tabular-nums text-emerald-700">{formatUnits(approvedPayout, lc.currency)}</strong>],
              ['Importer Refund (Residual)', <span key="ref" className="tabular-nums">{formatUnits(importerRefund, lc.currency)}</span>],
              ['Currency / Mock Token', `${lc.currency} (${shortAddress(lc.settlement_token)})`],
              ['Total Escrow Distributed', <strong key="tot" className="tabular-nums">{formatUnits(escrowLocked, lc.currency)}</strong>],
            ]}
          />
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            This transaction atomically transfers the approved payout to the exporter, refunds residual tolerance escrow to the importer, and transitions the LC to terminal <strong>SETTLED</strong>.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setSettleOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="success"
              busy={Boolean(busy)}
              onClick={async () => {
                const res = await run(`Settle ${lc.lc_id}`, (hooks) =>
                  chain.write('ISSUING_BANK', {
                    functionName: 'settleLC',
                    args: [lc.lc_id, getAddress(lc.exporter), 'Settlement of complying presentation'],
                    ...hooks,
                  }),
                )
                if (res) setSettleOpen(false)
              }}
            >
              Confirm &amp; Execute Settlement
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
