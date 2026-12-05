import { useEffect, useMemo, useState } from 'react'
import { ActivityLog, StatusBar } from './components/StatusBar'
import { AppProvider } from './context'
import AdvisingBankDashboard from './dashboards/AdvisingBankDashboard'
import ExporterDashboard from './dashboards/ExporterDashboard'
import ImporterDashboard from './dashboards/ImporterDashboard'
import IssuingBankDashboard from './dashboards/IssuingBankDashboard'
import { indexer } from './lib/api'
import { createChain } from './lib/chain'
import { ROLE_LABELS } from './lib/format'

const DASHBOARDS = {
  IMPORTER: ImporterDashboard,
  EXPORTER: ExporterDashboard,
  ISSUING_BANK: IssuingBankDashboard,
  ADVISING_BANK: AdvisingBankDashboard,
}

export default function App() {
  const [config, setConfig] = useState(null)
  const [error, setError] = useState(null)
  const [role, setRole] = useState(() => localStorage.getItem('tradechain.role') || 'IMPORTER')

  useEffect(() => {
    // The deployment manifest (addresses, chain id, actors) comes from the indexer,
    // so a redeploy needs no frontend rebuild.
    let cancelled = false
    const load = () =>
      indexer
        .config()
        .then((c) => !cancelled && setConfig(c))
        .catch((e) => {
          if (cancelled) return
          setError(e.message)
          setTimeout(load, 3000)
        })
    load()
    return () => {
      cancelled = true
    }
  }, [])

  const chain = useMemo(() => (config ? createChain(config) : null), [config])
  const selectRole = (r) => {
    setRole(r)
    localStorage.setItem('tradechain.role', r)
  }

  if (!config) {
    return (
      <div className="p-8 text-sm text-slate-600">
        Connecting to the TradeChain indexer… {error && <span className="text-rose-700">({error}; retrying)</span>}
      </div>
    )
  }
  const Dashboard = DASHBOARDS[role]
  return (
    <AppProvider config={config} chain={chain}>
      <div className="min-h-screen bg-slate-50 text-slate-900">
        <header className="bg-slate-900 px-4 py-3 text-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-lg font-semibold">TradeChain</h1>
              <p className="text-xs text-slate-300">Letter-of-credit escrow with GenAI document verification · synthetic data only</p>
            </div>
            <nav className="flex flex-wrap gap-1" aria-label="Role">
              {Object.keys(DASHBOARDS).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => selectRole(r)}
                  className={`rounded px-3 py-1.5 text-sm ${role === r ? 'bg-white font-semibold text-slate-900' : 'text-slate-200 hover:bg-slate-700'}`}
                >
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </nav>
          </div>
          <div className="mt-2">
            <StatusBar />
          </div>
        </header>
        <div className="space-y-4 p-4">
          <ActivityLog />
          <Dashboard key={role} />
        </div>
      </div>
    </AppProvider>
  )
}
