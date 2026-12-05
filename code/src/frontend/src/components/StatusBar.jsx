import { CheckCircle2, Clock, ExternalLink, Loader2, ShieldAlert, X } from 'lucide-react'
import { useApp } from '../context'
import { shortHash } from '../lib/format'

/**
 * Displays live 3-stage transaction confirmation status:
 *   1. Transaction submitted
 *   2. Confirmed on chain
 *   3. Indexed in TradeChain
 */
export function TransactionBanner() {
  const { txTracker, clearTxTracker } = useApp()
  if (!txTracker) return null

  const { label, stage, hash, blockNumber, error } = txTracker
  const isError = stage === 'error'
  const stages = [
    { key: 'submitted', title: '1. Submitted' },
    { key: 'confirmed', title: '2. Confirmed on-chain' },
    { key: 'indexed', title: '3. Indexed in TradeChain' },
  ]
  const activeIdx =
    stage === 'submitting' ? -1 : stage === 'submitted' ? 0 : stage === 'confirmed' ? 1 : stage === 'indexed' ? 2 : -1

  return (
    <div
      role="status"
      aria-live="polite"
      className={`mb-4 rounded-xl border px-4 py-3 shadow-xs ${
        isError
          ? 'border-rose-200 bg-rose-50 text-rose-900'
          : stage === 'indexed'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
            : 'border-blue-200 bg-blue-50 text-blue-950'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium">
          {isError ? (
            <ShieldAlert className="h-4 w-4 text-rose-600" />
          ) : stage === 'indexed' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          ) : (
            <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
          )}
          <span>{label}</span>
          {hash && (
            <span className="inline-flex items-center gap-1 rounded bg-white/80 px-2 py-0.5 font-mono text-xs text-slate-700">
              {shortHash(hash)}
              {blockNumber ? ` · block #${blockNumber}` : ''}
              <ExternalLink className="h-3 w-3 text-slate-400" aria-hidden="true" />
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={clearTxTracker}
          aria-label="Dismiss transaction status"
          className="rounded p-1 text-slate-500 hover:bg-white/60 hover:text-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {isError ? (
        <p className="mt-1.5 text-xs text-rose-800">{error}</p>
      ) : (
        <div className="mt-2.5 grid grid-cols-3 gap-2">
          {stages.map((s, idx) => {
            const done = idx <= activeIdx
            const active = idx === activeIdx && stage !== 'indexed'
            return (
              <div
                key={s.key}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
                  done
                    ? 'border-emerald-300 bg-white font-medium text-emerald-900'
                    : active
                      ? 'border-blue-300 bg-white text-blue-900'
                      : 'border-slate-200/80 bg-white/50 text-slate-500'
                }`}
              >
                {done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                )}
                <span className="truncate">{s.title}</span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
