import { useState } from 'react'
import { genai, indexer } from '../lib/api'
import { DOC_LABELS, DOC_TYPES, formatDate, formatTime, formatUnits, shortAddress, shortHash } from '../lib/format'
import { useData } from '../hooks'
import VerificationReport from './VerificationReport'
import { Card, Empty, ErrorText, KeyValue, Outcome, StateBadge } from './ui'

const TABS = ['Overview', 'Documents', 'Verification', 'Disputes & amendments', 'History', 'Audit events']

export default function LCDetail({ lcId }) {
  const [tab, setTab] = useState('Overview')
  const { data: lc, error } = useData(() => indexer.lc(lcId), [lcId])
  if (error) return <ErrorText>{error}</ErrorText>
  if (!lc) return <Empty>Loading {lcId}…</Empty>
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-mono text-xl font-semibold">{lc.lc_id}</h2>
        <StateBadge state={lc.state} />
        <span className="text-sm text-slate-600">
          {lc.terms?.parties?.applicantName} → {lc.terms?.parties?.beneficiaryName}
        </span>
      </div>
      <nav className="flex flex-wrap gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`px-3 py-1.5 text-sm ${tab === t ? 'border-b-2 border-slate-900 font-semibold' : 'text-slate-500'}`}
          >
            {t}
          </button>
        ))}
      </nav>
      {tab === 'Overview' && <Overview lc={lc} />}
      {tab === 'Documents' && <Documents lcId={lcId} />}
      {tab === 'Verification' && <Verifications lcId={lcId} />}
      {tab === 'Disputes & amendments' && <DisputesAmendments lcId={lcId} />}
      {tab === 'History' && <History lcId={lcId} />}
      {tab === 'Audit events' && <Audit lcId={lcId} />}
    </div>
  )
}

function Overview({ lc }) {
  const t = lc.terms || {}
  const c = lc.currency
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Escrow (on-chain token units)">
        <KeyValue
          rows={[
            ['LC amount', formatUnits(lc.amount_units, c)],
            ['Maximum claim (with tolerance)', formatUnits(lc.maximum_claim_units, c)],
            ['Deposited', formatUnits(lc.deposited_units, c)],
            ['Held in escrow', formatUnits(lc.escrow_units, c)],
            ['Approved payout', formatUnits(lc.approved_payout_units, c)],
            ['Released to exporter', formatUnits(lc.exporter_released_units, c)],
            ['Refunded to importer', formatUnits(lc.importer_refunded_units, c)],
            ['Settlement token', shortAddress(lc.settlement_token)],
          ]}
        />
      </Card>
      <Card title="Terms">
        <KeyValue
          rows={[
            ['Goods', t.goods?.description],
            ['Accepted aliases', (t.goods?.acceptedAliases || []).join('; ') || '—'],
            ['Quantity', `${t.goods?.quantity ?? '—'} ${t.goods?.unit ?? ''}`],
            ['Ports', `${t.shipment?.portOfLoading} → ${t.shipment?.portOfDischarge}`],
            ['Incoterm', t.shipment?.incoterm],
            ['Partial shipments', t.shipment?.partialShipmentsAllowed ? 'allowed' : 'not allowed'],
            ['Latest shipment', formatDate(t.timeline?.latestShipmentDate)],
            ['Presentation period', `${t.timeline?.presentationDays ?? '—'} days`],
            ['Expiry', formatTime(lc.expiry_timestamp)],
            ['Issuing / advising bank', `${t.parties?.issuingBankName} / ${t.parties?.advisingBankName}`],
            ['Required documents', (t.requiredDocuments || []).map((d) => `${DOC_LABELS[DOC_TYPES[d.docType]]} ×${d.minimumOriginals}`).join(', ')],
            ['Special conditions', (t.specialConditions || []).join(' ')],
          ]}
        />
      </Card>
      <Card title="Parties">
        <KeyValue
          rows={[
            ['Importer', lc.importer],
            ['Exporter', lc.exporter],
            ['Issuing bank', lc.issuing_bank],
            ['Advising bank', lc.advising_bank],
            ['Advised', lc.advised ? 'yes' : 'no'],
          ]}
        />
      </Card>
      <Card title="Status">
        <KeyValue
          rows={[
            ['Submission version', lc.current_submission_version],
            ['Verification outcome', <Outcome key="o" value={lc.current_verification_outcome} />],
            ['Disputes', lc.dispute_count],
            ['Amendments', lc.amendment_count],
            ['Last update', formatTime(lc.updated_at)],
          ]}
        />
      </Card>
    </div>
  )
}

function Documents({ lcId }) {
  const { data, error } = useData(() => indexer.documents(lcId), [lcId])
  const items = data?.items || []
  return (
    <Card title="Presented documents (stored on IPFS, registered on-chain)">
      <ErrorText>{error}</ErrorText>
      {items.length === 0 && <Empty>No documents submitted yet.</Empty>}
      <table className="w-full text-left text-xs">
        <thead className="text-slate-500">
          <tr>
            <th>v</th>
            <th>Document</th>
            <th>Type</th>
            <th>CID</th>
            <th>SHA-256</th>
            <th>Submitted</th>
          </tr>
        </thead>
        <tbody>
          {items.map((d) => (
            <tr key={`${d.submission_version}-${d.document_id}`} className="border-t border-slate-100">
              <td>{d.submission_version}</td>
              <td className="font-mono">{d.document_id}</td>
              <td>{DOC_LABELS[d.document_type] || d.document_type}</td>
              <td>
                <a className="font-mono text-sky-700 underline" href={genai.documentUrl(d.cid)} target="_blank" rel="noreferrer">
                  {shortHash(d.cid)}
                </a>
              </td>
              <td className="font-mono" title={d.sha256}>{shortHash(d.sha256)}</td>
              <td>{formatTime(d.submitted_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

function Verifications({ lcId }) {
  const { data, error } = useData(() => indexer.verifications(lcId), [lcId])
  const items = data?.items || []
  const [version, setVersion] = useState(null)
  const shown = version ?? items.at(-1)?.submission_version
  return (
    <div className="space-y-3">
      <ErrorText>{error}</ErrorText>
      {items.length === 0 && <Empty>No verification recorded on-chain yet.</Empty>}
      <div className="flex flex-wrap gap-2">
        {items.map((v) => (
          <button
            key={v.submission_version}
            type="button"
            onClick={() => setVersion(v.submission_version)}
            className={`rounded border px-2 py-1 text-xs ${shown === v.submission_version ? 'border-slate-900' : 'border-slate-200'}`}
          >
            v{v.submission_version} <Outcome value={v.outcome} /> {v.discrepancy_codes.join(', ')}
          </button>
        ))}
      </div>
      {shown && <VerificationReport lcId={lcId} version={shown} />}
    </div>
  )
}

function DisputesAmendments({ lcId }) {
  const disputes = useData(() => indexer.disputes(lcId), [lcId])
  const amendments = useData(() => indexer.amendments(lcId), [lcId])
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Disputes">
        {(disputes.data?.items || []).length === 0 && <Empty>No disputes.</Empty>}
        <ul className="space-y-2 text-sm">
          {(disputes.data?.items || []).map((d) => (
            <li key={d.dispute_index} className="rounded bg-rose-50 p-2">
              <b>v{d.submission_version}</b> {d.discrepancy_codes.join(', ')}
              <p className="text-xs text-slate-700">{d.rationale}</p>
              <p className="text-xs text-slate-500">{formatTime(d.disputed_at)} by {shortAddress(d.disputed_by)}</p>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Amendments">
        {(amendments.data?.items || []).length === 0 && <Empty>No amendments.</Empty>}
        <ul className="space-y-2 text-sm">
          {(amendments.data?.items || []).map((a) => (
            <li key={a.amendment_id} className="rounded bg-slate-50 p-2">
              <b>#{a.amendment_id}</b> {a.rationale}
              <p className="text-xs">
                importer {a.importer_consented ? '✓' : '…'} · exporter {a.exporter_consented ? '✓' : '…'} ·{' '}
                {a.executed ? `executed ${formatTime(a.executed_at)}` : 'pending execution'}
              </p>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}

function History({ lcId }) {
  const { data } = useData(() => indexer.history(lcId), [lcId])
  return (
    <Card title="Lifecycle transitions">
      <ol className="space-y-1 text-sm">
        {(data?.items || []).map((h) => (
          <li key={`${h.block_number}-${h.log_index}`} className="grid grid-cols-[10rem_9rem_1fr] gap-2 border-b border-slate-100 py-1">
            <span className="text-xs text-slate-500">{formatTime(h.timestamp)}</span>
            <span className="font-mono text-xs">{h.action}</span>
            <span>
              {h.from_state} → <b>{h.to_state}</b> by {h.actor_role}
              <span className="block text-xs text-slate-600">{h.rationale}</span>
            </span>
          </li>
        ))}
      </ol>
    </Card>
  )
}

function Audit({ lcId }) {
  const { data } = useData(() => indexer.audit(lcId), [lcId])
  return (
    <Card title="Raw indexed events (deduplicated by tx hash + log index)">
      <div className="max-h-[32rem] overflow-auto">
        {(data?.items || []).map((e) => (
          <details key={`${e.transaction_hash}-${e.log_index}`} className="border-b border-slate-100 py-1 text-xs">
            <summary className="cursor-pointer">
              <span className="font-mono font-semibold">{e.event_name}</span> · block {e.block_number} · log {e.log_index} ·{' '}
              {shortHash(e.transaction_hash)} {e.removed && <b className="text-rose-700">REMOVED (reorg)</b>}
            </summary>
            <pre className="overflow-auto bg-slate-50 p-2">{JSON.stringify(e.payload, null, 2)}</pre>
          </details>
        ))}
      </div>
    </Card>
  )
}
