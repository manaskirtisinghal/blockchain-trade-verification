import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { useData } from '../hooks'
import { genai, indexer } from '../lib/api'
import { LOCAL_CHAIN_ID } from '../lib/chain'
import { formatTime } from '../lib/format'
import { Button, inputClass } from './ui'

/** Service health plus the local demo clock (the dataset's trade dates are in 2026). */
export function StatusBar() {
  const { config, chain, run, busy, tick } = useApp()
  const status = useData(() => indexer.status(), [], 5000)
  const deps = useData(() => genai.dependencies(), [], 15000)
  const [now, setNow] = useState(null)
  const [target, setTarget] = useState('')
  useEffect(() => {
    const load = () => chain.chainTime().then(setNow).catch(() => setNow(null))
    load()
    const id = setInterval(load, 5000)
    return () => clearInterval(id)
  }, [chain, tick])

  const s = status.data
  const d = deps.data
  const dot = (ok) => <span className={`inline-block h-2 w-2 rounded-full ${ok ? 'bg-emerald-500' : 'bg-rose-500'}`} />
  const advance = (seconds) =>
    run(`advance chain clock to ${formatTime(seconds)}`, async () => {
      await chain.advanceTo(seconds)
      setNow(await chain.chainTime())
    })
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-200">
      <span>
        {dot(!status.error)} indexer {s ? `block ${s.cursor_block ?? '—'}` : status.error ? 'down' : '…'}
      </span>
      <span>
        {dot(d?.ipfs)} IPFS
      </span>
      <span>
        {dot(d?.llm?.available)} LLM {d?.llm?.model || (d?.llm?.enabled === false ? 'disabled' : '')}
      </span>
      <span>
        {dot(d?.chain?.deployed)} chain {config.chainId}
      </span>
      <span className="font-mono">chain time {now ? formatTime(now) : '—'}</span>
      {config.chainId === LOCAL_CHAIN_ID && now && (
        <span className="flex items-center gap-1">
          <Button variant="secondary" busy={busy} onClick={() => advance(now + 86_400)}>
            +1 day
          </Button>
          <input
            type="date"
            className={`${inputClass} w-36 text-slate-900`}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
          <Button
            variant="secondary"
            busy={busy}
            disabled={!target}
            onClick={() => advance(Date.parse(`${target}T10:00:00Z`) / 1000)}
          >
            Set date
          </Button>
        </span>
      )}
    </div>
  )
}

export function ActivityLog() {
  const { log, busy } = useApp()
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-sm">
      <h3 className="mb-1 font-semibold uppercase tracking-wide text-slate-600">Activity</h3>
      {busy && <p className="text-sky-800">Running: {busy}…</p>}
      {log.length === 0 && !busy && <p className="italic text-slate-500">No actions yet.</p>}
      <ul className="max-h-40 space-y-0.5 overflow-auto">
        {log.map((entry, i) => (
          <li key={i} className={entry.ok ? 'text-emerald-800' : 'text-rose-700'}>
            [{entry.at}] {entry.ok ? '✓' : '✗'} {entry.label} {entry.detail && <span className="break-all text-slate-600">— {entry.detail}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
