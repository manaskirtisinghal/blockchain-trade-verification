// Thin fetch wrappers for the indexer (/api) and GenAI service (/genai).

async function request(url, options = {}) {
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
    throw new Error(`${response.status}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  return body
}

const enc = encodeURIComponent

export const indexer = {
  config: () => request('/api/config'),
  status: () => request('/api/indexer/status'),
  stats: () => request('/api/stats'),
  lcs: ({ address, state } = {}) => {
    const q = new URLSearchParams({ limit: '100' })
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
