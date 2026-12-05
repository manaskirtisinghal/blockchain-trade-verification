import { useState } from 'react'
import { getAddress } from 'viem'
import { Button, Card, Empty, ErrorText, Field, KeyValue, Outcome, inputClass } from '../components/ui'
import { AmendmentActions, DisputeAssistant, ExpireAction } from '../components/SharedActions'
import { useApp } from '../context'
import { useData } from '../hooks'
import { genai, indexer } from '../lib/api'
import { formatUnits } from '../lib/format'
import RoleLayout from './RoleLayout'

export default function IssuingBankDashboard() {
  return (
    <RoleLayout role="ISSUING_BANK">
      {(lc, chainTime) => (
        <>
          <IssueAndReview lc={lc} />
          <Examination lc={lc} />
          <DisputeAssistant lc={lc} />
          <Settlement lc={lc} />
          <AmendmentActions lc={lc} role="ISSUING_BANK" />
          <ExpireAction lc={lc} role="ISSUING_BANK" chainTime={chainTime} />
        </>
      )}
    </RoleLayout>
  )
}

function IssueAndReview({ lc }) {
  const { chain, run, busy } = useApp()
  if (lc.state === 'DRAFT') {
    return (
      <Card title="Credit decision">
        <p className="mb-2 text-sm">Review the applicant's request and issue the LC.</p>
        <Button
          busy={busy}
          onClick={() =>
            run(`issue ${lc.lc_id}`, () =>
              chain.write('ISSUING_BANK', { functionName: 'issueLC', args: [lc.lc_id, 'Credit approved and issued'] }),
            )
          }
        >
          Issue LC
        </Button>
      </Card>
    )
  }
  if (lc.state === 'DOCUMENTS_SUBMITTED') {
    return (
      <Card title="Presentation received">
        <p className="mb-2 text-sm">
          Submission v{lc.current_submission_version} is registered on-chain. Begin examination once the advising bank has
          attested the presentation.
        </p>
        <Button
          busy={busy}
          onClick={() =>
            run(`begin review ${lc.lc_id}`, () =>
              chain.write('ISSUING_BANK', {
                functionName: 'beginReview',
                args: [lc.lc_id, `Begin examination of submission v${lc.current_submission_version}`],
              }),
            )
          }
        >
          Begin review
        </Button>
      </Card>
    )
  }
  return null
}

/** Run GenAI verification, then approve (payout ≤ verified claim) or dispute. */
function Examination({ lc }) {
  const { chain, run, busy } = useApp()
  const { data } = useData(() => indexer.verifications(lc.lc_id), [lc.lc_id])
  const [verifying, setVerifying] = useState(false)
  const [lastRun, setLastRun] = useState(null)
  const [error, setError] = useState(null)
  const [rationale, setRationale] = useState('')
  const [codes, setCodes] = useState(null)
  if (lc.state !== 'UNDER_REVIEW') return null
  const version = lc.current_submission_version
  const current = (data?.items || []).find((v) => v.submission_version === version)
  const payout = current ? BigInt(current.invoice_claim_units) : 0n
  const capped = payout > BigInt(lc.escrow_units) ? BigInt(lc.escrow_units) : payout

  const verify = async () => {
    setVerifying(true)
    setError(null)
    try {
      setLastRun(await run(`verify ${lc.lc_id} v${version}`, () => genai.verify(lc.lc_id, true)))
    } catch (e) {
      setError(e.message)
    } finally {
      setVerifying(false)
    }
  }
  const disputeCodes = codes ?? (current?.discrepancy_codes || []).join(', ')
  return (
    <Card title={`Examination of submission v${version}`}>
      <ErrorText>{error}</ErrorText>
      {!current && (
        <div className="space-y-2 text-sm">
          <p>
            No verification recorded for v{version}. The GenAI service reads the documents from IPFS, extracts fields
            (PDF text / OCR), runs the deterministic LC rules, adds the AI narrative, pins the report to IPFS and records
            its hash on-chain as the VERIFIER.
          </p>
          <Button busy={verifying || busy} onClick={verify}>
            Run document verification
          </Button>
          {verifying && <Empty>Verification running — OCR and the local model can take one to two minutes…</Empty>}
        </div>
      )}
      {current && (
        <div className="space-y-3 text-sm">
          <KeyValue
            rows={[
              ['On-chain outcome', <Outcome key="o" value={current.outcome} />],
              ['Discrepancy codes', current.discrepancy_codes.join(', ') || 'none'],
              ['Verified invoice claim', formatUnits(current.invoice_claim_units, lc.currency)],
              ['Report hash', current.report_hash],
              ['AI confidence', `${(current.ai_confidence_bps / 100).toFixed(2)}%`],
              ...(lastRun?.report?.innovation?.risk
                ? [['Risk (advisory)', `${lastRun.report.innovation.risk.band} ${lastRun.report.innovation.risk.score}`]]
                : []),
            ]}
          />
          <p className="text-xs text-slate-500">Full report: Verification tab (hash-checked against the chain).</p>
          <Field label="Rationale for the decision">
            <input className={inputClass} value={rationale} onChange={(e) => setRationale(e.target.value)} />
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <Button
              variant="success"
              busy={busy}
              disabled={current.outcome !== 'PASS'}
              onClick={() =>
                run(`approve ${lc.lc_id}`, () =>
                  chain.write('ISSUING_BANK', {
                    functionName: 'approveLC',
                    args: [lc.lc_id, capped, rationale || 'Complying presentation; approve payout of the verified claim'],
                  }),
                )
              }
            >
              Approve payout {formatUnits(capped, lc.currency)}
            </Button>
            <Field label="Discrepancy codes (comma separated)">
              <input className={inputClass} value={disputeCodes} onChange={(e) => setCodes(e.target.value)} />
            </Field>
            <Button
              variant="danger"
              busy={busy}
              onClick={() =>
                run(`dispute ${lc.lc_id}`, () =>
                  chain.write('ISSUING_BANK', {
                    functionName: 'disputeLC',
                    args: [
                      lc.lc_id,
                      disputeCodes.split(',').map((c) => c.trim()).filter(Boolean),
                      rationale || 'Discrepant presentation',
                    ],
                  }),
                )
              }
            >
              Dispute
            </Button>
          </div>
          {current.outcome !== 'PASS' && (
            <p className="text-xs text-amber-800">Approval is blocked on-chain unless the recorded verification is PASS.</p>
          )}
        </div>
      )}
    </Card>
  )
}

function Settlement({ lc }) {
  const { chain, run, busy } = useApp()
  if (lc.state !== 'APPROVED') return null
  return (
    <Card title="Settlement">
      <p className="mb-2 text-sm">
        Release {formatUnits(lc.approved_payout_units, lc.currency)} to the exporter; any remaining escrow is refunded to
        the importer in the same transaction.
      </p>
      <Button
        variant="success"
        busy={busy}
        onClick={() =>
          run(`settle ${lc.lc_id}`, () =>
            chain.write('ISSUING_BANK', {
              functionName: 'settleLC',
              args: [lc.lc_id, getAddress(lc.exporter), 'Settlement of complying presentation'],
            }),
          )
        }
      >
        Settle
      </Button>
    </Card>
  )
}
