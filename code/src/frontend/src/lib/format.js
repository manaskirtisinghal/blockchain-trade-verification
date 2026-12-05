export const DECIMALS = 6n
const SCALE = 10n ** DECIMALS
const UNITS_PER_CENT = 10_000n

export function formatUnits(units, currency) {
  if (units === null || units === undefined || units === '') return '—'
  const v = BigInt(units)
  const whole = v / SCALE
  const cents = (v % SCALE) / UNITS_PER_CENT
  const text = `${whole.toLocaleString('en-US')}.${cents.toString().padStart(2, '0')}`
  return currency ? `${currency} ${text}` : text
}

/** Convert decimal string/number (up to 2 decimal places) to 6-decimal token units. */
export function decimalToUnits(amount) {
  const normalized = String(amount ?? '').trim()
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new Error(`Invalid amount "${amount}" (expected up to 2 decimal places)`)
  }
  const [whole, frac = ''] = normalized.split('.')
  const cents = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'))
  return cents * UNITS_PER_CENT
}

/** Exact half-up cent-level maximum claim calculation matching TradeChainLC.sol. */
export function calculateMaxClaimUnits(amountUnits, toleranceBps) {
  const amt = BigInt(amountUnits)
  const bps = BigInt(toleranceBps || 0)
  if (amt % UNITS_PER_CENT === 0n) {
    const cents = amt / UNITS_PER_CENT
    const maxCents = (cents * (10_000n + bps) + 5_000n) / 10_000n
    return maxCents * UNITS_PER_CENT
  }
  return (amt * (10_000n + bps) + 5_000n) / 10_000n
}

export function formatTime(seconds) {
  if (!seconds) return '—'
  return new Date(Number(seconds) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
}

export function formatDate(seconds) {
  if (!seconds) return '—'
  return new Date(Number(seconds) * 1000).toISOString().slice(0, 10)
}

export function shortAddress(a) {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—'
}

export function shortHash(h) {
  return h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '—'
}

/** Sanitize user-provided URLs or storage URIs to block javascript:/data: injection. */
export function safeHref(url) {
  if (!url || typeof url !== 'string') return '#'
  const trimmed = url.trim()
  if (trimmed.startsWith('/')) return trimmed
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return '#'
}

export const DOC_TYPES = ['commercial_invoice', 'packing_list', 'bill_of_lading', 'certificate_of_origin']
export const DOC_LABELS = {
  commercial_invoice: 'Commercial Invoice',
  packing_list: 'Packing List',
  bill_of_lading: 'Bill of Lading',
  certificate_of_origin: 'Certificate of Origin',
}

export const ROLE_LABELS = {
  IMPORTER: 'Importer (Applicant)',
  EXPORTER: 'Exporter (Beneficiary)',
  ISSUING_BANK: 'Issuing Bank',
  ADVISING_BANK: 'Advising Bank',
}

export const ROLE_SHORT = {
  IMPORTER: 'Importer',
  EXPORTER: 'Exporter',
  ISSUING_BANK: 'Issuing Bank',
  ADVISING_BANK: 'Advising Bank',
  VERIFIER: 'Verifier Service',
}

export const LIFECYCLE_ORDER = [
  'DRAFT',
  'ISSUED',
  'FUNDED',
  'DOCUMENTS_SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'SETTLED',
]

export const STATE_LABELS = {
  DRAFT: 'Draft',
  ISSUED: 'Issued',
  FUNDED: 'Funded',
  DOCUMENTS_SUBMITTED: 'Docs Submitted',
  UNDER_REVIEW: 'Under Review',
  APPROVED: 'Approved',
  DISPUTED: 'Disputed',
  SETTLED: 'Settled',
  EXPIRED: 'Expired',
}

export const STATE_COLORS = {
  DRAFT: 'bg-slate-100 text-slate-700 border-slate-300',
  ISSUED: 'bg-sky-50 text-sky-800 border-sky-200',
  FUNDED: 'bg-blue-50 text-blue-800 border-blue-200',
  DOCUMENTS_SUBMITTED: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  UNDER_REVIEW: 'bg-amber-50 text-amber-800 border-amber-300',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  DISPUTED: 'bg-rose-50 text-rose-800 border-rose-200',
  SETTLED: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  EXPIRED: 'bg-zinc-100 text-zinc-700 border-zinc-300',
}

/**
 * Determine the next business action and responsible role for an LC,
 * strictly reflecting on-chain LCState + verification outcome.
 */
export function getWorkflowNextStep(lc, chainTime) {
  if (!lc) return { action: '—', responsibleRole: null, urgent: false }
  const expired = chainTime && Number(chainTime) > Number(lc.expiry_timestamp)
  if (expired && !['APPROVED', 'SETTLED', 'EXPIRED'].includes(lc.state)) {
    return { action: 'Expired — refund escrow to importer', responsibleRole: 'IMPORTER', urgent: true }
  }
  switch (lc.state) {
    case 'DRAFT':
      return { action: 'Review draft & issue LC', responsibleRole: 'ISSUING_BANK', urgent: false }
    case 'ISSUED':
      return lc.advised
        ? { action: 'Awaiting importer escrow funding', responsibleRole: 'IMPORTER', urgent: false }
        : { action: 'Advise LC & await importer funding', responsibleRole: 'ADVISING_BANK', urgent: false }
    case 'FUNDED':
      return { action: 'Present trade documents', responsibleRole: 'EXPORTER', urgent: false }
    case 'DOCUMENTS_SUBMITTED':
      return { action: 'Attest & begin bank review', responsibleRole: 'ISSUING_BANK', urgent: false }
    case 'UNDER_REVIEW':
      if (!lc.current_verification_outcome || lc.current_verification_outcome === 'NONE') {
        return { action: 'Run document verification', responsibleRole: 'ISSUING_BANK', urgent: true }
      }
      if (lc.current_verification_outcome === 'PASS') {
        return { action: 'Approve payout or dispute', responsibleRole: 'ISSUING_BANK', urgent: true }
      }
      return { action: 'Review discrepancies & dispute', responsibleRole: 'ISSUING_BANK', urgent: true }
    case 'APPROVED':
      return { action: 'Ready for settlement', responsibleRole: 'ISSUING_BANK', urgent: true }
    case 'DISPUTED':
      return { action: 'Waiting for exporter resubmission / amendment', responsibleRole: 'EXPORTER', urgent: true }
    case 'SETTLED':
      return { action: 'Settled & closed', responsibleRole: null, urgent: false }
    case 'EXPIRED':
      return { action: 'Expired & refunded', responsibleRole: null, urgent: false }
    default:
      return { action: '—', responsibleRole: null, urgent: false }
  }
}

export function isActionRequiredForRole(lc, role, chainTime) {
  const step = getWorkflowNextStep(lc, chainTime)
  if (lc.state === 'ISSUED' && !lc.advised && role === 'ADVISING_BANK') return true
  if (lc.state === 'ISSUED' && role === 'IMPORTER') return true
  if (lc.state === 'DOCUMENTS_SUBMITTED' && role === 'ADVISING_BANK') return true
  if (lc.state === 'DISPUTED' && ['IMPORTER', 'EXPORTER', 'ISSUING_BANK'].includes(role)) return true
  return step.responsibleRole === role
}

export function isExpiringSoon(lc, chainTime, windowDays = 14) {
  if (!lc || ['SETTLED', 'EXPIRED'].includes(lc.state)) return false
  const now = chainTime || Math.floor(Date.now() / 1000)
  const diff = Number(lc.expiry_timestamp) - Number(now)
  return diff > 0 && diff <= windowDays * 86400
}

/** Convert the GenAI service's createLC params (big ints as strings) to viem args. */
export function toCreateParams(p) {
  const big = (v) => BigInt(v)
  return {
    lcId: p.lcId,
    parties: p.parties,
    financials: { ...p.financials, amountUnits: big(p.financials.amountUnits) },
    goods: { ...p.goods, quantity: big(p.goods.quantity), unitPriceUnits: big(p.goods.unitPriceUnits) },
    shipment: p.shipment,
    timeline: {
      issueDate: big(p.timeline.issueDate),
      latestShipmentDate: big(p.timeline.latestShipmentDate),
      expiryTimestamp: big(p.timeline.expiryTimestamp),
      presentationDays: p.timeline.presentationDays,
    },
    requiredDocuments: p.requiredDocuments,
    specialConditions: p.specialConditions,
  }
}

/** On-chain DocumentInput from a GenAI /documents entry. */
export function toDocumentInput(d) {
  return {
    documentId: d.documentId,
    docType: d.docType,
    storageUri: d.storageUri,
    mimeType: d.mimeType,
    sha256Hash: d.sha256Hash,
    widthPx: d.widthPx,
    heightPx: d.heightPx,
  }
}
