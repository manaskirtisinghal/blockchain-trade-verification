import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { errorMessage } from './lib/chain'

const AppContext = createContext(null)

export function AppProvider({ config, chain, children }) {
  const [log, setLog] = useState([])
  const [busy, setBusy] = useState(null)
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((t) => t + 1), [])

  // Runs one user action; records success or the decoded error in the activity log.
  const run = useCallback(
    async (label, fn) => {
      setBusy(label)
      const at = new Date().toLocaleTimeString()
      try {
        const result = await fn()
        const tx = result?.transactionHash
        setLog((l) => [{ at, label, ok: true, detail: tx ? `tx ${tx}` : '' }, ...l].slice(0, 50))
        // Give the indexer one poll interval to pick up the new events.
        setTimeout(refresh, 1500)
        return result
      } catch (err) {
        setLog((l) => [{ at, label, ok: false, detail: errorMessage(err) }, ...l].slice(0, 50))
        return undefined
      } finally {
        setBusy(null)
      }
    },
    [refresh],
  )

  const value = useMemo(() => ({ config, chain, log, busy, run, tick, refresh }), [config, chain, log, busy, run, tick, refresh])
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useApp = () => useContext(AppContext)
