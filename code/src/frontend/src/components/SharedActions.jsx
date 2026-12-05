import { useState } from 'react'
import { useApp } from '../context'
import { genai, indexer } from '../lib/api'
import { useData } from '../hooks'
import { logger } from '../lib/logger'
import { Button, Card, Empty, ErrorText, Field, inputClass } from './ui'

const AMENDABLE = ['ISSUED', 'FUNDED', 'DISPUTED']

/** Propose / consent / (issuing bank) execute non-amount, non-expiry amendments. */
export function AmendmentActions({ lc, role }) {
  const { chain, run, busy } = useApp()
  const { data } = useData(() => indexer.amendments(lc.lc_id), [lc.lc_id])
  const [form, setForm] = useState(null)
  if (!AMENDABLE.includes(lc.state)) return null
  const t = lc.terms || {}
  const start = () =>
    setForm({
      rationale: '',
      latestShipment: new Date(Number(t.timeline?.latestShipmentDate || 0) * 1000).toISOString().slice(0, 10),
      presentationDays: t.timeline?.presentationDays ?? 21,
      goods: t.goods?.description || '',
      alias: '',
      pol: t.shipment?.portOfLoading || '',
      pod: t.shipment?.portOfDischarge || '',
      partial: !!t.shipment?.partialShipmentsAllowed,
    })
  const propose = () =>
    run(`propose amendment ${lc.lc_id}`, () => {
      logger.info(role, `Proposing LC amendment for ${lc.lc_id}`, { rationale: form.rationale })
      return chain.write(role, {
        functionName: 'proposeAmendment',
        args: [
          lc.lc_id,
          {
            newLatestShipmentDate: BigInt(Date.parse(`${form.latestShipment}T00:00:00Z`) / 1000),
            newPresentationDays: Number(form.presentationDays),
            newGoodsDescription: form.goods,
            newAcceptedAlias: form.alias,
            newPortOfLoading: form.pol,
            newPortOfDischarge: form.pod,
            newPartialShipmentsAllowed: form.partial,
            rationale: form.rationale || 'Amendment proposed',
          },
        ],
      })
    }).then((r) => r && setForm(null))
  const pending = (data?.items || []).filter((a) => !a.executed)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  return (
    <Card title="Amendments (consent of importer and exporter, executed by issuing bank)">
      {pending.length === 0 && <Empty>No pending amendments.</Empty>}
      <ul className="mb-3 space-y-2">
        {pending.map((a) => {
          const mine = role === 'IMPORTER' ? a.importer_consented : role === 'EXPORTER' ? a.exporter_consented : null
          return (
            <li key={a.amendment_id} className="flex flex-wrap items-center gap-2 text-sm">
              <span>
                #{a.amendment_id} {a.rationale} (importer {a.importer_consented ? '✓' : '…'}, exporter{' '}
                {a.exporter_consented ? '✓' : '…'})
              </span>
              {(role === 'IMPORTER' || role === 'EXPORTER') && !mine && (
                <Button
                  variant="secondary"
                  busy={busy}
                  onClick={() =>
                    run(`consent amendment #${a.amendment_id}`, () => {
                      logger.info(role, `Consenting to amendment #${a.amendment_id} on ${lc.lc_id}`)
                      return chain.write(role, { functionName: 'consentAmendment', args: [lc.lc_id, a.amendment_id] })
                    })
                  }
                >
                  Consent
                </Button>
              )}
              {role === 'ISSUING_BANK' && (
                <Button
                  variant="secondary"
                  busy={busy}
                  disabled={!(a.importer_consented && a.exporter_consented)}
                  onClick={() =>
                    run(`execute amendment #${a.amendment_id}`, () =>
                      chain.write(role, {
                        functionName: 'executeAmendment',
                        args: [lc.lc_id, a.amendment_id, 'Both parties consented'],
                      }),
                    )
                  }
                >
                  Execute
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      {!form && (
        <Button variant="secondary" onClick={start}>
          Propose amendment…
        </Button>
      )}
      {form && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Latest shipment date">
            <input type="date" className={inputClass} value={form.latestShipment} onChange={set('latestShipment')} />
          </Field>
          <Field label="Presentation days">
            <input type="number" min="1" className={inputClass} value={form.presentationDays} onChange={set('presentationDays')} />
          </Field>
          <Field label="Goods description">
            <input className={inputClass} value={form.goods} onChange={set('goods')} />
          </Field>
          <Field label="Add accepted alias (optional)">
            <input className={inputClass} value={form.alias} onChange={set('alias')} />
          </Field>
          <Field label="Port of loading">
            <input className={inputClass} value={form.pol} onChange={set('pol')} />
          </Field>
          <Field label="Port of discharge">
            <input className={inputClass} value={form.pod} onChange={set('pod')} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.partial} onChange={set('partial')} /> Partial shipments allowed
          </label>
          <Field label="Rationale">
            <input className={inputClass} value={form.rationale} onChange={set('rationale')} />
          </Field>
          <div className="flex gap-2">
            <Button busy={busy} onClick={propose}>
              Propose on-chain
            </Button>
            <Button variant="secondary" onClick={() => setForm(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Card>
  )
}

/** Policy-based dispute resolution options with an optional, labelled AI plan. */
export function DisputeAssistant({ lc }) {
  const [state, setState] = useState({ data: null, error: null, loading: false })
  const version = lc.current_submission_version
  if (!version || !['DISPUTED', 'UNDER_REVIEW'].includes(lc.state)) return null
  const load = async () => {
    setState({ data: null, error: null, loading: true })
    try {
      setState({ data: await genai.disputeAssist(lc.lc_id, version), error: null, loading: false })
    } catch (e) {
      setState({ data: null, error: e.message, loading: false })
    }
  }
  const d = state.data
  return (
    <Card
      title="AI-assisted dispute resolution"
      actions={
        <Button variant="secondary" busy={state.loading} onClick={load}>
          {d ? 'Refresh' : 'Get resolution options'}
        </Button>
      }
    >
      <ErrorText>{state.error}</ErrorText>
      {state.loading && <Empty>Fetching the hash-verified report and asking the local model (can take a minute)…</Empty>}
      {d && (
        <div className="space-y-2 text-sm">
          <p>
            Recommended path: <b>{d.recommended_path}</b>
          </p>
          <ul className="space-y-2">
            {d.options.map((o) => (
              <li key={o.discrepancy_code} className="rounded bg-slate-50 p-2">
                <span className="font-mono text-xs font-semibold">{o.discrepancy_code}</span> → <b>{o.path}</b> by{' '}
                {o.responsible_party} ({o.target})
                <p>{o.guidance}</p>
                {o.suggested_value && <p className="text-xs">Suggested value: {JSON.stringify(o.suggested_value)}</p>}
                <p className="text-xs text-slate-600">On-chain steps: {o.onchain_steps.join(' → ')}</p>
              </li>
            ))}
          </ul>
          {d.ai_plan ? (
            <div className="rounded border border-sky-200 bg-sky-50 p-2">
              <p className="text-xs font-semibold text-sky-900">
                AI plan ({d.ai_plan.model}, confidence {d.ai_plan.confidence}) — advisory narrative only
              </p>
              <p>{d.ai_plan.plan}</p>
              <ol className="list-decimal pl-5 text-xs">
                {d.ai_plan.steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            </div>
          ) : (
            <p className="text-xs text-slate-500">AI plan unavailable{d.fallback_reason ? `: ${d.fallback_reason}` : ''}; options above are policy-based.</p>
          )}
        </div>
      )}
    </Card>
  )
}

/** Importer or issuing bank may expire an LC after its expiry time (refunds escrow). */
export function ExpireAction({ lc, role, chainTime }) {
  const { chain, run, busy } = useApp()
  if (['SETTLED', 'EXPIRED'].includes(lc.state)) return null
  const expired = chainTime && chainTime > Number(lc.expiry_timestamp)
  return (
    <Card title="Expiry">
      <p className="mb-2 text-sm text-slate-600">
        {expired
          ? 'The LC has passed its expiry time. Expiring it refunds any escrow to the importer.'
          : 'Available after the expiry time (use the demo clock to move the local chain forward).'}
      </p>
      <Button
        variant="danger"
        busy={busy}
        disabled={!expired}
        onClick={() =>
          run(`expire ${lc.lc_id}`, () =>
            chain.write(role, { functionName: 'expireLC', args: [lc.lc_id, 'LC expired without compliant settlement'] }),
          )
        }
      >
        Expire LC and refund
      </Button>
    </Card>
  )
}
