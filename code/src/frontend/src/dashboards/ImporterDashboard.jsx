import { useState } from 'react'
import { getAddress } from 'viem'
import { Button, Card, Empty, ErrorText, Field, KeyValue, inputClass } from '../components/ui'
import { AmendmentActions, ExpireAction } from '../components/SharedActions'
import { useApp } from '../context'
import { useData } from '../hooks'
import { genai } from '../lib/api'
import { tokenAbi } from '../lib/chain'
import { formatUnits, toCreateParams } from '../lib/format'
import RoleLayout from './RoleLayout'

export default function ImporterDashboard() {
  return (
    <RoleLayout role="IMPORTER" sidebar={<CreateLC />}>
      {(lc, chainTime) => (
        <>
          <FundLC lc={lc} />
          <AmendmentActions lc={lc} role="IMPORTER" />
          <ExpireAction lc={lc} role="IMPORTER" chainTime={chainTime} />
        </>
      )}
    </RoleLayout>
  )
}

/** Apply for an LC using the terms of a synthetic sample case. */
function CreateLC() {
  const { chain, run, busy } = useApp()
  const { data: samples, error } = useData(() => genai.samples(), [], 0)
  const [caseId, setCaseId] = useState('')
  const [preview, setPreview] = useState(null)
  const options = (samples?.items || []).filter((s) => !s.synthetic_extension)
  const choose = async (id) => {
    setCaseId(id)
    setPreview(null)
    if (id) setPreview(await genai.sample(id).catch((e) => ({ error: e.message })))
  }
  const create = () =>
    run(`create LC ${preview.create_lc_params.lcId}`, async () => {
      if (await chain.read('lcExists', [preview.create_lc_params.lcId])) {
        throw new Error(`LC ${preview.create_lc_params.lcId} already exists on-chain`)
      }
      return chain.write('IMPORTER', {
        functionName: 'createLC',
        args: [toCreateParams(preview.create_lc_params), `Importer applies for LC (synthetic case ${caseId})`],
      })
    })
  const lc = preview?.lc
  return (
    <Card title="Apply for a letter of credit">
      <ErrorText>{error || preview?.error}</ErrorText>
      <Field label="Synthetic sample case (terms only)">
        <select className={inputClass} value={caseId} onChange={(e) => choose(e.target.value)}>
          <option value="">Choose…</option>
          {options.map((s) => (
            <option key={s.case_id} value={s.case_id}>
              {s.case_id} · {s.lc_number} · {s.scenario || ''}
            </option>
          ))}
        </select>
      </Field>
      {lc && (
        <div className="mt-3 space-y-2">
          <KeyValue
            rows={[
              ['LC number', lc.lc_number],
              ['Amount', `${lc.currency} ${lc.amount} (±${lc.amount_tolerance_pct}%)`],
              ['Goods', lc.goods.description],
              ['Beneficiary', lc.beneficiary.name],
              ['Latest shipment', lc.latest_shipment_date],
              ['Expiry', lc.expiry_date],
            ]}
          />
          <Button busy={busy} onClick={create}>
            Create LC on-chain
          </Button>
        </div>
      )}
      {!lc && !error && <Empty className="mt-2">Pick a case to load its LC terms.</Empty>}
    </Card>
  )
}

/** Approve the settlement token and lock the maximum claim in escrow. */
function FundLC({ lc }) {
  const { chain, run, busy } = useApp()
  if (lc.state !== 'ISSUED') return null
  const amount = BigInt(lc.maximum_claim_units)
  const fund = () =>
    run(`fund ${lc.lc_id}`, async () => {
      const token = getAddress(lc.settlement_token)
      const account = chain.account('IMPORTER').address
      const allowance = await chain.read('allowance', [account, chain.lcAddress], { address: token, abi: tokenAbi })
      if (allowance < amount) {
        await chain.write('IMPORTER', { address: token, abi: tokenAbi, functionName: 'approve', args: [chain.lcAddress, amount] })
      }
      return chain.write('IMPORTER', {
        functionName: 'fundLC',
        args: [lc.lc_id, amount, 'Escrow locked at maximum claim capacity'],
      })
    })
  return (
    <Card title="Fund escrow">
      <p className="mb-2 text-sm">
        Lock {formatUnits(amount, lc.currency)} (LC amount plus tolerance) in the contract. The exporter can only be paid
        from this escrow after a passing verification and issuing-bank approval.
      </p>
      {!lc.advised && <p className="mb-2 text-xs text-amber-800">Waiting for the advising bank to advise the LC.</p>}
      <Button busy={busy} onClick={fund}>
        Approve token and fund
      </Button>
    </Card>
  )
}
