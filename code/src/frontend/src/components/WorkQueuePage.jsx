import { useMemo, useState } from 'react'
import { ArrowDownUp, ChevronLeft, ChevronRight, FileText, Plus, Search } from 'lucide-react'
import { useApp } from '../context'
import {
  formatDate,
  formatTime,
  formatUnits,
  getWorkflowNextStep,
  isActionRequiredForRole,
  isExpiringSoon,
  ROLE_LABELS,
  ROLE_SHORT,
  STATE_LABELS,
} from '../lib/format'
import { Button, Card, Empty, selectClass, StateBadge } from './ui'

const WORK_FILTERS = [
  { id: 'needs_action', label: 'Needs My Action' },
  { id: 'all_assigned', label: 'All Assigned' },
  { id: 'waiting', label: 'Waiting for Others' },
  { id: 'expiring', label: 'Expiring Soon' },
  { id: 'under_review', label: 'Under Review' },
  { id: 'disputed', label: 'Disputed' },
  { id: 'completed', label: 'Completed' },
]

export default function WorkQueuePage({
  mode = 'workqueue', // 'workqueue' | 'all'
  lcs = [],
  chainTime,
  searchQuery = '',
  onSearchChange,
  onSelectLC,
  onOpenCreateLC,
}) {
  const { config, role } = useApp()
  const activeAddress = (config?.actors?.[role] || '').toLowerCase()

  const [filter, setFilter] = useState(mode === 'workqueue' ? 'needs_action' : 'all')
  const [stateFilter, setStateFilter] = useState('')
  const [currencyFilter, setCurrencyFilter] = useState('')
  const [sortBy, setSortBy] = useState('updated_desc')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = lcs.filter((lc) => {
      if (mode === 'workqueue') {
        const assigned = [lc.importer, lc.exporter, lc.issuing_bank, lc.advising_bank]
          .filter(Boolean)
          .map((a) => a.toLowerCase())
          .includes(activeAddress)
        const needsMine = isActionRequiredForRole(lc, role, chainTime)
        if (filter === 'needs_action' && (!assigned || !needsMine)) return false
        if (filter === 'all_assigned' && !assigned) return false
        if (filter === 'waiting' && (!assigned || needsMine || ['SETTLED', 'EXPIRED'].includes(lc.state))) return false
        if (filter === 'expiring' && !isExpiringSoon(lc, chainTime, 14)) return false
        if (filter === 'under_review' && !['DOCUMENTS_SUBMITTED', 'UNDER_REVIEW'].includes(lc.state)) return false
        if (filter === 'disputed' && lc.state !== 'DISPUTED') return false
        if (filter === 'completed' && !['SETTLED', 'EXPIRED'].includes(lc.state)) return false
      }

      if (stateFilter && lc.state !== stateFilter) return false
      if (currencyFilter && lc.currency !== currencyFilter) return false

      if (q) {
        const hay = [
          lc.lc_id,
          lc.state,
          lc.currency,
          lc.terms?.parties?.applicantName,
          lc.terms?.parties?.beneficiaryName,
          lc.terms?.goods?.description,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    list.sort((a, b) => {
      if (sortBy === 'updated_desc') return Number(b.updated_at || 0) - Number(a.updated_at || 0)
      if (sortBy === 'expiry_asc') return Number(a.expiry_timestamp || 0) - Number(b.expiry_timestamp || 0)
      if (sortBy === 'amount_desc') return Number(BigInt(b.amount_units || 0) - BigInt(a.amount_units || 0))
      return String(a.lc_id).localeCompare(String(b.lc_id))
    })

    return list
  }, [lcs, mode, filter, activeAddress, role, chainTime, stateFilter, currencyFilter, searchQuery, sortBy])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const paginated = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  const counterpartyLabel = (lc) => {
    const app = lc.terms?.parties?.applicantName || 'Applicant'
    const ben = lc.terms?.parties?.beneficiaryName || 'Beneficiary'
    if (role === 'IMPORTER') return ben
    if (role === 'EXPORTER') return app
    return `${app} → ${ben}`
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            {mode === 'workqueue' ? 'Work Queue' : 'All Letters of Credit'}
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {mode === 'workqueue'
              ? `Role-focused operational queue for ${ROLE_LABELS[role]}`
              : 'Complete registry of on-chain and indexed Letters of Credit'}
          </p>
        </div>
        {role === 'IMPORTER' && (
          <Button onClick={onOpenCreateLC}>
            <Plus className="h-4 w-4" /> Create Letter of Credit
          </Button>
        )}
      </div>

      {mode === 'workqueue' && (
        <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3" role="tablist" aria-label="Work queue filters">
          {WORK_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => {
                setFilter(f.id)
                setPage(1)
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                filter === f.id
                  ? 'bg-[#0B1F3A] text-white shadow-2xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {/* Search, Filter & Sort Toolbar */}
      <Card noPadding>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                onSearchChange(e.target.value)
                setPage(1)
              }}
              placeholder="Filter by LC ID, party, goods…"
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by LC status"
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value)
                setPage(1)
              }}
              className={`${selectClass} py-1.5 text-xs`}
            >
              <option value="">All Statuses</option>
              {Object.entries(STATE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by currency"
              value={currencyFilter}
              onChange={(e) => {
                setCurrencyFilter(e.target.value)
                setPage(1)
              }}
              className={`${selectClass} py-1.5 text-xs`}
            >
              <option value="">All Currencies</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
              <option value="GBP">GBP</option>
            </select>

            <div className="inline-flex items-center gap-1.5">
              <ArrowDownUp className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <select
                aria-label="Sort LCs"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className={`${selectClass} py-1.5 text-xs`}
              >
                <option value="updated_desc">Last Updated</option>
                <option value="expiry_asc">Expiry (Soonest)</option>
                <option value="amount_desc">Amount (Highest)</option>
                <option value="id_asc">Reference (A–Z)</option>
              </select>
            </div>
          </div>
        </div>

        {paginated.length === 0 ? (
          <div className="p-8">
            <Empty icon={FileText} title="No matching Letters of Credit">
              Adjust your filters or create a new Letter of Credit.
            </Empty>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">LC Reference</th>
                    <th className="px-4 py-3">Counterparty</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Expiry</th>
                    <th className="px-4 py-3">Last Update</th>
                    <th className="px-4 py-3">Next Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginated.map((lc) => {
                    const next = getWorkflowNextStep(lc, chainTime)
                    const soon = isExpiringSoon(lc, chainTime, 14)
                    return (
                      <tr
                        key={lc.lc_id}
                        onClick={() => onSelectLC(lc.lc_id)}
                        className="cursor-pointer transition-colors hover:bg-blue-50/40"
                      >
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-blue-800">
                          {lc.lc_id}
                        </td>
                        <td className="max-w-[220px] truncate px-4 py-3 text-xs font-medium text-slate-800">
                          {counterpartyLabel(lc)}
                        </td>
                        <td className="px-4 py-3">
                          <StateBadge state={lc.state} />
                        </td>
                        <td className="tabular-nums px-4 py-3 text-right font-medium text-slate-900">
                          {formatUnits(lc.amount_units, lc.currency)}
                        </td>
                        <td className={`px-4 py-3 text-xs ${soon ? 'font-semibold text-amber-700' : 'text-slate-600'}`}>
                          {formatDate(lc.expiry_timestamp)}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500">
                          {formatTime(lc.updated_at)}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className={next.urgent ? 'font-semibold text-blue-800' : 'text-slate-700'}>
                            {next.action}
                          </span>
                          {next.responsibleRole && (
                            <span className="ml-1.5 text-[11px] text-slate-400">
                              ({ROLE_SHORT[next.responsibleRole]})
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="divide-y divide-slate-200 md:hidden">
              {paginated.map((lc) => {
                const next = getWorkflowNextStep(lc, chainTime)
                return (
                  <button
                    key={lc.lc_id}
                    type="button"
                    onClick={() => onSelectLC(lc.lc_id)}
                    className="flex w-full flex-col gap-2 p-4 text-left hover:bg-slate-50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-blue-800">{lc.lc_id}</span>
                      <StateBadge state={lc.state} />
                    </div>
                    <p className="text-xs font-medium text-slate-800">{counterpartyLabel(lc)}</p>
                    <div className="flex items-center justify-between text-xs">
                      <span className="tabular-nums font-semibold text-slate-900">
                        {formatUnits(lc.amount_units, lc.currency)}
                      </span>
                      <span className="text-slate-500">Exp: {formatDate(lc.expiry_timestamp)}</span>
                    </div>
                    <p className="text-xs font-medium text-blue-700">{next.action}</p>
                  </button>
                )
              })}
            </div>
          </>
        )}

        {/* Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
          <span>
            Showing {filtered.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}–
            {Math.min(currentPage * pageSize, filtered.length)} of {filtered.length} LCs
          </span>
          <div className="flex items-center gap-2">
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value))
                setPage(1)
              }}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value={10}>10 / page</option>
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
            </select>
            <Button
              size="sm"
              variant="secondary"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="tabular-nums font-medium">
              {currentPage} / {totalPages}
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>
    </div>
  )
}
