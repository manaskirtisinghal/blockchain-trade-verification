import { useEffect, useState } from 'react'
import { ArrowRight, Clock, FileCheck2, History, Scale, Settings, Terminal } from 'lucide-react'
import { useApp } from '../context'
import { indexer } from '../lib/api'
import { formatTime, formatUnits, ROLE_LABELS, ROLE_SHORT, shortAddress, shortHash } from '../lib/format'
import { logger } from '../lib/logger'
import { Button, Card, Empty, Field, inputClass, KeyValue, OutcomeBadge, StateBadge } from './ui'

export function DocumentsHubPage({ lcs, onOpenLC }) {
  const withDocs = lcs.filter((lc) => lc.current_submission_version > 0 || ['FUNDED', 'DOCUMENTS_SUBMITTED', 'UNDER_REVIEW', 'DISPUTED', 'APPROVED', 'SETTLED'].includes(lc.state))
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Documents &amp; Verification</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Review presented trade document bundles, IPFS hashes, deterministic compliance rules, and bank decisions.
        </p>
      </div>
      <Card noPadding>
        {withDocs.length === 0 ? (
          <div className="p-8">
            <Empty icon={FileCheck2} title="No document presentations yet">
              Fund an LC and submit documents as Exporter to inspect verification results here.
            </Empty>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {withDocs.map((lc) => (
              <button
                key={lc.lc_id}
                type="button"
                onClick={() => onOpenLC(lc.lc_id, 'documents')}
                className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-4 text-left hover:bg-slate-50"
              >
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-sm font-semibold text-blue-800">{lc.lc_id}</span>
                    <StateBadge state={lc.state} />
                    <OutcomeBadge value={lc.current_verification_outcome} />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Active Submission: {lc.current_submission_version ? `v${lc.current_submission_version}` : 'Awaiting presentation'} ·{' '}
                    {lc.terms?.parties?.beneficiaryName || 'Exporter'}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700">
                  Open Review Workspace <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </button>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

export function DisputesHubPage({ lcs, onOpenLC }) {
  const flagged = lcs.filter((lc) => lc.state === 'DISPUTED' || lc.dispute_count > 0 || lc.amendment_count > 0)
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Disputes &amp; Amendments</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Track discrepant presentations, Issuing Bank rulings, and dual-consented LC amendments.
        </p>
      </div>
      <Card noPadding>
        {flagged.length === 0 ? (
          <div className="p-8">
            <Empty icon={Scale} title="No disputes or amendments recorded">
              Disputed presentations and consented amendments will appear here.
            </Empty>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {flagged.map((lc) => (
              <button
                key={lc.lc_id}
                type="button"
                onClick={() => onOpenLC(lc.lc_id, 'disputes')}
                className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-4 text-left hover:bg-slate-50"
              >
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-sm font-semibold text-blue-800">{lc.lc_id}</span>
                    <StateBadge state={lc.state} />
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Disputes: <strong>{lc.dispute_count}</strong> · Executed Amendments: <strong>{lc.amendment_count}</strong> ·{' '}
                    Amount: <span className="tabular-nums">{formatUnits(lc.amount_units, lc.currency)}</span>
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700">
                  Resolve / Amend <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </button>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

export function TransactionsPage() {
  const { log } = useApp()
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Session Transactions</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Real-time log of signed transactions submitted from this browser and their confirmation status.
        </p>
      </div>
      <Card noPadding>
        {log.length === 0 ? (
          <div className="p-8">
            <Empty icon={History} title="No transactions in this session yet">
              Perform an LC action or run a Local Demo scenario to observe submitted and confirmed transactions.
            </Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Detail / Tx Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {log.map((item, idx) => (
                  <tr key={`${item.at}-${idx}`}>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500">{item.at}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{item.label}</td>
                    <td className="px-4 py-3 text-slate-600">{ROLE_SHORT[item.role] || item.role || '—'}</td>
                    <td className="px-4 py-3">
                      <OutcomeBadge value={item.ok ? 'PASS' : 'FAIL'} />
                    </td>
                    <td className="max-w-md break-all font-mono text-[11px] text-slate-600">{item.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

export function GlobalAuditPage({ lcs, onOpenLC }) {
  const [rows, setRows] = useState([])
  const [search, setSearch] = useState('')
  const [logs, setLogs] = useState(() => logger.getEntries())

  useEffect(() => logger.subscribe(setLogs), [])

  useEffect(() => {
    let cancelled = false
    Promise.all(
      lcs.slice(0, 30).map((lc) =>
        indexer
          .history(lc.lc_id)
          .then((res) => (res?.items || []).map((item) => ({ ...item, lc_id: lc.lc_id })))
          .catch(() => []),
      ),
    ).then((nested) => {
      if (cancelled) return
      const flat = nested.flat().sort((a, b) => Number(b.timestamp) - Number(a.timestamp))
      setRows(flat)
    })
    return () => {
      cancelled = true
    }
  }, [lcs])

  const filtered = rows.filter((r) => {
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      String(r.lc_id).toLowerCase().includes(q) ||
      String(r.action).toLowerCase().includes(q) ||
      String(r.actor_role).toLowerCase().includes(q) ||
      String(r.transaction_hash).toLowerCase().includes(q)
    )
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Global Audit Trail</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Indexed on-chain lifecycle transitions across all Letters of Credit
          </p>
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by LC, action, role, tx hash…"
          className="w-64 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
        />
      </div>

      <Card noPadding>
        {filtered.length === 0 ? (
          <div className="p-8">
            <Empty icon={History}>No audit events indexed yet.</Empty>
          </div>
        ) : (
          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">LC Ref</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Transition</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Tx Hash</th>
                  <th className="px-4 py-2.5">Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => (
                  <tr
                    key={`${r.lc_id}-${r.block_number}-${r.log_index}`}
                    onClick={() => onOpenLC(r.lc_id, 'audit')}
                    className="cursor-pointer hover:bg-slate-50"
                  >
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{formatTime(r.timestamp)}</td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-blue-800">{r.lc_id}</td>
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-900">{r.action}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      {r.from_state} → <strong>{r.to_state}</strong>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{ROLE_SHORT[r.actor_role] || r.actor_role}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{shortHash(r.transaction_hash)}</td>
                    <td className="max-w-xs truncate px-4 py-2.5 text-slate-600">{r.rationale || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="Client Diagnostic Logs"
        subtitle="Structured operational logs (credentials and private keys automatically redacted)"
        actions={
          <Button size="sm" variant="secondary" onClick={() => logger.clear()}>
            Clear Logs
          </Button>
        }
      >
        <div className="max-h-60 space-y-1 overflow-auto font-mono text-[11px]">
          {logs.length === 0 ? (
            <p className="text-slate-400">No diagnostic log entries.</p>
          ) : (
            logs.slice(0, 40).map((entry) => (
              <div key={entry.id} className="flex items-start gap-2 border-b border-slate-100 py-1">
                <Terminal className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                <span className="text-slate-400">{entry.timestamp.slice(11, 19)}</span>
                <span
                  className={`font-semibold ${
                    entry.level === 'error'
                      ? 'text-rose-700'
                      : entry.level === 'warn'
                        ? 'text-amber-700'
                        : 'text-blue-700'
                  }`}
                >
                  [{entry.scope}]
                </span>
                <span className="text-slate-800">{entry.message}</span>
                {entry.meta && <span className="truncate text-slate-500">{JSON.stringify(entry.meta)}</span>}
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  )
}

export function SettingsPage({ chainTime, deps, indexerStatus }) {
  const { config, chain, run, busy } = useApp()
  const [targetDate, setTargetDate] = useState(() =>
    new Date(((chainTime || Math.floor(Date.now() / 1000)) + 86400 * 60) * 1000).toISOString().slice(0, 10),
  )

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Platform Settings &amp; Diagnostics</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Deployed contract addresses, role accounts, service health, and local demo clock controls.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Smart Contract Deployment" subtitle={`Network: ${config?.network} (Chain ID ${config?.chainId})`}>
          <KeyValue
            rows={[
              ['TradeChainLC', <span key="lc" className="font-mono text-xs">{config?.contracts?.TradeChainLC}</span>],
              ['TradeChainDocumentVault', <span key="v" className="font-mono text-xs">{config?.contracts?.TradeChainDocumentVault || '—'}</span>],
              ['TradeChainRegistry', <span key="r" className="font-mono text-xs">{config?.contracts?.TradeChainRegistry || '—'}</span>],
              ['mUSD (6 dec)', <span key="u" className="font-mono text-xs">{config?.contracts?.tokens?.USD}</span>],
              ['mEUR (6 dec)', <span key="e" className="font-mono text-xs">{config?.contracts?.tokens?.EUR}</span>],
              ['mGBP (6 dec)', <span key="g" className="font-mono text-xs">{config?.contracts?.tokens?.GBP}</span>],
            ]}
          />
        </Card>

        <Card title="Demo Role Wallets (Hardhat #31337)" subtitle="Contract RBAC enforces all role permissions on-chain">
          <KeyValue
            rows={Object.entries(config?.actors || {}).map(([r, addr]) => [
              ROLE_LABELS[r] || r,
              <span key={r} className="font-mono text-xs">{shortAddress(addr)} ({addr})</span>,
            ])}
          />
        </Card>

        <Card title="Service Health">
          <KeyValue
            rows={[
              ['Go Indexer Last Block', `#${indexerStatus?.last_block ?? '—'}`],
              ['IPFS Node', deps?.ipfs ? 'Online' : 'Offline'],
              ['Deterministic Rules & OCR', 'Active'],
              ['LLM Narrative', deps?.llm?.enabled ? `Enabled (${deps.llm.model})` : 'Disabled (Deterministic Only)'],
            ]}
          />
        </Card>

        <Card title="Local Demo Chain Clock" subtitle="Advance Hardhat EVM block.timestamp to test strict expiry & escrow refund">
          <div className="space-y-3 text-xs">
            <p className="flex items-center gap-1.5 text-slate-700">
              <Clock className="h-4 w-4 text-blue-700" />
              Current chain time: <strong>{formatTime(chainTime)}</strong>
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Advance chain time to (UTC date)">
                <input
                  type="date"
                  className={inputClass}
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                />
              </Field>
              <Button
                variant="secondary"
                busy={Boolean(busy)}
                onClick={() =>
                  run(`Advance chain clock to ${targetDate}`, () =>
                    chain.advanceTo(Math.floor(Date.parse(`${targetDate}T00:00:05Z`) / 1000)),
                  )
                }
              >
                <Settings className="h-3.5 w-3.5" /> Advance Clock
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}
