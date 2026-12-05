import { useState } from 'react'
import { Button, Card, Empty, ErrorText, Field, inputClass } from '../components/ui'
import { AmendmentActions, DisputeAssistant } from '../components/SharedActions'
import { useApp } from '../context'
import { useData } from '../hooks'
import { genai } from '../lib/api'
import { DOC_LABELS, DOC_TYPES, toDocumentInput } from '../lib/format'
import RoleLayout from './RoleLayout'

export default function ExporterDashboard() {
  return (
    <RoleLayout role="EXPORTER">
      {(lc) => (
        <>
          <SubmitDocuments lc={lc} />
          <DisputeAssistant lc={lc} />
          <AmendmentActions lc={lc} role="EXPORTER" />
        </>
      )}
    </RoleLayout>
  )
}

/**
 * Present documents: either upload files (validated and pinned to IPFS by the
 * GenAI service) or use a synthetic sample's document set. Only CIDs and
 * SHA-256 hashes are registered on-chain.
 */
function SubmitDocuments({ lc }) {
  const { chain, run, busy } = useApp()
  const { data: samples } = useData(() => genai.samples(), [], 0)
  const [mode, setMode] = useState('sample')
  const [caseId, setCaseId] = useState('')
  const [files, setFiles] = useState({})
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  if (!['FUNDED', 'DISPUTED'].includes(lc.state)) return null
  const required = (lc.terms?.requiredDocuments || []).map((d) => DOC_TYPES[d.docType])
  const matching = (samples?.items || []).filter((s) => s.lc_number === lc.lc_id)

  const submit = () =>
    run(`submit documents ${lc.lc_id}`, async () => {
      setError(null)
      let entries
      if (mode === 'sample') {
        const id = caseId || matching[0]?.case_id
        if (!id) throw new Error('Choose a sample case')
        entries = (await genai.pinSample(id)).documents
      } else {
        const missing = required.filter((t) => !files[t])
        if (missing.length) throw new Error(`Missing: ${missing.map((t) => DOC_LABELS[t]).join(', ')}`)
        entries = []
        for (const type of Object.keys(files)) {
          const prefix = { commercial_invoice: 'INV', packing_list: 'PKL', bill_of_lading: 'BOL', certificate_of_origin: 'COO' }[type]
          entries.push(await genai.upload(files[type], `${lc.lc_id}-${prefix}`, type))
        }
      }
      return chain.write('EXPORTER', {
        functionName: 'submitDocuments',
        args: [lc.lc_id, entries.map(toDocumentInput), note || 'Documents presented under the LC'],
      })
    })

  return (
    <Card title={lc.state === 'DISPUTED' ? 'Resubmit corrected documents' : 'Present documents'}>
      <ErrorText>{error}</ErrorText>
      <div className="mb-3 flex gap-4 text-sm">
        <label className="flex items-center gap-1">
          <input type="radio" checked={mode === 'sample'} onChange={() => setMode('sample')} /> Synthetic sample set
        </label>
        <label className="flex items-center gap-1">
          <input type="radio" checked={mode === 'upload'} onChange={() => setMode('upload')} /> Upload files
        </label>
      </div>
      {mode === 'sample' && (
        <Field label="Sample document set">
          <select className={inputClass} value={caseId} onChange={(e) => setCaseId(e.target.value)}>
            {matching.length === 0 && <option value="">No sample matches {lc.lc_id}</option>}
            {matching.map((s) => (
              <option key={s.case_id} value={s.case_id}>
                {s.case_id} {s.synthetic_extension ? '(corrected resubmission)' : ''}
              </option>
            ))}
          </select>
        </Field>
      )}
      {mode === 'upload' && (
        <div className="space-y-2">
          {required.length === 0 && <Empty>No required documents listed.</Empty>}
          {required.map((type) => (
            <Field key={type} label={`${DOC_LABELS[type]} (PDF, PNG or JPEG ≤ 10 MB)`}>
              <input
                type="file"
                accept="application/pdf,image/png,image/jpeg"
                className="text-sm"
                onChange={(e) => setFiles({ ...files, [type]: e.target.files[0] })}
              />
            </Field>
          ))}
        </div>
      )}
      <div className="mt-3 flex items-end gap-2">
        <Field label="Note">
          <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Button busy={busy} onClick={submit}>
          Pin to IPFS and submit
        </Button>
      </div>
    </Card>
  )
}
