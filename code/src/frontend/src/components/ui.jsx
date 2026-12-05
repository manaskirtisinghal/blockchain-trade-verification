import { AlertCircle, CheckCircle2, Clock, Loader2, ShieldAlert, X } from 'lucide-react'
import { STATE_COLORS, STATE_LABELS } from '../lib/format'

export const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-100 disabled:text-slate-500'

export const selectClass =
  'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20'

export function Card({ title, subtitle, actions, className = '', noPadding = false, children }) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white shadow-xs ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
          <div>
            {title && <h3 className="text-sm font-semibold text-slate-900">{title}</h3>}
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={noPadding ? '' : 'p-5'}>{children}</div>
    </section>
  )
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  busy = false,
  disabled = false,
  className = '',
  type = 'button',
  ...rest
}) {
  const variants = {
    primary: 'bg-blue-700 text-white hover:bg-blue-800 border border-blue-700 shadow-xs',
    secondary: 'bg-white text-slate-700 hover:bg-slate-50 border border-slate-300',
    success: 'bg-emerald-700 text-white hover:bg-emerald-800 border border-emerald-700 shadow-xs',
    danger: 'bg-rose-700 text-white hover:bg-rose-800 border border-rose-700 shadow-xs',
    ghost: 'bg-transparent text-slate-600 hover:bg-slate-100 border border-transparent',
  }
  const sizes = {
    sm: 'px-2.5 py-1.5 text-xs',
    md: 'px-3.5 py-2 text-sm',
    lg: 'px-4 py-2.5 text-sm',
  }
  return (
    <button
      type={type}
      disabled={disabled || busy}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${sizes[size]} ${className}`}
      {...rest}
    >
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  )
}

export function StateBadge({ state }) {
  const cls = STATE_COLORS[state] || 'bg-slate-100 text-slate-700 border-slate-300'
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${cls}`}>
      {STATE_LABELS[state] || state || 'Unknown'}
    </span>
  )
}

export function OutcomeBadge({ value }) {
  if (!value || value === 'NONE') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
        <Clock className="h-3 w-3" aria-hidden="true" /> Pending
      </span>
    )
  }
  const pass = ['PASS', 'LOW', 'CONSISTENT', 'VERIFIED', 'APPROVE'].includes(value)
  const warn = ['REVIEW', 'MEDIUM', 'MANUAL_REVIEW', 'DUPLICATE'].includes(value)
  if (pass) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> {value}
      </span>
    )
  }
  if (warn) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
        <AlertCircle className="h-3 w-3" aria-hidden="true" /> {value}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-800">
      <ShieldAlert className="h-3 w-3" aria-hidden="true" /> {value}
    </span>
  )
}

export const Outcome = OutcomeBadge

export function Field({ label, hint, error, required = false, children }) {
  return (
    <label className="block space-y-1">
      <span className="flex items-center gap-1 text-xs font-medium text-slate-700">
        {label}
        {required && <span className="text-rose-600">*</span>}
      </span>
      {children}
      {hint && !error && <span className="block text-[11px] text-slate-500">{hint}</span>}
      {error && <span className="block text-[11px] font-medium text-rose-700">{error}</span>}
    </label>
  )
}

export function KeyValue({ rows, columns = 1 }) {
  return (
    <dl className={`grid gap-x-6 gap-y-2.5 text-sm ${columns === 2 ? 'sm:grid-cols-2' : ''}`}>
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 border-b border-slate-100 pb-2">
          <dt className="shrink-0 text-xs font-medium text-slate-500">{label}</dt>
          <dd className="min-w-0 break-words text-right text-sm font-medium text-slate-900">{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Empty({ icon: Icon, title, children, action, className = '' }) {
  return (
    <div className={`flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-10 text-center ${className}`}>
      {Icon && <Icon className="mb-2.5 h-8 w-8 text-slate-400" aria-hidden="true" />}
      {title && <p className="text-sm font-semibold text-slate-800">{title}</p>}
      <div className="mt-1 max-w-md text-xs text-slate-500">{children}</div>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorText({ children }) {
  if (!children) return null
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
    >
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  )
}

export function LoadingSkeleton({ rows = 4 }) {
  return (
    <div className="animate-pulse space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-10 rounded-lg bg-slate-200/70" />
      ))}
    </div>
  )
}

export function Modal({ open, onClose, title, subtitle, maxWidth = 'max-w-2xl', children }) {
  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div className={`flex max-h-[90vh] w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl ${maxWidth}`}>
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div>
            <h2 id="modal-title" className="text-base font-semibold text-slate-900">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  )
}
