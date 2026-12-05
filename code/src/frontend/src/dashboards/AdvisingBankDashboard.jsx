import { Button, Card } from '../components/ui'
import { useApp } from '../context'
import RoleLayout from './RoleLayout'

export default function AdvisingBankDashboard() {
  return <RoleLayout role="ADVISING_BANK">{(lc) => <AdvisingActions lc={lc} />}</RoleLayout>
}

function AdvisingActions({ lc }) {
  const { chain, run, busy } = useApp()
  const canAdvise = lc.state === 'ISSUED' && !lc.advised
  const canAttest = lc.state === 'DOCUMENTS_SUBMITTED'
  return (
    <Card title="Advising bank actions">
      <div className="space-y-3 text-sm">
        <div>
          <p className="mb-1">Authenticate the issued LC and advise it to the beneficiary.</p>
          <Button
            busy={busy}
            disabled={!canAdvise}
            onClick={() =>
              run(`advise ${lc.lc_id}`, () =>
                chain.write('ADVISING_BANK', {
                  functionName: 'adviseLC',
                  args: [lc.lc_id, 'LC authenticated and advised to beneficiary'],
                }),
              )
            }
          >
            {lc.advised ? 'Advised ✓' : 'Advise LC'}
          </Button>
        </div>
        <div>
          <p className="mb-1">
            Attest receipt of the exporter's presentation (submission v{lc.current_submission_version || '—'}) and forward it to
            the issuing bank.
          </p>
          <Button
            busy={busy}
            disabled={!canAttest}
            onClick={() =>
              run(`attest presentation ${lc.lc_id}`, () =>
                chain.write('ADVISING_BANK', {
                  functionName: 'attestDocumentPresentation',
                  args: [lc.lc_id, lc.current_submission_version, 'Presentation received and forwarded'],
                }),
              )
            }
          >
            Attest presentation
          </Button>
        </div>
      </div>
    </Card>
  )
}
