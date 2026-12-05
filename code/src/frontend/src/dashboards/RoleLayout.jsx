import { useEffect, useState } from 'react'
import LCDetail from '../components/LCDetail'
import LCList from '../components/LCList'
import { Card, Empty, ErrorText } from '../components/ui'
import { useApp } from '../context'
import { useData } from '../hooks'
import { indexer } from '../lib/api'
import { ROLE_LABELS } from '../lib/format'

/**
 * Common dashboard frame: the role's LCs (indexer, filtered by its address),
 * role-specific actions for the selected LC, and the LC's full detail.
 */
export default function RoleLayout({ role, sidebar, children }) {
  const { config, chain, tick } = useApp()
  const address = config.actors[role]
  const [selected, setSelected] = useState(null)
  const [chainTime, setChainTime] = useState(null)
  const { data: lc, error } = useData(() => (selected ? indexer.lc(selected) : Promise.resolve(null)), [selected])

  useEffect(() => {
    chain.chainTime().then(setChainTime).catch(() => setChainTime(null))
  }, [chain, tick, selected])

  return (
    <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
      <aside className="space-y-4">
        <Card title={ROLE_LABELS[role]}>
          <p className="break-all font-mono text-xs text-slate-600">{address}</p>
        </Card>
        {sidebar}
        <LCList address={address} selected={selected} onSelect={setSelected} />
      </aside>
      <main className="min-w-0 space-y-4">
        {!selected && <Empty>Select a letter of credit.</Empty>}
        <ErrorText>{error}</ErrorText>
        {lc && <div className="grid gap-4 xl:grid-cols-2">{children(lc, chainTime)}</div>}
        {selected && <LCDetail lcId={selected} />}
      </main>
    </div>
  )
}
