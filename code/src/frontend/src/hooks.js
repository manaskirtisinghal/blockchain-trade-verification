import { useEffect, useState } from 'react'
import { useApp } from './context'

/**
 * Load async data and reload it whenever `deps` change, after every action
 * (context tick) and every `intervalMs` so indexer updates appear.
 */
export function useData(loader, deps, intervalMs = 4000) {
  const { tick } = useApp()
  const [state, setState] = useState({ data: null, error: null, loading: true })
  useEffect(() => {
    let cancelled = false
    const load = () =>
      loader()
        .then((data) => !cancelled && setState({ data, error: null, loading: false }))
        .catch((error) => !cancelled && setState((s) => ({ ...s, error: error.message, loading: false })))
    load()
    const id = intervalMs ? setInterval(load, intervalMs) : null
    return () => {
      cancelled = true
      if (id) clearInterval(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  return state
}
