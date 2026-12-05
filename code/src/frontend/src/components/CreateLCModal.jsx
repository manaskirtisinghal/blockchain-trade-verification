import { useState } from 'react'
import { CheckCircle2, ChevronLeft, ChevronRight } from 'lucide-react'
import { useApp } from '../context'
import { useData } from '../hooks'
import { genai } from '../lib/api'
import { calculateMaxClaimUnits, decimalToUnits, DOC_LABELS, DOC_TYPES, formatUnits } from '../lib/format'
import { logger } from '../lib/logger'
import { Button, ErrorText, Field, inputClass, KeyValue, Modal, selectClass } from './ui'

const STEPS = ['Parties & Reference', 'Financials & Dates', 'Goods & Shipping', 'Review & Confirm']

function defaultForm(config) {
  const today = new Date()
  const ship = new Date(today.getTime() + 20 * 86400_000).toISOString().slice(0, 10)
  const exp = new Date(today.getTime() + 45 * 86400_000).toISOString().slice(0, 10)
  return {
    lcId: `TC-${Math.floor(100000 + Math.random() * 900000)}`,
    applicantName: 'Atlas Medical Supplies Ltd.',
    applicantCountry: 'Kenya',
    beneficiaryName: 'Sakura Diagnostics K.K.',
    beneficiaryCountry: 'Japan',
    issuingBankName: 'Meridian Trade Bank N.A.',
    advisingBankName: 'Continental Commerce Bank plc',
    currency: 'USD',
    amount: '100000.00',
    amountTolerancePct: '5',
    quantityTolerancePct: '0',
    latestShipmentDate: ship,
    expiryDate: exp,
    presentationDays: '21',
    goodsDescription: 'Portable ultrasound diagnostic systems, model U7',
    acceptedAliases: 'Ultrasound systems U-7',
    hsCode: '901812',
    quantity: '65',
    unit: 'units',
    unitPrice: '1538.46',
    countryOfOrigin: 'Japan',
    portOfLoading: 'Yokohama, Japan',
    portOfDischarge: 'Mombasa, Kenya',
    incoterm: 'CFR',
    partialShipmentsAllowed: false,
    transshipmentAllowed: true,
    requiredDocs: {
      commercial_invoice: { enabled: true, minimumCount: 1, minimumOriginals: 1 },
      packing_list: { enabled: true, minimumCount: 1, minimumOriginals: 1 },
      bill_of_lading: { enabled: true, minimumCount: 1, minimumOriginals: 3 },
      certificate_of_origin: { enabled: true, minimumCount: 1, minimumOriginals: 1 },
    },
    specialConditions: 'Documents must quote the LC number.',
    rationale: 'Importer applies for irrevocable documentary credit',
    partiesAddresses: {
      importer: config?.actors?.IMPORTER || '',
      exporter: config?.actors?.EXPORTER || '',
      issuingBank: config?.actors?.ISSUING_BANK || '',
      advisingBank: config?.actors?.ADVISING_BANK || '',
    },
  }
}

export default function CreateLCModal({ open, onClose, onCreated }) {
  if (!open) return null
  return <CreateLCModalInner onClose={onClose} onCreated={onCreated} />
}

function CreateLCModalInner({ onClose, onCreated }) {
  const { config, chain, run, busy } = useApp()
  const { data: samples } = useData(() => genai.samples(), [], 0)
  const [step, setStep] = useState(0)
  const [sampleId, setSampleId] = useState('')
  const [form, setForm] = useState(() => defaultForm(config))
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState(null)

  const setField = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  const loadSample = async (caseId) => {
    setSampleId(caseId)
    if (!caseId) return
    try {
      const s = await genai.sample(caseId)
      const lc = s.lc
      const reqMap = {
        commercial_invoice: { enabled: false, minimumCount: 1, minimumOriginals: 1 },
        packing_list: { enabled: false, minimumCount: 1, minimumOriginals: 1 },
        bill_of_lading: { enabled: false, minimumCount: 1, minimumOriginals: 3 },
        certificate_of_origin: { enabled: false, minimumCount: 1, minimumOriginals: 1 },
      }
      for (const rd of lc.required_documents || []) {
        if (reqMap[rd.document_type]) {
          reqMap[rd.document_type] = {
            enabled: true,
            minimumCount: rd.minimum_count || 1,
            minimumOriginals: rd.minimum_originals || 1,
          }
        }
      }
      setForm((f) => ({
        ...f,
        lcId: lc.lc_number,
        applicantName: lc.applicant.name,
        applicantCountry: lc.applicant.country,
        beneficiaryName: lc.beneficiary.name,
        beneficiaryCountry: lc.beneficiary.country,
        issuingBankName: lc.issuing_bank,
        advisingBankName: lc.advising_bank,
        currency: lc.currency,
        amount: Number(lc.amount).toFixed(2),
        amountTolerancePct: String(lc.amount_tolerance_pct ?? 0),
        quantityTolerancePct: String(lc.quantity_tolerance_pct ?? 0),
        latestShipmentDate: lc.latest_shipment_date,
        expiryDate: lc.expiry_date,
        presentationDays: String(lc.presentation_days || 21),
        goodsDescription: lc.goods.description,
        acceptedAliases: (lc.goods.accepted_aliases || []).join(', '),
        hsCode: lc.goods.hs_code,
        quantity: String(lc.goods.quantity),
        unit: lc.goods.unit,
        unitPrice: Number(lc.goods.unit_price).toFixed(2),
        countryOfOrigin: lc.goods.country_of_origin,
        portOfLoading: lc.shipment.port_of_loading,
        portOfDischarge: lc.shipment.port_of_discharge,
        incoterm: lc.shipment.incoterm,
        partialShipmentsAllowed: lc.shipment.partial_shipments === 'ALLOWED',
        transshipmentAllowed: lc.shipment.transshipment === 'ALLOWED',
        requiredDocs: reqMap,
        specialConditions: (lc.special_conditions || []).join('\n'),
        rationale: `Importer applies for LC (synthetic case ${caseId})`,
      }))
    } catch (e) {
      setSubmitError(e.message)
    }
  }

  const validateStep = (targetStep) => {
    const e = {}
    if (targetStep === 0) {
      if (!form.lcId.trim() || !/^[A-Za-z0-9._:-]{2,64}$/.test(form.lcId.trim())) {
        e.lcId = 'Enter a valid LC ID (2–64 alphanumeric/._:- characters)'
      }
      if (!form.applicantName.trim()) e.applicantName = 'Applicant name is required'
      if (!form.applicantCountry.trim()) e.applicantCountry = 'Applicant country is required'
      if (!form.beneficiaryName.trim()) e.beneficiaryName = 'Beneficiary name is required'
      if (!form.beneficiaryCountry.trim()) e.beneficiaryCountry = 'Beneficiary country is required'
    }
    if (targetStep === 1) {
      if (!/^\d+(\.\d{1,2})?$/.test(form.amount.trim()) || Number(form.amount) <= 0) {
        e.amount = 'Enter a positive amount (up to 2 decimals)'
      }
      const tol = Number(form.amountTolerancePct)
      if (Number.isNaN(tol) || tol < 0 || tol > 100) e.amountTolerancePct = 'Must be 0–100%'
      if (!form.latestShipmentDate) e.latestShipmentDate = 'Required'
      if (!form.expiryDate) e.expiryDate = 'Required'
      if (form.latestShipmentDate && form.expiryDate && form.latestShipmentDate > form.expiryDate) {
        e.expiryDate = 'Expiry must be on or after latest shipment date'
      }
      if (Number(form.presentationDays) < 1) e.presentationDays = 'Must be ≥ 1 day'
    }
    if (targetStep === 2) {
      if (!form.goodsDescription.trim()) e.goodsDescription = 'Goods description is required'
      if (Number(form.quantity) <= 0) e.quantity = 'Quantity must be positive'
      if (!form.unit.trim()) e.unit = 'Unit is required'
      if (!form.countryOfOrigin.trim()) e.countryOfOrigin = 'Origin country is required'
      if (!form.portOfLoading.trim()) e.portOfLoading = 'Port of loading is required'
      if (!form.portOfDischarge.trim()) e.portOfDischarge = 'Port of discharge is required'
      const hasDoc = Object.values(form.requiredDocs).some((d) => d.enabled)
      if (!hasDoc) e.requiredDocs = 'Select at least one required document'
    }
    setErrors(e)
    return Object.keys(e).length === 0
  }

  let amountUnits = 0n
  let maxClaimUnits = 0n
  try {
    amountUnits = decimalToUnits(form.amount)
    maxClaimUnits = calculateMaxClaimUnits(amountUnits, Math.round(Number(form.amountTolerancePct || 0) * 100))
  } catch {
    // Handled in validation
  }

  const submit = async () => {
    setSubmitError(null)
    if (!validateStep(0) || !validateStep(1) || !validateStep(2)) return

    const lcId = form.lcId.trim()
    const tokenAddress = config?.contracts?.tokens?.[form.currency]
    if (!tokenAddress) {
      setSubmitError(`No settlement token registered for ${form.currency}`)
      return
    }

    const chainNow = await chain.chainTime().catch(() => Math.floor(Date.now() / 1000))
    const shipTs = Math.floor(Date.parse(`${form.latestShipmentDate}T23:59:59Z`) / 1000)
    const expTs = Math.floor(Date.parse(`${form.expiryDate}T23:59:59Z`) / 1000)
    if (expTs <= chainNow) {
      setSubmitError('Expiry date must be later than the current local chain timestamp.')
      return
    }
    const issueTs = Math.min(chainNow, shipTs)

    const requiredDocuments = DOC_TYPES.map((type, idx) => ({
      docType: idx,
      cfg: form.requiredDocs[type],
    }))
      .filter((x) => x.cfg?.enabled)
      .map((x) => ({
        docType: x.docType,
        minimumCount: Number(x.cfg.minimumCount || 1),
        minimumOriginals: Number(x.cfg.minimumOriginals || 1),
      }))

    const params = {
      lcId,
      parties: {
        importer: config.actors.IMPORTER,
        applicantName: form.applicantName.trim(),
        applicantCountry: form.applicantCountry.trim(),
        exporter: config.actors.EXPORTER,
        beneficiaryName: form.beneficiaryName.trim(),
        beneficiaryCountry: form.beneficiaryCountry.trim(),
        issuingBank: config.actors.ISSUING_BANK,
        issuingBankName: form.issuingBankName.trim(),
        advisingBank: config.actors.ADVISING_BANK,
        advisingBankName: form.advisingBankName.trim(),
      },
      financials: {
        currency: form.currency,
        settlementToken: tokenAddress,
        amountUnits,
        amountToleranceBps: Math.round(Number(form.amountTolerancePct || 0) * 100),
        quantityToleranceBps: Math.round(Number(form.quantityTolerancePct || 0) * 100),
      },
      goods: {
        description: form.goodsDescription.trim(),
        acceptedAliases: form.acceptedAliases
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        hsCode: form.hsCode.trim(),
        quantity: BigInt(Math.round(Number(form.quantity))),
        unit: form.unit.trim(),
        unitPriceUnits: decimalToUnits(form.unitPrice || '0'),
        countryOfOrigin: form.countryOfOrigin.trim(),
      },
      shipment: {
        portOfLoading: form.portOfLoading.trim(),
        portOfDischarge: form.portOfDischarge.trim(),
        incoterm: form.incoterm.trim(),
        partialShipmentsAllowed: form.partialShipmentsAllowed,
        transshipmentAllowed: form.transshipmentAllowed,
      },
      timeline: {
        issueDate: BigInt(issueTs),
        latestShipmentDate: BigInt(shipTs),
        expiryTimestamp: BigInt(expTs),
        presentationDays: Number(form.presentationDays),
      },
      requiredDocuments,
      specialConditions: form.specialConditions
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    }

    const receipt = await run(`Create LC ${lcId}`, async (hooks) => {
      logger.info('IMPORTER', `Submitting new LC application ${lcId}`, {
        currency: form.currency,
        amountUnits: amountUnits.toString(),
        maxClaimUnits: maxClaimUnits.toString(),
        beneficiary: form.beneficiaryName.trim(),
      })
      if (await chain.read('lcExists', [lcId])) {
        throw new Error(`LC ${lcId} already exists on-chain. Choose a unique LC reference.`)
      }
      const tx = await chain.write('IMPORTER', {
        functionName: 'createLC',
        args: [params, form.rationale.trim() || 'Importer applies for LC'],
        ...hooks,
      })
      logger.info('IMPORTER', `LC ${lcId} created on-chain`, { txHash: tx.transactionHash })
      return tx
    })
    if (receipt) {
      onCreated(lcId)
      onClose()
    }
  }

  const sampleOptions = (samples?.items || []).filter((s) => !s.synthetic_extension)

  return (
    <Modal
      open
      onClose={onClose}
      title="Create Documentary Letter of Credit"
      subtitle="Mapped directly to TradeChainLC.createLC (6-decimal simulated settlement tokens)"
      maxWidth="max-w-3xl"
    >
      {/* Stepper */}
      <ol className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STEPS.map((label, idx) => (
          <li
            key={label}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
              idx === step
                ? 'border-blue-600 bg-blue-50 text-blue-900'
                : idx < step
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-slate-50 text-slate-500'
            }`}
          >
            {idx < step ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            ) : (
              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white text-[10px] font-bold">
                {idx + 1}
              </span>
            )}
            <span className="truncate">{label}</span>
          </li>
        ))}
      </ol>

      <ErrorText>{submitError}</ErrorText>

      {/* Optional Prefill */}
      {step === 0 && sampleOptions.length > 0 && (
        <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <Field label="Prefill from synthetic dataset case (optional)">
            <select
              className={selectClass + ' w-full'}
              value={sampleId}
              onChange={(e) => loadSample(e.target.value)}
            >
              <option value="">Custom terms (or choose a synthetic sample case)…</option>
              {sampleOptions.map((s) => (
                <option key={s.case_id} value={s.case_id}>
                  {s.case_id} · {s.lc_number} · {s.scenario || ''}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}

      {/* Step 1: Parties */}
      {step === 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="LC Reference Number" required error={errors.lcId} className="sm:col-span-2">
            <input className={inputClass} value={form.lcId} onChange={(e) => setField('lcId', e.target.value)} />
          </Field>
          <Field label="Applicant (Importer) Name" required error={errors.applicantName}>
            <input className={inputClass} value={form.applicantName} onChange={(e) => setField('applicantName', e.target.value)} />
          </Field>
          <Field label="Applicant Country" required error={errors.applicantCountry}>
            <input className={inputClass} value={form.applicantCountry} onChange={(e) => setField('applicantCountry', e.target.value)} />
          </Field>
          <Field label="Beneficiary (Exporter) Name" required error={errors.beneficiaryName}>
            <input className={inputClass} value={form.beneficiaryName} onChange={(e) => setField('beneficiaryName', e.target.value)} />
          </Field>
          <Field label="Beneficiary Country" required error={errors.beneficiaryCountry}>
            <input className={inputClass} value={form.beneficiaryCountry} onChange={(e) => setField('beneficiaryCountry', e.target.value)} />
          </Field>
          <Field label="Issuing Bank">
            <input className={inputClass} value={form.issuingBankName} onChange={(e) => setField('issuingBankName', e.target.value)} />
          </Field>
          <Field label="Advising Bank">
            <input className={inputClass} value={form.advisingBankName} onChange={(e) => setField('advisingBankName', e.target.value)} />
          </Field>
        </div>
      )}

      {/* Step 2: Financials & Timeline */}
      {step === 1 && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Currency (Mock Token)" required>
              <select className={selectClass + ' w-full'} value={form.currency} onChange={(e) => setField('currency', e.target.value)}>
                <option value="USD">USD (mUSD · 6 decimals)</option>
                <option value="EUR">EUR (mEUR · 6 decimals)</option>
                <option value="GBP">GBP (mGBP · 6 decimals)</option>
              </select>
            </Field>
            <Field label="Base LC Amount" required error={errors.amount}>
              <input className={inputClass} value={form.amount} onChange={(e) => setField('amount', e.target.value)} />
            </Field>
            <Field label="Amount Tolerance (%)" error={errors.amountTolerancePct}>
              <input type="number" min="0" max="100" step="0.5" className={inputClass} value={form.amountTolerancePct} onChange={(e) => setField('amountTolerancePct', e.target.value)} />
            </Field>
            <Field label="Quantity Tolerance (%)">
              <input type="number" min="0" max="100" step="0.5" className={inputClass} value={form.quantityTolerancePct} onChange={(e) => setField('quantityTolerancePct', e.target.value)} />
            </Field>
            <Field label="Latest Shipment Date" required error={errors.latestShipmentDate}>
              <input type="date" className={inputClass} value={form.latestShipmentDate} onChange={(e) => setField('latestShipmentDate', e.target.value)} />
            </Field>
            <Field label="Expiry Date" required error={errors.expiryDate}>
              <input type="date" className={inputClass} value={form.expiryDate} onChange={(e) => setField('expiryDate', e.target.value)} />
            </Field>
            <Field label="Presentation Period (Days)" required error={errors.presentationDays}>
              <input type="number" min="1" className={inputClass} value={form.presentationDays} onChange={(e) => setField('presentationDays', e.target.value)} />
            </Field>
          </div>
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-950">
            Maximum claim capacity to lock on funding:{' '}
            <strong className="tabular-nums font-semibold">{formatUnits(maxClaimUnits, form.currency)}</strong>
          </div>
        </div>
      )}

      {/* Step 3: Goods & Shipping */}
      {step === 2 && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Goods Description" required error={errors.goodsDescription} className="sm:col-span-2">
              <input className={inputClass} value={form.goodsDescription} onChange={(e) => setField('goodsDescription', e.target.value)} />
            </Field>
            <Field label="Accepted Aliases (comma separated)">
              <input className={inputClass} value={form.acceptedAliases} onChange={(e) => setField('acceptedAliases', e.target.value)} />
            </Field>
            <Field label="HS Code">
              <input className={inputClass} value={form.hsCode} onChange={(e) => setField('hsCode', e.target.value)} />
            </Field>
            <Field label="Quantity" required error={errors.quantity}>
              <input type="number" min="1" className={inputClass} value={form.quantity} onChange={(e) => setField('quantity', e.target.value)} />
            </Field>
            <Field label="Unit" required error={errors.unit}>
              <input className={inputClass} value={form.unit} onChange={(e) => setField('unit', e.target.value)} />
            </Field>
            <Field label="Unit Price">
              <input className={inputClass} value={form.unitPrice} onChange={(e) => setField('unitPrice', e.target.value)} />
            </Field>
            <Field label="Country of Origin" required error={errors.countryOfOrigin}>
              <input className={inputClass} value={form.countryOfOrigin} onChange={(e) => setField('countryOfOrigin', e.target.value)} />
            </Field>
            <Field label="Port of Loading" required error={errors.portOfLoading}>
              <input className={inputClass} value={form.portOfLoading} onChange={(e) => setField('portOfLoading', e.target.value)} />
            </Field>
            <Field label="Port of Discharge" required error={errors.portOfDischarge}>
              <input className={inputClass} value={form.portOfDischarge} onChange={(e) => setField('portOfDischarge', e.target.value)} />
            </Field>
            <Field label="Incoterm">
              <select className={selectClass + ' w-full'} value={form.incoterm} onChange={(e) => setField('incoterm', e.target.value)}>
                <option value="FOB">FOB</option>
                <option value="CIF">CIF</option>
                <option value="CFR">CFR</option>
              </select>
            </Field>
            <div className="flex flex-col justify-end gap-2 text-xs">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={form.partialShipmentsAllowed} onChange={(e) => setField('partialShipmentsAllowed', e.target.checked)} />
                Partial shipments allowed
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={form.transshipmentAllowed} onChange={(e) => setField('transshipmentAllowed', e.target.checked)} />
                Transshipment allowed
              </label>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 p-3">
            <p className="mb-2 text-xs font-semibold text-slate-700">Required Trade Documents</p>
            {errors.requiredDocs && <p className="mb-2 text-xs text-rose-700">{errors.requiredDocs}</p>}
            <div className="grid gap-2 sm:grid-cols-2">
              {DOC_TYPES.map((type) => {
                const cfg = form.requiredDocs[type]
                return (
                  <div key={type} className="flex items-center justify-between rounded border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                    <label className="flex items-center gap-2 font-medium text-slate-800">
                      <input
                        type="checkbox"
                        checked={cfg.enabled}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            requiredDocs: { ...f.requiredDocs, [type]: { ...cfg, enabled: e.target.checked } },
                          }))
                        }
                      />
                      {DOC_LABELS[type]}
                    </label>
                    {cfg.enabled && (
                      <label className="flex items-center gap-1 text-[11px] text-slate-500">
                        Originals:
                        <input
                          type="number"
                          min="1"
                          max="10"
                          value={cfg.minimumOriginals}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              requiredDocs: {
                                ...f.requiredDocs,
                                [type]: { ...cfg, minimumOriginals: Number(e.target.value) },
                              },
                            }))
                          }
                          className="w-12 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs"
                        />
                      </label>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Summary & Confirm */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">Financial & LC Summary</h3>
            <KeyValue
              columns={2}
              rows={[
                ['LC Reference', <span key="id" className="font-mono">{form.lcId}</span>],
                ['Currency', `${form.currency} (Simulated 6-dec token)`],
                ['Base Amount', formatUnits(amountUnits, form.currency)],
                ['Maximum Claim (+Tolerance)', formatUnits(maxClaimUnits, form.currency)],
                ['Applicant', `${form.applicantName} (${form.applicantCountry})`],
                ['Beneficiary', `${form.beneficiaryName} (${form.beneficiaryCountry})`],
                ['Shipment Window', `Until ${form.latestShipmentDate}`],
                ['Expiry Date', form.expiryDate],
              ]}
            />
          </div>
          <Field label="Application Rationale">
            <input className={inputClass} value={form.rationale} onChange={(e) => setField('rationale', e.target.value)} />
          </Field>
        </div>
      )}

      {/* Footer Navigation */}
      <div className="mt-6 flex items-center justify-between border-t border-slate-200 pt-4">
        <Button
          variant="secondary"
          disabled={step === 0 || Boolean(busy)}
          onClick={() => setStep((s) => Math.max(0, s - 1))}
        >
          <ChevronLeft className="h-4 w-4" /> Back
        </Button>
        {step < STEPS.length - 1 ? (
          <Button
            onClick={() => {
              if (validateStep(step)) setStep((s) => s + 1)
            }}
          >
            Next <ChevronRight className="h-4 w-4" />
          </Button>
        ) : (
          <Button variant="primary" busy={Boolean(busy)} onClick={submit}>
            Submit LC Application On-Chain
          </Button>
        )}
      </div>
    </Modal>
  )
}
