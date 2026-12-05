import { indexer } from '../lib/api'
import { formatDate, formatUnits } from '../lib/format'
import { useData } from '../hooks'
import { Card, Empty, ErrorText, StateBadge } from './ui'

/** LCs where the role's address is a party (from the indexer read model). */
export default function LCList({ address, selected, onSelect }) {
  const { data, error } = useData(() => indexer.lcs({ address }), [address])
  const items = data?.items || []
  return (
    <Card title={`My letters of credit (${data?.total ?? 0})`}>
      <ErrorText>{error}</ErrorText>
      {items.length === 0 && !error && <Empty>No LCs for this party yet.</Empty>}
      <ul className="divide-y divide-slate-100">
        {items.map((lc) => (
          <li key={lc.lc_id}>
            <button
              type="button"
              onClick={() => onSelect(lc.lc_id)}
              className={`w-full px-2 py-2 text-left text-sm hover:bg-slate-50 ${selected === lc.lc_id ? 'bg-slate-100' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold">{lc.lc_id}</span>
                <StateBadge state={lc.state} />
              </div>
              <div className="mt-0.5 flex justify-between text-xs text-slate-500">
                <span>{formatUnits(lc.amount_units, lc.currency)}</span>
                <span>expires {formatDate(lc.expiry_timestamp)}</span>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  )
}
