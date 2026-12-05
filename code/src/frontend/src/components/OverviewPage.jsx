import { useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  FileText,
  Landmark,
  Play,
  Plus,
  ShieldAlert,
  Sparkles,
  Vault,
} from 'lucide-react'
import { useApp } from '../context'
import { DEMO_SCENARIOS, executeLocalDemoScenario } from '../lib/demoScenarios'
import {
  formatDate,
  formatUnits,
  getWorkflowNextStep,
  isActionRequiredForRole,
  isExpiringSoon,
  ROLE_LABELS,
  STATE_LABELS,
} from '../lib/format'
import { Button, Card, Empty, StateBadge } from './ui'

export default function OverviewPage({ lcs, chainTime, onSelectLC, onNavigate, onOpenCreateLC }) {
  const { role, chain, run, busy, log } = useApp()
  const [demoProgress, setDemoProgress] = useState(null)

  const activeLCs = lcs.filter((lc) => !['SETTLED', 'EXPIRED'].includes(lc.state))
  const myActionLCs = lcs.filter((lc) => isActionRequiredForRole(lc, role, chainTime))
  const underReviewLCs = lcs.filter((lc) => ['DOCUMENTS_SUBMITTED', 'UNDER_REVIEW'].includes(lc.state))
  const disputedLCs = lcs.filter((lc) => lc.state === 'DISPUTED')
  const expiringLCs = lcs.filter((lc) => isExpiringSoon(lc, chainTime, 14))

  // Group locked escrow by currency (real indexed sums, never mixing USD/EUR/GBP)
  const escrowByCurrency = {}
  for (const lc of lcs) {
    const locked = BigInt(lc.escrow_units || 0)
    if (locked > 0n) {
      escrowByCurrency[lc.currency] = (escrowByCurrency[lc.currency] || 0n) + locked
    }
  }
  const escrowEntries = Object.entries(escrowByCurrency)

  // Lifecycle distribution counts
  const stateOrder = ['DRAFT', 'ISSUED', 'FUNDED', 'DOCUMENTS_SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'DISPUTED', 'SETTLED', 'EXPIRED']
  const stateCounts = stateOrder.map((s) => ({
    state: s,
    label: STATE_LABELS[s],
    count: lcs.filter((lc) => lc.state === s).length,
  }))
  const totalCount = Math.max(lcs.length, 1)

  const runScenario = async (scenario) => {
    setDemoProgress(`Starting ${scenario.title}…`)
    const createdId = await run(`Demo: ${scenario.title}`, () =>
      executeLocalDemoScenario(scenario.id, {
        chain,
        onProgress: (msg) => setDemoProgress(msg),
      }),
    )
    setDemoProgress(null)
    if (createdId) onSelectLC(createdId)
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Trade Finance Operations Overview
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Active desk: <span className="font-medium text-slate-700">{ROLE_LABELS[role]}</span> · On-chain escrow & indexed compliance status
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => onNavigate('workqueue')}>
            Open Work Queue ({myActionLCs.length})
          </Button>
          {role === 'IMPORTER' && (
            <Button onClick={onOpenCreateLC}>
              <Plus className="h-4 w-4" /> Create Letter of Credit
            </Button>
          )}
        </div>
      </div>

      {/* 6 Meaningful KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          label="Active LCs"
          value={activeLCs.length}
          sub={`${lcs.length} total indexed`}
          icon={FileText}
          tone="navy"
          onClick={() => onNavigate('lcs')}
        />
        <KpiCard
          label="Requires My Action"
          value={myActionLCs.length}
          sub={ROLE_LABELS[role]}
          icon={Landmark}
          tone="blue"
          onClick={() => onNavigate('workqueue')}
        />
        <KpiCard
          label="Under Review"
          value={underReviewLCs.length}
          sub="Docs & rule examination"
          icon={Clock}
          tone="amber"
          onClick={() => onNavigate('workqueue')}
        />
        <KpiCard
          label="Disputed LCs"
          value={disputedLCs.length}
          sub="Discrepancy resolution"
          icon={ShieldAlert}
          tone={disputedLCs.length > 0 ? 'rose' : 'slate'}
          onClick={() => onNavigate('disputes')}
        />
        <KpiCard
          label="Total Escrow Locked"
          value={
            escrowEntries.length === 0
              ? '0.00'
              : escrowEntries.map(([cur, amt]) => formatUnits(amt, cur)).join(' · ')
          }
          sub="Simulated mock tokens"
          icon={Vault}
          tone="emerald"
          smallValue={escrowEntries.length > 1}
        />
        <KpiCard
          label="Upcoming Expiries"
          value={expiringLCs.length}
          sub="Within next 14 days"
          icon={AlertTriangle}
          tone={expiringLCs.length > 0 ? 'amber' : 'slate'}
        />
      </div>

      {/* Main Grid: Actionable Queue + Lifecycle Distribution */}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card
          title="Priority Action Items"
          subtitle={`LCs currently awaiting ${ROLE_LABELS[role]}`}
          className="xl:col-span-2"
          actions={
            <Button size="sm" variant="ghost" onClick={() => onNavigate('workqueue')}>
              View full queue <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          }
          noPadding
        >
          {myActionLCs.length === 0 ? (
            <div className="p-6">
              <Empty
                icon={Landmark}
                title="No pending items for this role"
                action={
                  role === 'IMPORTER' ? (
                    <Button size="sm" onClick={onOpenCreateLC}>
                      <Plus className="h-4 w-4" /> Create New LC
                    </Button>
                  ) : null
                }
              >
                Switch roles in the header or run a Local Demo scenario below to walk through the lifecycle.
              </Empty>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {myActionLCs.slice(0, 6).map((lc) => {
                const next = getWorkflowNextStep(lc, chainTime)
                return (
                  <button
                    key={lc.lc_id}
                    type="button"
                    onClick={() => onSelectLC(lc.lc_id)}
                    className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-sm font-semibold text-slate-900">{lc.lc_id}</span>
                        <StateBadge state={lc.state} />
                      </div>
                      <p className="mt-1 truncate text-xs text-slate-500">
                        {lc.terms?.parties?.applicantName || 'Applicant'} → {lc.terms?.parties?.beneficiaryName || 'Beneficiary'}
                      </p>
                    </div>
                    <div className="flex items-center gap-5">
                      <div className="text-right">
                        <p className="tabular-nums text-sm font-semibold text-slate-900">
                          {formatUnits(lc.amount_units, lc.currency)}
                        </p>
                        <p className="text-[11px] text-blue-700 font-medium">{next.action}</p>
                      </div>
                      <ArrowRight className="h-4 w-4 text-slate-400" />
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </Card>

        <Card title="Lifecycle Distribution" subtitle="Indexed portfolio by on-chain state">
          {lcs.length === 0 ? (
            <Empty icon={FileText}>No Letters of Credit deployed yet.</Empty>
          ) : (
            <div className="space-y-3">
              {stateCounts
                .filter((item) => item.count > 0)
                .map((item) => (
                  <div key={item.state} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">{item.label}</span>
                      <span className="tabular-nums font-semibold text-slate-900">{item.count}</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full ${
                          item.state === 'DISPUTED'
                            ? 'bg-rose-500'
                            : item.state === 'SETTLED' || item.state === 'APPROVED'
                              ? 'bg-emerald-600'
                              : item.state === 'UNDER_REVIEW'
                                ? 'bg-amber-500'
                                : 'bg-blue-600'
                        }`}
                        style={{ width: `${Math.max(6, Math.round((item.count / totalCount) * 100))}%` }}
                      />
                    </div>
                  </div>
                ))}
            </div>
          )}
        </Card>
      </div>

      {/* Upcoming Deadlines & Recent Transactions */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Upcoming Expiry Deadlines" subtitle="Non-terminal LCs sorted by expiry timestamp">
          {activeLCs.length === 0 ? (
            <Empty icon={Clock}>No active LC deadlines.</Empty>
          ) : (
            <div className="divide-y divide-slate-100">
              {[...activeLCs]
                .sort((a, b) => Number(a.expiry_timestamp) - Number(b.expiry_timestamp))
                .slice(0, 5)
                .map((lc) => {
                  const soon = isExpiringSoon(lc, chainTime, 14)
                  return (
                    <button
                      key={lc.lc_id}
                      type="button"
                      onClick={() => onSelectLC(lc.lc_id)}
                      className="flex w-full items-center justify-between py-2.5 text-left hover:bg-slate-50"
                    >
                      <div>
                        <span className="font-mono text-xs font-semibold text-slate-900">{lc.lc_id}</span>
                        <span className="ml-2 text-xs text-slate-500">
                          Ship by {formatDate(lc.terms?.timeline?.latestShipmentDate)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs font-medium ${soon ? 'text-amber-700' : 'text-slate-600'}`}>
                          Exp: {formatDate(lc.expiry_timestamp)}
                        </span>
                        <StateBadge state={lc.state} />
                      </div>
                    </button>
                  )
                })}
            </div>
          )}
        </Card>

        <Card
          title="Recent Client Transactions"
          subtitle="Session submissions & confirmations"
          actions={
            <Button size="sm" variant="ghost" onClick={() => onNavigate('transactions')}>
              All transactions
            </Button>
          }
        >
          {log.length === 0 ? (
            <Empty icon={Sparkles}>No transactions submitted in this browser session yet.</Empty>
          ) : (
            <div className="divide-y divide-slate-100">
              {log.slice(0, 5).map((item, idx) => (
                <div key={`${item.at}-${idx}`} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                  <div>
                    <p className={`font-medium ${item.ok ? 'text-slate-900' : 'text-rose-700'}`}>{item.label}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-500">{item.detail}</p>
                  </div>
                  <span className="shrink-0 text-slate-400">{item.at}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Local Demo Scenarios */}
      <Card
        title="Local Demo Scenarios (Hardhat Chain #31337)"
        subtitle="Execute real end-to-end smart contract flows using synthetic dataset cases and simulated mock tokens"
        actions={
          demoProgress && (
            <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-800">
              {demoProgress}
            </span>
          )
        }
      >
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {DEMO_SCENARIOS.map((sc) => (
            <div
              key={sc.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4"
            >
              <div>
                <span className="inline-block rounded bg-slate-200/80 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  {sc.badge}
                </span>
                <h4 className="mt-2 text-sm font-semibold text-slate-900">{sc.title}</h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">{sc.description}</p>
              </div>
              <div className="mt-4 pt-3 border-t border-slate-200/80">
                <Button
                  size="sm"
                  variant="secondary"
                  busy={Boolean(busy)}
                  onClick={() => runScenario(sc)}
                  className="w-full"
                >
                  <Play className="h-3.5 w-3.5" /> Run Scenario
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}

function KpiCard({ label, value, sub, icon: Icon, tone = 'slate', smallValue = false, onClick }) {
  const tones = {
    navy: 'bg-[#0B1F3A]/10 text-[#0B1F3A]',
    blue: 'bg-blue-50 text-blue-700',
    amber: 'bg-amber-50 text-amber-700',
    rose: 'bg-rose-50 text-rose-700',
    emerald: 'bg-emerald-50 text-emerald-700',
    slate: 'bg-slate-100 text-slate-600',
  }
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left shadow-xs ${
        onClick ? 'transition-colors hover:border-blue-300 hover:bg-slate-50/50' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500">{label}</span>
        <span className={`rounded-lg p-1.5 ${tones[tone]}`}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <div className="mt-3">
        <p className={`tabular-nums font-semibold text-slate-900 ${smallValue ? 'text-sm' : 'text-2xl'}`}>
          {value}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-slate-500">{sub}</p>
      </div>
    </Tag>
  )
}
