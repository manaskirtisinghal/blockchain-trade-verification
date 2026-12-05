export const DECIMALS = 6n
const SCALE = 10n ** DECIMALS

export function formatUnits(units, currency) {
  if (units === null || units === undefined || units === '') return '—'
  const v = BigInt(units)
  const whole = v / SCALE
  const cents = (v % SCALE) / 10_000n
  const text = `${whole.toLocaleString('en-US')}.${cents.toString().padStart(2, '0')}`
  return currency ? `${currency} ${text}` : text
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

export const DOC_TYPES = ['commercial_invoice', 'packing_list', 'bill_of_lading', 'certificate_of_origin']
export const DOC_LABELS = {
  commercial_invoice: 'Commercial invoice',
  packing_list: 'Packing list',
  bill_of_lading: 'Bill of lading',
  certificate_of_origin: 'Certificate of origin',
}

export const ROLE_LABELS = {
  IMPORTER: 'Importer (applicant)',
  EXPORTER: 'Exporter (beneficiary)',
  ISSUING_BANK: 'Issuing bank',
  ADVISING_BANK: 'Advising bank',
}

export const STATE_COLORS = {
  DRAFT: 'bg-slate-200 text-slate-800',
  ISSUED: 'bg-sky-100 text-sky-800',
  FUNDED: 'bg-indigo-100 text-indigo-800',
  DOCUMENTS_SUBMITTED: 'bg-violet-100 text-violet-800',
  UNDER_REVIEW: 'bg-amber-100 text-amber-900',
  APPROVED: 'bg-emerald-100 text-emerald-800',
  DISPUTED: 'bg-rose-100 text-rose-800',
  SETTLED: 'bg-green-200 text-green-900',
  EXPIRED: 'bg-zinc-300 text-zinc-800',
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
