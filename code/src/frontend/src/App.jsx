import { useEffect, useMemo, useState } from 'react'
import AppShell from './components/AppShell'
import AuthGate from './components/AuthGate'
import CreateLCModal from './components/CreateLCModal'
import LCDetail from './components/LCDetail'
import OverviewPage from './components/OverviewPage'
import {
  DisputesHubPage,
  DocumentsHubPage,
  GlobalAuditPage,
  SettingsPage,
  TransactionsPage,
} from './components/SecondaryPages'
import { LoadingSkeleton } from './components/ui'
import WorkQueuePage from './components/WorkQueuePage'
import { AppProvider } from './context'
import { genai, indexer } from './lib/api'
import { authenticateActor, clearAuthSession, loadAuthSession } from './lib/auth'
import { createChain } from './lib/chain'
import { logger } from './lib/logger'

export default function App() {
  const [config, setConfig] = useState(null)
  const [configError, setConfigError] = useState(null)
  const [session, setSession] = useState(() => loadAuthSession())
  const [role, setRole] = useState(() => loadAuthSession()?.role || localStorage.getItem('tradechain.role') || 'IMPORTER')
  const [activeNav, setActiveNav] = useState('overview')
  const [selectedLC, setSelectedLC] = useState(null)
  const [selectedInitialTab, setSelectedInitialTab] = useState('overview')
  const [searchQuery, setSearchQuery] = useState('')
  const [createModalOpen, setCreateModalOpen] = useState(false)

  const [lcs, setLcs] = useState([])
  const [chainTime, setChainTime] = useState(null)
  const [deps, setDeps] = useState(null)
  const [indexerStatus, setIndexerStatus] = useState(null)

  useEffect(() => {
    let cancelled = false
    const loadConfig = () =>
      indexer
        .config()
        .then((c) => {
          if (!cancelled) {
            logger.info('BOOT', 'Loaded deployment config from indexer', { chainId: c.chainId })
            setConfig(c)
            setConfigError(null)
          }
        })
        .catch((e) => {
          if (cancelled) return
          setConfigError(e.message)
          setTimeout(loadConfig, 2500)
        })
    loadConfig()
    return () => {
      cancelled = true
    }
  }, [])

  const chain = useMemo(() => (config ? createChain(config) : null), [config])

  // Poll indexed LCs, indexer status, chain clock, and GenAI dependencies
  useEffect(() => {
    if (!config || !chain) return
    let cancelled = false
    const sync = async () => {
      try {
        const [lcRes, statusRes, depRes, nowTs] = await Promise.all([
          indexer.lcs({ limit: 200 }),
          indexer.status().catch(() => null),
          genai.dependencies().catch(() => null),
          chain.chainTime().catch(() => null),
        ])
        if (cancelled) return
        setLcs(lcRes?.items || [])
        if (statusRes) setIndexerStatus(statusRes)
        if (depRes) setDeps(depRes)
        if (nowTs) setChainTime(nowTs)
      } catch (e) {
        logger.warn('SYNC', 'Polling refresh failed', { error: e.message })
      }
    }
    sync()
    const id = setInterval(sync, 3500)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [config, chain])

  const handleSelectRole = (nextRole) => {
    setRole(nextRole)
    localStorage.setItem('tradechain.role', nextRole)
    try {
      const updated = authenticateActor(
        nextRole,
        nextRole === 'IMPORTER'
          ? 'imp-atlas-01'
          : nextRole === 'EXPORTER'
            ? 'exp-sakura-01'
            : nextRole === 'ISSUING_BANK'
              ? 'bank-meridian-01'
              : 'adv-continental-01',
        nextRole === 'IMPORTER'
          ? 'atlas2026'
          : nextRole === 'EXPORTER'
            ? 'sakura2026'
            : nextRole === 'ISSUING_BANK'
              ? 'meridian2026'
              : 'continental2026',
      )
      setSession(updated)
    } catch {
      // Fallback handled by AuthGate
    }
    logger.info('ROLE', `Switched active actor session to ${nextRole}`)
  }

  const handleSignOut = () => {
    clearAuthSession()
    setSession(null)
    setSelectedLC(null)
  }

  const openLC = (lcId, initialTab = 'overview') => {
    setSelectedInitialTab(initialTab)
    setSelectedLC(lcId)
  }

  const navigate = (navId) => {
    setSelectedLC(null)
    setActiveNav(navId)
  }

  if (!config) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h1 className="text-base font-semibold text-slate-900">Connecting to TradeChain…</h1>
          <p className="mt-1 text-xs text-slate-500">
            Loading contract addresses and deployment manifest from the Go indexer.
          </p>
          <div className="mt-4">
            <LoadingSkeleton rows={3} />
          </div>
          {configError && (
            <p className="mt-3 text-xs text-rose-700">Indexer unavailable ({configError}); retrying…</p>
          )}
        </div>
      </div>
    )
  }

  if (!session) {
    return (
      <AuthGate
        config={config}
        onAuthenticated={(newSession) => {
          setSession(newSession)
          setRole(newSession.role)
        }}
      />
    )
  }

  return (
    <AppProvider config={config} chain={chain} role={role} setRole={handleSelectRole}>
      <AppShell
        activeNav={activeNav}
        onNavigate={navigate}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        lcs={lcs}
        chainTime={chainTime}
        deps={deps}
        indexerStatus={indexerStatus}
        session={session}
        onSignOut={handleSignOut}
        onSelectLC={(id) => openLC(id, 'overview')}
        onOpenCreateLC={() => setCreateModalOpen(true)}
      >
        {selectedLC ? (
          <LCDetail
            key={`${selectedLC}-${selectedInitialTab}`}
            lcId={selectedLC}
            chainTime={chainTime}
            initialTab={selectedInitialTab}
            onBack={() => setSelectedLC(null)}
          />
        ) : activeNav === 'overview' ? (
          <OverviewPage
            lcs={lcs}
            chainTime={chainTime}
            onSelectLC={(id) => openLC(id, 'overview')}
            onNavigate={navigate}
            onOpenCreateLC={() => setCreateModalOpen(true)}
          />
        ) : activeNav === 'workqueue' ? (
          <WorkQueuePage
            mode="workqueue"
            lcs={lcs}
            chainTime={chainTime}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onSelectLC={(id) => openLC(id, 'overview')}
            onOpenCreateLC={() => setCreateModalOpen(true)}
          />
        ) : activeNav === 'lcs' ? (
          <WorkQueuePage
            mode="all"
            lcs={lcs}
            chainTime={chainTime}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onSelectLC={(id) => openLC(id, 'overview')}
            onOpenCreateLC={() => setCreateModalOpen(true)}
          />
        ) : activeNav === 'documents' ? (
          <DocumentsHubPage lcs={lcs} onOpenLC={openLC} />
        ) : activeNav === 'disputes' ? (
          <DisputesHubPage lcs={lcs} onOpenLC={openLC} />
        ) : activeNav === 'transactions' ? (
          <TransactionsPage />
        ) : activeNav === 'audit' ? (
          <GlobalAuditPage lcs={lcs} onOpenLC={openLC} />
        ) : (
          <SettingsPage chainTime={chainTime} deps={deps} indexerStatus={indexerStatus} />
        )}
      </AppShell>

      <CreateLCModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreated={(lcId) => openLC(lcId, 'overview')}
      />
    </AppProvider>
  )
}
