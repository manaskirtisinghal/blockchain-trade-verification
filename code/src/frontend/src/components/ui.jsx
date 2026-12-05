import { STATE_COLORS } from '../lib/format'

export function Card({ title, actions, children, className = '' }) {
  return (
    <section className={`rounded-lg border border-slate-200 bg-white p-4 shadow-sm ${className}`}>
      {(title || actions) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-600">{title}</h3>}
          {actions}
        </div>
      )}
      {children}
    </section>
  )
}

export function Button({ children, variant = 'primary', busy, disabled, ...props }) {
  const styles = {
    primary: 'bg-slate-900 text-white hover:bg-slate-700',
    secondary: 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50',
    danger: 'bg-rose-700 text-white hover:bg-rose-600',
    success: 'bg-emerald-700 text-white hover:bg-emerald-600',
  }
  return (
    <button
      type="button"
      disabled={disabled || busy}
      className={`rounded px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40 ${styles[variant]}`}
      {...props}
    >
      {busy ? 'Working…' : children}
    </button>
  )
}

export function StateBadge({ state }) {
  return (
    <span className={`rounded px-2 py-0.5 text-xs font-semibold ${STATE_COLORS[state] || 'bg-slate-100'}`}>
      {state}
    </span>
  )
}

export function Outcome({ value }) {
  const color = {
    PASS: 'bg-emerald-100 text-emerald-800',
    FAIL: 'bg-rose-100 text-rose-800',
    REVIEW: 'bg-amber-100 text-amber-900',
    APPROVE: 'bg-emerald-100 text-emerald-800',
    DISPUTE: 'bg-rose-100 text-rose-800',
    MANUAL_REVIEW: 'bg-amber-100 text-amber-900',
    CONSISTENT: 'bg-emerald-50 text-emerald-800',
    INCONSISTENT: 'bg-rose-100 text-rose-800',
    INCOMPLETE: 'bg-slate-100 text-slate-700',
    FLAGGED: 'bg-rose-100 text-rose-800',
    CLEAR: 'bg-emerald-50 text-emerald-800',
    LOW: 'bg-emerald-100 text-emerald-800',
    MEDIUM: 'bg-amber-100 text-amber-900',
    HIGH: 'bg-rose-100 text-rose-800',
  }[value]
  return <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${color || 'bg-slate-100'}`}>{value ?? '—'}</span>
}

export function Field({ label, children }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs font-medium text-slate-500">{label}</span>
      {children}
    </label>
  )
}

export const inputClass = 'w-full rounded border border-slate-300 px-2 py-1 text-sm'

export function KeyValue({ rows }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-slate-500">{k}</dt>
          <dd className="break-all text-slate-900">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Empty({ children }) {
  return <p className="text-sm italic text-slate-500">{children}</p>
}

export function ErrorText({ children }) {
  return children ? <p className="text-sm text-rose-700">{children}</p> : null
}
