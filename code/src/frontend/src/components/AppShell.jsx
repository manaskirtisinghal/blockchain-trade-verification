import { useMemo, useState } from 'react'
import {
  Activity,
  ArrowLeftRight,
  Bell,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  FileCheck2,
  FileText,
  History,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Scale,
  Search,
  Settings,
  UserCircle2,
  Wallet,
  X,
} from 'lucide-react'
import { useApp } from '../context'
import { getWorkflowNextStep, isActionRequiredForRole, isExpiringSoon, ROLE_LABELS, shortAddress } from '../lib/format'
import { TransactionBanner } from './StatusBar'
import { Button, StateBadge } from './ui'

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'workqueue', label: 'Work Queue', icon: Briefcase },
  { id: 'lcs', label: 'All Letters of Credit', icon: FileText },
  { id: 'documents', label: 'Documents & Verification', icon: FileCheck2 },
  { id: 'disputes', label: 'Disputes & Amendments', icon: Scale },
  { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
  { id: 'audit', label: 'Audit Trail', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
]

export default function AppShell({
  activeNav,
  onNavigate,
  searchQuery,
  onSearchChange,
  lcs = [],
  chainTime,
  deps,
  indexerStatus,
  session,
  onSignOut,
  onSelectLC,
  onOpenCreateLC,
  children,
}) {
  const { config, role, setRole } = useApp()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [dismissedIds, setDismissedIds] = useState(() => new Set())

  const activeAddress = config?.actors?.[role] || ''

  const notifications = useMemo(() => {
    const items = []
    for (const lc of lcs) {
      if (lc.state === 'DISPUTED') {
        items.push({
          id: `disp-${lc.lc_id}-${lc.dispute_count}`,
          lcId: lc.lc_id,
          severity: 'danger',
          title: `${lc.lc_id} disputed`,
          detail: 'Requires exporter resubmission or consented amendment.',
          state: lc.state,
        })
      } else if (lc.state === 'APPROVED') {
        items.push({
          id: `app-${lc.lc_id}`,
          lcId: lc.lc_id,
          severity: 'success',
          title: `${lc.lc_id} ready for settlement`,
          detail: 'Issuing Bank can execute atomic escrow release.',
          state: lc.state,
        })
      } else if (isExpiringSoon(lc, chainTime, 14)) {
        items.push({
          id: `exp-${lc.lc_id}`,
          lcId: lc.lc_id,
          severity: 'warn',
          title: `${lc.lc_id} expiring soon`,
          detail: 'Complete presentation and approval before expiry.',
          state: lc.state,
        })
      } else if (isActionRequiredForRole(lc, role, chainTime)) {
        const step = getWorkflowNextStep(lc, chainTime)
        items.push({
          id: `act-${lc.lc_id}-${lc.state}`,
          lcId: lc.lc_id,
          severity: 'info',
          title: `${lc.lc_id}: ${step.action}`,
          detail: `Assigned to your active role (${ROLE_LABELS[role]}).`,
          state: lc.state,
        })
      }
    }
    return items.filter((n) => !dismissedIds.has(n.id))
  }, [lcs, chainTime, role, dismissedIds])

  const actionCount = useMemo(
    () => lcs.filter((lc) => isActionRequiredForRole(lc, role, chainTime)).length,
    [lcs, role, chainTime],
  )

  const handleNavClick = (id) => {
    onNavigate(id)
    setMobileOpen(false)
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0B1F3A] text-slate-200">
      <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm">
            <Landmark className="h-5 w-5" aria-hidden="true" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <span className="block truncate text-sm font-semibold tracking-tight text-white">TradeChain</span>
              <span className="block truncate text-[11px] text-slate-400">Documentary Credits</span>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white lg:inline-flex"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 py-4" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const active = activeNav === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              title={collapsed ? item.label : undefined}
              className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                active
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="flex min-w-0 items-center gap-3">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </span>
              {!collapsed && item.id === 'workqueue' && actionCount > 0 && (
                <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                  {actionCount}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {!collapsed && (
        <div className="border-t border-white/10 p-3.5 text-xs">
          <div className="rounded-lg bg-white/5 p-3">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-300">Network</span>
              <span className="inline-flex items-center gap-1.5 text-emerald-300">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                Local #{config?.chainId || 31337}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              Simulated mock tokens only (6 decimals). Contract: {shortAddress(config?.contracts?.TradeChainLC)}
            </p>
          </div>
        </div>
      )}
    </div>
  )

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 transition-all duration-200 lg:block ${
          collapsed ? 'w-[4.5rem]' : 'w-64'
        }`}
      >
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 w-64 max-w-[80vw]">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-4 rounded-lg p-1 text-slate-300 hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
          <div className="flex h-16 items-center justify-between gap-3 px-4 lg:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="relative w-full max-w-md">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && activeNav !== 'workqueue' && activeNav !== 'lcs') {
                      onNavigate('lcs')
                    }
                  }}
                  placeholder="Search LC reference, applicant, beneficiary…"
                  aria-label="Global LC and counterparty search"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3">
              {role === 'IMPORTER' && (
                <Button size="sm" onClick={onOpenCreateLC} className="hidden sm:inline-flex">
                  <Plus className="h-4 w-4" /> New LC
                </Button>
              )}

              {/* Network Badge */}
              <div
                className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 md:inline-flex"
                title={`Chain ID ${config?.chainId || 31337} · Indexer block #${indexerStatus?.last_block ?? '—'}`}
              >
                <Activity className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>Local Demo · #{config?.chainId || 31337}</span>
              </div>

              {/* Demo Role Selector */}
              <div className="flex items-center gap-1.5">
                <label htmlFor="demo-role-select" className="sr-only">
                  Active Demo Role
                </label>
                <select
                  id="demo-role-select"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 shadow-2xs focus:border-blue-600 focus:outline-none"
                >
                  {Object.entries(ROLE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Connected Wallet Pill */}
              <div
                className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-700 xl:inline-flex"
                title={activeAddress}
              >
                <Wallet className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
                <span>{shortAddress(activeAddress)}</span>
              </div>

              {/* Notifications Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((o) => !o)
                    setProfileOpen(false)
                  }}
                  aria-label="Notifications"
                  className="relative rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  <Bell className="h-4 w-4" />
                  {notifications.length > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                      {notifications.length > 9 ? '9+' : notifications.length}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white shadow-lg">
                    <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                      <span className="text-xs font-semibold text-slate-900">
                        Notifications ({notifications.length})
                      </span>
                      {notifications.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setDismissedIds(new Set(notifications.map((n) => n.id)))}
                          className="text-[11px] font-medium text-blue-700 hover:underline"
                        >
                          Clear all
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
                      {notifications.length === 0 ? (
                        <p className="p-4 text-center text-xs text-slate-500">No active alerts.</p>
                      ) : (
                        notifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              setNotifOpen(false)
                              onSelectLC(n.lcId)
                            }}
                            className="flex w-full flex-col items-start gap-1 px-4 py-2.5 text-left hover:bg-slate-50"
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900">{n.title}</span>
                              <StateBadge state={n.state} />
                            </div>
                            <span className="text-[11px] text-slate-500">{n.detail}</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Profile & System Health Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen((o) => !o)
                    setNotifOpen(false)
                  }}
                  aria-label="Profile and system status"
                  className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  <UserCircle2 className="h-4 w-4" />
                </button>
                {profileOpen && (
                  <div className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-lg">
                    <p className="font-semibold text-slate-900">{ROLE_LABELS[role]}</p>
                    {session && (
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        {session.institution} · <span className="font-mono">{session.operatorId}</span>
                      </p>
                    )}
                    <p className="mt-1 break-all font-mono text-[11px] text-slate-500">{activeAddress}</p>
                    <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3 text-slate-600">
                      <div className="flex justify-between">
                        <span>Chain (Hardhat)</span>
                        <span className="font-medium text-emerald-700">Connected (#{config?.chainId})</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Go Indexer</span>
                        <span className="font-medium text-emerald-700">
                          Block #{indexerStatus?.last_block ?? '—'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>IPFS Storage</span>
                        <span className={`font-medium ${deps?.ipfs ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {deps?.ipfs ? 'Online' : 'Offline'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Verification Engine</span>
                        <span className="font-medium text-emerald-700">
                          {deps?.llm?.available ? `OpenAI (${deps.llm.model})` : 'Deterministic OCR & Rules'}
                        </span>
                      </div>
                    </div>
                    <p className="mt-3 rounded bg-slate-50 p-2 text-[11px] text-slate-500">
                      Smart contract RBAC enforces all permissions on-chain.
                    </p>
                    {onSignOut && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setProfileOpen(false)
                          onSignOut()
                        }}
                        className="mt-3 w-full"
                      >
                        <LogOut className="h-3.5 w-3.5" /> Sign Out / Switch Actor
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 lg:p-6">
          <TransactionBanner />
          {children}
        </main>
      </div>
    </div>
  )
}
