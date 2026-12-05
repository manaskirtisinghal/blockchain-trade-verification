import { useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Scale,
  Upload,
} from 'lucide-react'
import { useApp } from '../context'
import { useData } from '../hooks'
import { genai, indexer } from '../lib/api'
import { logger } from '../lib/logger'
import {
  DOC_LABELS,
  DOC_TYPES,
  formatDate,
  formatTime,
  formatUnits,
  getWorkflowNextStep,
  LIFECYCLE_ORDER,
  ROLE_SHORT,
  safeHref,
  shortAddress,
  shortHash,
  STATE_LABELS,
  toDocumentInput,
} from '../lib/format'
import LCActionBar from './LCActionBar'
import { AmendmentActions, DisputeAssistant } from './SharedActions'
import VerificationReport from './VerificationReport'
import {
  Button,
  Card,
  Empty,
  ErrorText,
  Field,
  inputClass,
  KeyValue,
  LoadingSkeleton,
  OutcomeBadge,
  StateBadge,
} from './ui'

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'documents', label: 'Documents & Verification' },
  { id: 'financials', label: 'Financials' },
  { id: 'disputes', label: 'Disputes & Amendments' },
  { id: 'audit', label: 'Audit Trail' },
]

export default function LCDetail({ lcId, chainTime, onBack, initialTab = 'overview' }) {
  const [tab, setTab] = useState(initialTab)
  const { data: lc, error, loading } = useData(() => indexer.lc(lcId), [lcId])
  const { data: historyData } = useData(() => indexer.history(lcId), [lcId])

  if (loading && !lc) return <LoadingSkeleton rows={6} />
  if (error) return <ErrorText>{error}</ErrorText>
  if (!lc) return <Empty>Letter of Credit {lcId} not found.</Empty>

  const next = getWorkflowNextStep(lc, chainTime)
  const history = historyData?.items || []
  const t = lc.terms || {}

  return (
    <div className="space-y-5">
      {/* Top Breadcrumb & Summary Header */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to list
              </button>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-mono text-xl font-bold text-slate-900">{lc.lc_id}</h1>
              <StateBadge state={lc.state} />
              <OutcomeBadge value={lc.current_verification_outcome} />
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {t.parties?.applicantName || 'Applicant'} → {t.parties?.beneficiaryName || 'Beneficiary'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4 text-right sm:flex sm:items-center sm:gap-6">
            <div>
              <span className="block text-[11px] font-medium uppercase text-slate-500">LC Amount</span>
              <span className="tabular-nums text-base font-semibold text-slate-900">
                {formatUnits(lc.amount_units, lc.currency)}
              </span>
            </div>
            <div>
              <span className="block text-[11px] font-medium uppercase text-slate-500">Escrow Locked</span>
              <span className="tabular-nums text-base font-semibold text-emerald-800">
                {formatUnits(lc.escrow_units, lc.currency)}
              </span>
            </div>
            <div>
              <span className="block text-[11px] font-medium uppercase text-slate-500">Expiry</span>
              <span className="text-sm font-medium text-slate-900">{formatDate(lc.expiry_timestamp)}</span>
            </div>
            <div>
              <span className="block text-[11px] font-medium uppercase text-slate-500">Responsible</span>
              <span className="text-sm font-semibold text-blue-800">
                {next.responsibleRole ? ROLE_SHORT[next.responsibleRole] : 'Closed'}
              </span>
            </div>
          </div>
        </div>

        {/* Lifecycle Progress Tracker */}
        <div className="mt-5 border-t border-slate-100 pt-4">
          <LifecycleProgress state={lc.state} />
        </div>
      </div>

      {/* Role-Specific Actions */}
      <LCActionBar lc={lc} chainTime={chainTime} />

      {/* Workspace Tabs */}
      <div className="border-b border-slate-200">
        <nav className="flex flex-wrap gap-1" aria-label="LC detail tabs">
          {TABS.map((tItem) => (
            <button
              key={tItem.id}
              type="button"
              onClick={() => setTab(tItem.id)}
              className={`border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                tab === tItem.id
                  ? 'border-blue-700 text-blue-800'
                  : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
              }`}
            >
              {tItem.label}
            </button>
          ))}
        </nav>
      </div>

      {tab === 'overview' && <OverviewTab lc={lc} history={history} />}
      {tab === 'documents' && <DocumentsVerificationTab lc={lc} />}
      {tab === 'financials' && <FinancialsTab lc={lc} />}
      {tab === 'disputes' && <DisputesAmendmentsTab lc={lc} />}
      {tab === 'audit' && <AuditTrailTab lcId={lc.lc_id} history={history} />}
    </div>
  )
}

function LifecycleProgress({ state }) {
  const activeIdx = LIFECYCLE_ORDER.indexOf(state)
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-7 gap-1.5">
        {LIFECYCLE_ORDER.map((s, idx) => {
          const passed = state === 'SETTLED' ? true : activeIdx >= idx && activeIdx !== -1
          const current = state === s
          return (
            <div key={s} className="space-y-1">
              <div
                className={`h-1.5 rounded-full ${
                  current
                    ? 'bg-blue-700'
                    : passed
                      ? 'bg-emerald-500'
                      : 'bg-slate-200'
                }`}
              />
              <span
                className={`hidden truncate text-[10px] font-medium sm:block ${
                  current ? 'text-blue-800 font-semibold' : passed ? 'text-slate-700' : 'text-slate-400'
                }`}
              >
                {STATE_LABELS[s]}
              </span>
            </div>
          )
        })}
      </div>
      {(state === 'DISPUTED' || state === 'EXPIRED') && (
        <p className="text-xs font-medium text-rose-700">
          Exception state active: <strong>{STATE_LABELS[state]}</strong>
        </p>
      )}
    </div>
  )
}

function OverviewTab({ lc, history }) {
  const t = lc.terms || {}
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <Card title="Commercial & Shipping Terms">
          <KeyValue
            columns={2}
            rows={[
              ['Goods Description', t.goods?.description],
              ['Accepted Aliases', (t.goods?.acceptedAliases || []).join(', ') || '—'],
              ['HS Code', t.goods?.hsCode],
              ['Quantity', `${t.goods?.quantity ?? '—'} ${t.goods?.unit ?? ''}`],
              ['Port of Loading', t.shipment?.portOfLoading],
              ['Port of Discharge', t.shipment?.portOfDischarge],
              ['Incoterm', t.shipment?.incoterm],
              ['Partial Shipments', t.shipment?.partialShipmentsAllowed ? 'Allowed' : 'Not Allowed'],
              ['Latest Shipment Date', formatDate(t.timeline?.latestShipmentDate)],
              ['Presentation Period', `${t.timeline?.presentationDays ?? '—'} days`],
              ['Expiry Timestamp', formatTime(lc.expiry_timestamp)],
              [
                'Required Documents',
                (t.requiredDocuments || [])
                  .map((d) => `${DOC_LABELS[DOC_TYPES[d.docType]]} (×${d.minimumOriginals})`)
                  .join(', '),
              ],
            ]}
          />
          {(t.specialConditions || []).length > 0 && (
            <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
              <strong className="block text-slate-900">Special Conditions</strong>
              <ul className="mt-1 list-disc pl-4">
                {t.specialConditions.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card title="Counterparties & Banks">
          <KeyValue
            columns={2}
            rows={[
              ['Applicant (Importer)', `${t.parties?.applicantName || '—'} (${shortAddress(lc.importer)})`],
              ['Beneficiary (Exporter)', `${t.parties?.beneficiaryName || '—'} (${shortAddress(lc.exporter)})`],
              ['Issuing Bank', `${t.parties?.issuingBankName || '—'} (${shortAddress(lc.issuing_bank)})`],
              ['Advising Bank', `${t.parties?.advisingBankName || '—'} (${shortAddress(lc.advising_bank)})`],
              ['Advised Status', lc.advised ? 'Advised ✓' : 'Not yet advised'],
              ['Active Submission', lc.current_submission_version ? `v${lc.current_submission_version}` : 'None'],
            ]}
          />
        </Card>
      </div>

      <Card title="Chronological Activity Timeline">
        {history.length === 0 ? (
          <Empty>No lifecycle events indexed yet.</Empty>
        ) : (
          <ol className="relative space-y-4 border-l border-slate-200 pl-4">
            {history.map((h) => (
              <li key={`${h.block_number}-${h.log_index}`} className="relative text-xs">
                <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-blue-600" />
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-900">{h.action}</span>
                  <span className="text-[11px] text-slate-400">{formatTime(h.timestamp)}</span>
                </div>
                <p className="mt-0.5 text-slate-700">
                  {h.from_state} → <strong>{h.to_state}</strong> ({ROLE_SHORT[h.actor_role] || h.actor_role})
                </p>
                {h.rationale && <p className="mt-0.5 text-slate-500">{h.rationale}</p>}
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  )
}

function DocumentsVerificationTab({ lc }) {
  const { role, chain, run, busy } = useApp()
  const { data: docsData } = useData(() => indexer.documents(lc.lc_id), [lc.lc_id])
  const { data: verData } = useData(() => indexer.verifications(lc.lc_id), [lc.lc_id])
  const { data: samples } = useData(() => genai.samples(), [], 0)

  const docs = docsData?.items || []
  const verifications = verData?.items || []
  const [selectedVersion, setSelectedVersion] = useState(null)
  const [previewDoc, setPreviewDoc] = useState(null)

  // Exporter upload/sample submission state
  const [uploadMode, setUploadMode] = useState('sample')
  const [caseId, setCaseId] = useState('')
  const [files, setFiles] = useState({})
  const [note, setNote] = useState('')

  const versions = [...new Set(docs.map((d) => d.submission_version))].sort((a, b) => b - a)
  const activeVer = selectedVersion ?? versions[0] ?? lc.current_submission_version
  const visibleDocs = docs.filter((d) => d.submission_version === activeVer)
  const activePreview =
    previewDoc && visibleDocs.some((d) => d.document_id === previewDoc.document_id)
      ? previewDoc
      : visibleDocs[0] || null

  const canExporterSubmit = role === 'EXPORTER' && ['FUNDED', 'DISPUTED'].includes(lc.state)
  const required = (lc.terms?.requiredDocuments || []).map((d) => DOC_TYPES[d.docType])
  const matchingSamples = (samples?.items || []).filter(
    (s) => s.lc_number === lc.lc_id || lc.lc_id.startsWith(s.lc_number),
  )

  const submitDocs = () =>
    run(`Submit documents ${lc.lc_id}`, async (hooks) => {
      let entries
      const isResubmission = lc.state === 'DISPUTED'
      if (uploadMode === 'sample') {
        const id = caseId || matchingSamples[0]?.case_id
        if (!id) throw new Error('Choose a synthetic sample case to pin.')
        logger.info('EXPORTER', `${isResubmission ? 'Resubmitting' : 'Submitting'} synthetic sample documents for ${lc.lc_id}`, {
          sampleCaseId: id,
          isResubmission,
        })
        entries = (await genai.pinSample(id)).documents
      } else {
        const missing = required.filter((t) => !files[t])
        if (missing.length) throw new Error(`Missing required documents: ${missing.map((t) => DOC_LABELS[t]).join(', ')}`)
        logger.info('EXPORTER', `${isResubmission ? 'Resubmitting' : 'Uploading'} ${Object.keys(files).length} trade files to IPFS for ${lc.lc_id}`, {
          isResubmission,
          docTypes: Object.keys(files),
        })
        entries = []
        for (const type of Object.keys(files)) {
          const prefix = {
            commercial_invoice: 'INV',
            packing_list: 'PKL',
            bill_of_lading: 'BOL',
            certificate_of_origin: 'COO',
          }[type]
          entries.push(await genai.upload(files[type], `${lc.lc_id}-${prefix}`, type))
        }
      }
      const tx = await chain.write('EXPORTER', {
        functionName: 'submitDocuments',
        args: [lc.lc_id, entries.map(toDocumentInput), note || (isResubmission ? 'Corrected documents resubmitted' : 'Trade documents presented under LC')],
        ...hooks,
      })
      logger.info('EXPORTER', `Documents registered on-chain for ${lc.lc_id}`, {
        txHash: tx.transactionHash,
        documentCount: entries.length,
        isResubmission,
      })
      return tx
    })

  return (
    <div className="space-y-6">
      {/* Exporter Document Presentation Panel */}
      {canExporterSubmit && (
        <Card
          title={lc.state === 'DISPUTED' ? 'Resubmit Corrected Trade Documents' : 'Present Trade Documents'}
          subtitle="Files are pinned off-chain to IPFS; only CIDs and SHA-256 hashes are registered on-chain"
        >
          <div className="mb-3 flex flex-wrap gap-4 text-xs font-medium">
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={uploadMode === 'sample'} onChange={() => setUploadMode('sample')} />
              Synthetic Sample Set
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={uploadMode === 'upload'} onChange={() => setUploadMode('upload')} />
              Upload PDF / PNG / JPEG Files
            </label>
          </div>

          {uploadMode === 'sample' ? (
            <Field label="Sample Document Bundle">
              <select
                className={inputClass}
                value={caseId}
                onChange={(e) => setCaseId(e.target.value)}
              >
                {matchingSamples.length === 0 && <option value="">Select sample…</option>}
                {(matchingSamples.length > 0 ? matchingSamples : samples?.items || []).map((s) => (
                  <option key={s.case_id} value={s.case_id}>
                    {s.case_id} · {s.lc_number} {s.synthetic_extension ? '(corrected resubmission)' : ''}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {required.map((type) => (
                <Field key={type} label={`${DOC_LABELS[type]} (≤ 10 MB)`}>
                  <input
                    type="file"
                    accept="application/pdf,image/png,image/jpeg"
                    className="text-xs"
                    onChange={(e) => setFiles({ ...files, [type]: e.target.files[0] })}
                  />
                </Field>
              ))}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="flex-1">
              <Field label="Presentation Note">
                <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional presentation note…" />
              </Field>
            </div>
            <Button busy={Boolean(busy)} onClick={submitDocs}>
              <Upload className="h-4 w-4" /> Pin to IPFS &amp; Submit On-Chain
            </Button>
          </div>
        </Card>
      )}

      {/* Version Selector */}
      {versions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-600">Submission Version:</span>
          {versions.map((v) => {
            const ver = verifications.find((item) => item.submission_version === v)
            const isActive = v === lc.current_submission_version
            return (
              <button
                key={v}
                type="button"
                onClick={() => setSelectedVersion(v)}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  activeVer === v
                    ? 'border-blue-700 bg-blue-50 text-blue-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>
                  v{v} {isActive ? '(Active)' : '(Historical)'}
                </span>
                {ver && <OutcomeBadge value={ver.outcome} />}
              </button>
            )
          })}
        </div>
      )}

      {/* Split Layout: Left = Documents & Preview, Right = Verification Findings */}
      <div className="grid gap-6 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-5">
          <Card title={`Presented Documents (v${activeVer || 1})`} noPadding>
            {visibleDocs.length === 0 ? (
              <div className="p-5">
                <Empty icon={FileText}>No documents submitted yet.</Empty>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleDocs.map((d) => {
                  const selected = activePreview?.document_id === d.document_id
                  const docHref = safeHref(genai.documentUrl(d.cid))
                  return (
                    <div
                      key={`${d.submission_version}-${d.document_id}`}
                      onClick={() => setPreviewDoc(d)}
                      className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-xs transition-colors ${
                        selected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">
                          {DOC_LABELS[d.document_type] || d.document_type}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                          {d.document_id} · SHA-256 {shortHash(d.sha256)}
                        </p>
                      </div>
                      <a
                        href={docHref}
                        download={d.document_id}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-slate-50"
                      >
                        <Download className="h-3 w-3" /> Open
                      </a>
                    </div>
                  )
                })}
              </div>
            )}
          </Card>

          {activePreview && (
            <Card
              title={`Preview: ${DOC_LABELS[activePreview.document_type] || activePreview.document_id}`}
              actions={
                <a
                  href={safeHref(genai.documentUrl(activePreview.cid))}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                >
                  Full screen <ExternalLink className="h-3 w-3" />
                </a>
              }
            >
              {String(activePreview.mime_type || '').startsWith('image/') ? (
                <img
                  src={safeHref(genai.documentUrl(activePreview.cid))}
                  alt={activePreview.document_id}
                  className="max-h-96 w-full rounded-lg border border-slate-200 object-contain bg-slate-50"
                />
              ) : (
                <iframe
                  title={activePreview.document_id}
                  src={safeHref(genai.documentUrl(activePreview.cid))}
                  className="h-96 w-full rounded-lg border border-slate-200 bg-slate-50"
                />
              )}
            </Card>
          )}
        </div>

        <div className="xl:col-span-7">
          {verifications.some((v) => v.submission_version === activeVer) ? (
            <VerificationReport lcId={lc.lc_id} version={activeVer} lc={lc} />
          ) : (
            <Card title="Verification Findings">
              <Empty icon={CheckCircle2} title="No verification recorded for this version">
                Once the Issuing Bank opens review and runs verification, deterministic rules, evidence, and advisory AI notes appear here.
              </Empty>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}

function FinancialsTab({ lc }) {
  const c = lc.currency
  const escrow = BigInt(lc.escrow_units || 0)
  const approved = BigInt(lc.approved_payout_units || 0)
  const projectedRefund = escrow > approved && approved > 0n ? escrow - approved : 0n

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Escrow & Tolerance Accounting" subtitle="6-decimal simulated mock stablecoin accounting">
        <KeyValue
          rows={[
            ['Base LC Amount', formatUnits(lc.amount_units, c)],
            ['Amount Tolerance', `${((lc.terms?.financials?.amountToleranceBps ?? 0) / 100).toFixed(2)}%`],
            ['Maximum Claim (Escrow Cap)', formatUnits(lc.maximum_claim_units, c)],
            ['Funded / Deposited', formatUnits(lc.deposited_units, c)],
            ['Currently Locked in Escrow', <strong key="e" className="tabular-nums text-blue-800">{formatUnits(lc.escrow_units, c)}</strong>],
            ['Settlement Token Contract', <span key="t" className="font-mono text-xs">{lc.settlement_token}</span>],
          ]}
        />
      </Card>

      <Card title="Payout & Residual Refund Breakdown" subtitle="Atomic distribution on settlement">
        <KeyValue
          rows={[
            ['Settlement Status', <StateBadge key="s" state={lc.state} />],
            ['Approved Payout', formatUnits(lc.approved_payout_units, c)],
            [
              'Exporter Payout',
              lc.state === 'SETTLED'
                ? formatUnits(lc.exporter_released_units, c)
                : approved > 0n
                  ? `${formatUnits(approved, c)} (pending settlement)`
                  : '—',
            ],
            [
              'Importer Refund',
              lc.state === 'SETTLED' || lc.state === 'EXPIRED'
                ? formatUnits(lc.importer_refunded_units, c)
                : approved > 0n
                  ? `${formatUnits(projectedRefund, c)} (projected residual)`
                  : '—',
            ],
            ['Released to Exporter', formatUnits(lc.exporter_released_units, c)],
            ['Refunded to Importer', formatUnits(lc.importer_refunded_units, c)],
          ]}
        />
      </Card>
    </div>
  )
}

function DisputesAmendmentsTab({ lc }) {
  const { role } = useApp()
  const { data: disputesData } = useData(() => indexer.disputes(lc.lc_id), [lc.lc_id])
  const { data: amendmentsData } = useData(() => indexer.amendments(lc.lc_id), [lc.lc_id])
  const disputes = disputesData?.items || []
  const amendments = amendmentsData?.items || []

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Recorded Disputes" subtitle="On-chain discrepancy rulings">
          {disputes.length === 0 ? (
            <Empty icon={Scale}>No disputes recorded for this LC.</Empty>
          ) : (
            <div className="space-y-3">
              {disputes.map((d) => (
                <div key={d.dispute_index} className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-rose-900">
                      Dispute #{d.dispute_index + 1} · Submission v{d.submission_version}
                    </span>
                    <span className="text-rose-700">{formatTime(d.disputed_at)}</span>
                  </div>
                  <p className="mt-1.5 font-mono font-semibold text-rose-900">
                    {(d.discrepancy_codes || []).join(', ') || 'DISCREPANCY'}
                  </p>
                  <p className="mt-1 text-slate-800">{d.rationale}</p>
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Recorded by {shortAddress(d.disputed_by)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Amendment History & Proposals" subtitle="Requires both Importer & Exporter consent before Issuing Bank execution">
          {amendments.length === 0 ? (
            <Empty icon={FileText}>No amendments proposed.</Empty>
          ) : (
            <div className="space-y-3">
              {amendments.map((a) => (
                <div key={a.amendment_id} className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">Amendment #{a.amendment_id}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        a.executed ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {a.executed ? `Executed ${formatTime(a.executed_at)}` : 'Pending Execution'}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-700">{a.rationale}</p>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-slate-600">
                    <span>Importer Consent: {a.importer_consented ? 'Consented ✓' : 'Pending'}</span>
                    <span>Exporter Consent: {a.exporter_consented ? 'Consented ✓' : 'Pending'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <AmendmentActions lc={lc} role={role} />
        <DisputeAssistant lc={lc} />
      </div>
    </div>
  )
}

function AuditTrailTab({ lcId, history }) {
  const { data: auditData } = useData(() => indexer.audit(lcId), [lcId])
  const [filterText, setFilterText] = useState('')
  const events = (auditData?.items || []).filter((e) => {
    if (!filterText.trim()) return true
    const q = filterText.toLowerCase()
    return (
      String(e.event_name).toLowerCase().includes(q) ||
      String(e.transaction_hash).toLowerCase().includes(q)
    )
  })

  return (
    <div className="space-y-6">
      <Card title="Indexed Lifecycle Transitions" noPadding>
        {history.length === 0 ? (
          <div className="p-5">
            <Empty>No lifecycle transitions indexed yet.</Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Transition</th>
                  <th className="px-4 py-2.5">Actor / Role</th>
                  <th className="px-4 py-2.5">Tx Hash</th>
                  <th className="px-4 py-2.5">Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((h) => (
                  <tr key={`${h.block_number}-${h.log_index}`}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{formatTime(h.timestamp)}</td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{h.action}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      {h.from_state} → <strong>{h.to_state}</strong>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-medium text-slate-800">{ROLE_SHORT[h.actor_role] || h.actor_role}</span>
                      <span className="ml-1 font-mono text-[11px] text-slate-400">{shortAddress(h.actor)}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{shortHash(h.transaction_hash)}</td>
                    <td className="max-w-xs break-words px-4 py-2.5 text-slate-600">{h.rationale || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="Raw Deduplicated Blockchain Events"
        subtitle="Deduplicated by (chain_id, contract_address, transaction_hash, log_index)"
        actions={
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter event or tx hash…"
            className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
          />
        }
      >
        <div className="max-h-96 space-y-1.5 overflow-auto">
          {events.map((e) => (
            <details
              key={`${e.transaction_hash}-${e.log_index}`}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
            >
              <summary className="cursor-pointer font-medium text-slate-800">
                <span className="font-mono font-semibold">{e.event_name}</span> · block #{e.block_number} · log {e.log_index} ·{' '}
                {shortHash(e.transaction_hash)} {e.removed && <strong className="text-rose-700">REMOVED (reorg)</strong>}
              </summary>
              <pre className="mt-2 overflow-auto rounded bg-white p-2 text-[11px] text-slate-700">
                {JSON.stringify(e.payload, null, 2)}
              </pre>
            </details>
          ))}
        </div>
      </Card>
    </div>
  )
}
