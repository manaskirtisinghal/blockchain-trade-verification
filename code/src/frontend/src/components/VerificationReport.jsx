import { CheckCircle2, Cpu, Landmark, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useData } from '../hooks'
import { indexer } from '../lib/api'
import { formatUnits, STATE_LABELS } from '../lib/format'
import { Card, Empty, ErrorText, KeyValue, LoadingSkeleton, OutcomeBadge } from './ui'

const fmt = (v) => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v))

/**
 * Displays verification findings with strict separation between:
 *   1. Rules Result — deterministic compliance validation
 *   2. AI Assessment — advisory extraction/narrative (never approves payment)
 *   3. Bank Decision — human Issuing Bank on-chain decision
 */
export default function VerificationReport({ lcId, version, lc }) {
  const { data, error, loading } = useData(() => indexer.report(lcId, version), [lcId, version], 0)
  if (loading) return <LoadingSkeleton rows={5} />
  if (error) return <ErrorText>Report unavailable: {error}</ErrorText>

  const r = data.report || {}
  const ai = r.ai_assessment_detail || r.ai_assessment || {}
  const inn = r.innovation || {}
  const risk = inn.risk || {}
  const dup = inn.duplicate_invoice || {}

  const allChecks = r.deterministic_checks || []
  const failedChecks = allChecks.filter((c) => c.outcome === 'FAIL')
  const warningChecks = allChecks.filter((c) => c.outcome !== 'PASS' && c.outcome !== 'FAIL')
  const passedChecks = allChecks.filter((c) => c.outcome === 'PASS')
  const orderedChecks = [...failedChecks, ...warningChecks, ...passedChecks]

  const bankDecisionLabel =
    lc?.state === 'APPROVED' || lc?.state === 'SETTLED'
      ? `Approved (${formatUnits(lc.approved_payout_units, lc.currency)})`
      : lc?.state === 'DISPUTED'
        ? 'Disputed by Issuing Bank'
        : `Pending Bank Decision (${STATE_LABELS[lc?.state] || lc?.state || 'UNDER_REVIEW'})`

  return (
    <div className="space-y-4">
      {/* Three Separated Assessments Summary */}
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <ShieldCheck className="h-4 w-4 text-blue-700" /> 1. Rules Result
            </span>
            <OutcomeBadge value={r.overall_status} />
          </div>
          <p className="mt-2 text-xs text-slate-600">
            Deterministic compliance checks ({failedChecks.length} failed, {warningChecks.length} warnings, {passedChecks.length} passed).
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            Integrity: {data.integrity === 'VERIFIED' ? 'SHA-256 verified' : data.integrity}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <Cpu className="h-4 w-4 text-indigo-700" /> 2. AI Assessment
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
              Advisory Only
            </span>
          </div>
          <p className="mt-2 line-clamp-2 text-xs text-slate-700">
            {ai.summary || 'Deterministic OCR & rule extraction completed (LLM disabled).'}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Cannot approve or release funds.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <Landmark className="h-4 w-4 text-emerald-700" /> 3. Bank Decision
            </span>
            {lc?.state === 'APPROVED' || lc?.state === 'SETTLED' ? (
              <OutcomeBadge value="PASS" />
            ) : lc?.state === 'DISPUTED' ? (
              <OutcomeBadge value="FAIL" />
            ) : (
              <OutcomeBadge value="NONE" />
            )}
          </div>
          <p className="mt-2 text-xs font-semibold text-slate-900">{bankDecisionLabel}</p>
          <p className="mt-1 text-[11px] text-slate-500">Human Issuing Bank authorization required on-chain.</p>
        </div>
      </div>

      {/* Section 1: Deterministic Rules Table (Failed -> Warnings -> Passed) */}
      <Card
        title={`Deterministic Compliance Rules (Submission v${version})`}
        subtitle="Failed checks appear first, followed by warnings and passed rules"
        actions={<OutcomeBadge value={r.overall_status} />}
        noPadding
      >
        <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-2.5 text-xs text-slate-600">
          Discrepancy codes:{' '}
          <span className="font-mono font-semibold text-slate-900">
            {(r.discrepancy_codes || []).join(', ') || 'none'}
          </span>{' '}
          · Presentation date: <span className="font-medium">{r.presentation_date || '—'}</span>
        </div>
        {orderedChecks.length === 0 ? (
          <div className="p-5">
            <Empty icon={CheckCircle2}>No rule checks recorded in this report.</Empty>
          </div>
        ) : (
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Rule</th>
                  <th className="px-4 py-2.5">Field</th>
                  <th className="px-4 py-2.5">Outcome</th>
                  <th className="px-4 py-2.5">Expected</th>
                  <th className="px-4 py-2.5">Found</th>
                  <th className="px-4 py-2.5">Evidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orderedChecks.map((c, i) => (
                  <tr
                    key={`${c.rule_id}-${i}`}
                    className={
                      c.outcome === 'FAIL'
                        ? 'bg-rose-50/50 align-top'
                        : c.outcome !== 'PASS'
                          ? 'bg-amber-50/50 align-top'
                          : 'align-top'
                    }
                  >
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">{c.rule_id}</td>
                    <td className="px-4 py-2.5 text-slate-700">{c.field}</td>
                    <td className="px-4 py-2.5">
                      <OutcomeBadge value={c.outcome} />
                      {c.discrepancy_code && (
                        <span className="mt-1 block font-mono text-[11px] text-rose-800">{c.discrepancy_code}</span>
                      )}
                    </td>
                    <td className="max-w-44 break-words px-4 py-2.5 text-slate-700">{fmt(c.expected)}</td>
                    <td className="max-w-44 break-words px-4 py-2.5 font-medium text-slate-900">{fmt(c.actual)}</td>
                    <td className="max-w-52 break-words px-4 py-2.5 text-slate-600">
                      {(c.evidence || []).join(' | ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Section 2: AI & Extraction Assessment */}
      <Card
        title="AI & Extraction Assessment (Advisory Only)"
        subtitle="Cannot override deterministic rules or trigger bank approval"
      >
        <p className="text-sm text-slate-800">{ai.summary || 'Deterministic extraction & rule summary.'}</p>
        <p className="mt-1.5 text-xs text-slate-500">
          Engine: <strong>{ai.generated_by || 'deterministic'}</strong>
          {ai.model ? ` (${ai.model})` : ''} · Confidence: {ai.confidence ?? '—'}
          {ai.fallback_reason ? ` · ${ai.fallback_reason}` : ''}
        </p>
        {(ai.explanations || []).length > 0 && (
          <ul className="mt-3 space-y-2">
            {ai.explanations.map((e) => (
              <li key={e.key} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <span className="font-mono font-semibold text-slate-900">{e.key}</span>
                <p className="mt-1 text-slate-700">{e.explanation}</p>
                {e.next_step && <p className="mt-1 text-blue-800">Suggested next step: {e.next_step}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Advisory Risk & Duplicate Invoice Checks */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Explainable Risk Score (Advisory)" actions={<OutcomeBadge value={risk.band} />}>
          <p className="mb-2 tabular-nums text-2xl font-semibold text-slate-900">
            {risk.score ?? '—'} <span className="text-sm font-normal text-slate-500">/ 100</span>
          </p>
          {(risk.factors || []).length === 0 ? (
            <p className="text-xs text-slate-500">No elevated risk factors detected.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-700">
              {risk.factors.map((f) => (
                <li key={f.factor} className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>
                    <strong className="font-mono">+{f.points} {f.factor}</strong> — {f.explanation}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Duplicate Invoice Check" actions={<OutcomeBadge value={dup.status} />}>
          <p className="text-xs text-slate-700">{dup.explanation || 'No duplicate invoice hashes found.'}</p>
          {(dup.matches || []).length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-rose-800">
              {dup.matches.map((m, i) => (
                <li key={i}>
                  {m.match}: LC <strong>{m.other_lc_id}</strong> v{m.other_submission_version} ({m.other_document_id})
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Report Metadata */}
      <Card title="Verification Report Metadata">
        <KeyValue
          columns={2}
          rows={[
            ['Rule Version', r.rule_version],
            ['Report URI', data.verification?.report_uri],
            ['Report SHA-256', data.verification?.report_hash],
            ['Verified Claim', formatUnits(data.verification?.invoice_claim_units, lc?.currency)],
          ]}
        />
      </Card>
    </div>
  )
}
