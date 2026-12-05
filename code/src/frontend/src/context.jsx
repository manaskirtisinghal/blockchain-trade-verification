import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { errorMessage } from './lib/chain'
import { logger } from './lib/logger'

const AppContext = createContext(null)

export function AppProvider({ config, chain, role, setRole, children }) {
  const [log, setLog] = useState([])
  const [busy, setBusy] = useState(null)
  const [tick, setTick] = useState(0)
  const [txTracker, setTxTracker] = useState(null)

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  /**
   * Execute a blockchain or API action while distinguishing:
   *   1. Submitted (tx hash received)
   *   2. Confirmed on-chain (receipt mined)
   *   3. Indexed in TradeChain (Go indexer sync)
   */
  const run = useCallback(
    async (label, fn) => {
      setBusy(label)
      const at = new Date().toLocaleTimeString()
      const started = Date.now()
      logger.info('ACTION', `Starting: ${label}`, { role })
      setTxTracker({
        label,
        stage: 'submitting',
        hash: null,
        blockNumber: null,
        error: null,
        startedAt: started,
      })

      try {
        const result = await fn({
          onSubmitted: (hash) => {
            setTxTracker((prev) =>
              prev ? { ...prev, stage: 'submitted', hash } : prev,
            )
          },
          onConfirmed: (receipt) => {
            setTxTracker((prev) =>
              prev
                ? {
                    ...prev,
                    stage: 'confirmed',
                    hash: receipt.transactionHash,
                    blockNumber: Number(receipt.blockNumber),
                  }
                : prev,
            )
          },
        })

        const tx = result?.transactionHash
        if (tx) {
          setTxTracker({
            label,
            stage: 'confirmed',
            hash: tx,
            blockNumber: result.blockNumber ? Number(result.blockNumber) : null,
            error: null,
            startedAt: started,
          })
          setTimeout(() => {
            setTxTracker((prev) =>
              prev && prev.hash === tx ? { ...prev, stage: 'indexed' } : prev,
            )
            refresh()
          }, 1500)
        } else {
          setTxTracker(null)
          setTimeout(refresh, 1200)
        }

        setLog((l) =>
          [{ at, label, ok: true, role, detail: tx ? `tx ${tx}` : 'completed' }, ...l].slice(0, 100),
        )
        logger.info('ACTION', `Succeeded: ${label}`, { role, tx: tx || null })
        return result
      } catch (err) {
        const msg = errorMessage(err)
        logger.error('ACTION', `Failed: ${label}`, { role, error: msg })
        setTxTracker((prev) =>
          prev ? { ...prev, stage: 'error', error: msg } : { label, stage: 'error', error: msg },
        )
        setLog((l) => [{ at, label, ok: false, role, detail: msg }, ...l].slice(0, 100))
        return undefined
      } finally {
        setBusy(null)
      }
    },
    [refresh, role],
  )

  const clearTxTracker = useCallback(() => setTxTracker(null), [])

  const value = useMemo(
    () => ({
      config,
      chain,
      role,
      setRole,
      log,
      busy,
      run,
      tick,
      refresh,
      txTracker,
      clearTxTracker,
    }),
    [config, chain, role, setRole, log, busy, run, tick, refresh, txTracker, clearTxTracker],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useApp = () => useContext(AppContext)
