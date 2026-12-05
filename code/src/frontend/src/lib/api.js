// Thin, logged fetch wrappers for the Go indexer (/api) and Python verification service (/genai).
import { logger } from './logger'

async function request(url, options = {}) {
  const started = performance.now()
  const method = options.method || 'GET'
  try {
    const response = await fetch(url, options)
    const text = await response.text()
    let body
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = { detail: text }
    }
    if (!response.ok) {
      const detail = body?.detail || body?.error || body?.message || response.statusText
      const msg = `${response.status}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`
      logger.warn('API', `${method} ${url} failed`, {
        status: response.status,
        durationMs: Math.round(performance.now() - started),
        detail: msg,
      })
      throw new Error(msg)
    }
    return body
  } catch (err) {
    if (!String(err?.message || '').match(/^\d{3}:/)) {
      logger.error('API', `${method} ${url} network error`, {
        durationMs: Math.round(performance.now() - started),
        error: err?.message || String(err),
      })
    }
    throw err
  }
}

const enc = encodeURIComponent

export const indexer = {
  config: () => request('/api/config'),
  status: () => request('/api/indexer/status'),
  stats: () => request('/api/stats'),
  lcs: ({ address, state, limit = 100, offset = 0 } = {}) => {
    const q = new URLSearchParams({ limit: String(limit), offset: String(offset) })
    if (address) q.set('address', address)
    if (state) q.set('state', state)
    return request(`/api/lcs?${q}`)
  },
  lc: (id) => request(`/api/lcs/${enc(id)}`),
  history: (id) => request(`/api/lcs/${enc(id)}/history`),
  audit: (id) => request(`/api/lcs/${enc(id)}/audit`),
  documents: (id) => request(`/api/lcs/${enc(id)}/documents`),
  verifications: (id) => request(`/api/lcs/${enc(id)}/verifications`),
  report: (id, version) => request(`/api/lcs/${enc(id)}/verifications/${version}/report`),
  disputes: (id) => request(`/api/lcs/${enc(id)}/disputes`),
  amendments: (id) => request(`/api/lcs/${enc(id)}/amendments`),
  byHash: (sha) => request(`/api/documents/by-hash/${enc(sha)}`),
}

export const genai = {
  dependencies: () => request('/genai/health/dependencies'),
  samples: () => request('/genai/samples'),
  sample: (caseId) => request(`/genai/samples/${enc(caseId)}`),
  pinSample: (caseId) => request(`/genai/samples/${enc(caseId)}/documents`, { method: 'POST' }),
  upload: (file, documentId, documentType) => {
    const form = new FormData()
    form.append('file', file)
    form.append('document_id', documentId)
    form.append('document_type', documentType)
    return request('/genai/documents', { method: 'POST', body: form })
  },
  verify: (lcId, recordOnChain = true) =>
    request(`/genai/lcs/${enc(lcId)}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ record_on_chain: recordOnChain }),
    }),
  disputeAssist: (lcId, version) =>
    request(`/genai/lcs/${enc(lcId)}/dispute-assist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(version ? { submission_version: version } : {}),
    }),
  documentUrl: (cid) => `/genai/documents/${enc(cid)}`,
}
