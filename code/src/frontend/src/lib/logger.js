// Structured, secret-safe logger for TradeChain frontend operations.
// Keeps a bounded in-memory ring buffer so operators can inspect recent
// API, blockchain, and workflow events without leaking credentials.

const MAX_ENTRIES = 200
const SENSITIVE_KEY_RE = /(private|secret|mnemonic|password|token|key)/i

const buffer = []
const listeners = new Set()

function redact(value) {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    if (value.length > 512) return `${value.slice(0, 512)}…`
    return value
  }
  if (Array.isArray(value)) return value.slice(0, 20).map(redact)
  if (typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : redact(v)
    }
    return out
  }
  return value
}

function emit(level, scope, message, meta) {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    level,
    scope,
    message,
    meta: meta ? redact(meta) : undefined,
  }
  buffer.unshift(entry)
  if (buffer.length > MAX_ENTRIES) buffer.length = MAX_ENTRIES
  for (const fn of listeners) {
    try {
      fn([...buffer])
    } catch {
      // Ignore subscriber errors
    }
  }
  if (typeof console !== 'undefined') {
    const line = `[TradeChain][${level.toUpperCase()}][${scope}] ${message}`
    if (level === 'error') console.error(line, entry.meta ?? '')
    else if (level === 'warn') console.warn(line, entry.meta ?? '')
    else console.info(line, entry.meta ?? '')
  }
  return entry
}

export const logger = {
  info: (scope, message, meta) => emit('info', scope, message, meta),
  warn: (scope, message, meta) => emit('warn', scope, message, meta),
  error: (scope, message, meta) => emit('error', scope, message, meta),
  getEntries: () => [...buffer],
  clear: () => {
    buffer.length = 0
    for (const fn of listeners) fn([])
  },
  subscribe: (fn) => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
}
