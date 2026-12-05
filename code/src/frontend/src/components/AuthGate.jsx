import { useState } from 'react'
import { KeyRound, Landmark, Lock, ShieldCheck, UserCheck } from 'lucide-react'
import { ACTOR_DIRECTORY, authenticateActor } from '../lib/auth'
import { shortAddress } from '../lib/format'
import { Button, ErrorText, Field, inputClass, selectClass } from './ui'

export default function AuthGate({ config, onAuthenticated }) {
  const [role, setRole] = useState('IMPORTER')
  const [operatorId, setOperatorId] = useState(ACTOR_DIRECTORY.IMPORTER.operatorId)
  const [passcode, setPasscode] = useState(ACTOR_DIRECTORY.IMPORTER.demoPasscode)
  const [error, setError] = useState(null)

  const handleRoleChange = (nextRole) => {
    setRole(nextRole)
    const entry = ACTOR_DIRECTORY[nextRole]
    setOperatorId(entry.operatorId)
    setPasscode(entry.demoPasscode)
    setError(null)
  }

  const submit = (e) => {
    e.preventDefault()
    setError(null)
    try {
      const session = authenticateActor(role, operatorId, passcode)
      onAuthenticated(session)
    } catch (err) {
      setError(err.message)
    }
  }

  const quickLogin = (targetRole) => {
    const entry = ACTOR_DIRECTORY[targetRole]
    const session = authenticateActor(targetRole, entry.operatorId, entry.demoPasscode)
    onAuthenticated(session)
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#081526] px-4 py-10 text-slate-900">
      <div className="mx-auto w-full max-w-4xl overflow-hidden rounded-2xl border border-white/10 bg-white shadow-2xl lg:grid lg:grid-cols-12">
        {/* Left Brand Panel */}
        <div className="flex flex-col justify-between bg-[#0B1F3A] p-8 text-slate-200 lg:col-span-5">
          <div>
            <div className="inline-flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white">
                <Landmark className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight text-white">TradeChain</h1>
                <p className="text-xs text-slate-400">Institutional Documentary Credits</p>
              </div>
            </div>
            <h2 className="mt-8 text-xl font-semibold text-white">Actor Authentication</h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Sign in as one of the four trade-finance participants. Smart contract RBAC on chain #{config?.chainId || 31337} enforces all permissions on-chain.
            </p>
          </div>

          <div className="mt-8 space-y-2 border-t border-white/10 pt-5 text-xs">
            <p className="font-semibold text-slate-300">Quick Demo Sign-In (Hardhat Accounts)</p>
            <div className="grid grid-cols-1 gap-1.5">
              {Object.values(ACTOR_DIRECTORY).map((a) => (
                <button
                  key={a.role}
                  type="button"
                  onClick={() => quickLogin(a.role)}
                  className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-left transition-colors hover:bg-white/15"
                >
                  <div>
                    <span className="block font-semibold text-white">{a.label}</span>
                    <span className="block text-[11px] text-slate-400">{a.institution}</span>
                  </div>
                  <span className="font-mono text-[11px] text-blue-300">
                    {shortAddress(config?.actors?.[a.role])}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right Sign-In Form */}
        <div className="p-8 lg:col-span-7">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
            <ShieldCheck className="h-4 w-4" /> Role-Bound Operator Session
          </div>
          <h3 className="mt-1 text-lg font-semibold text-slate-900">Sign in to TradeChain Desk</h3>
          <p className="mt-1 text-xs text-slate-500">
            Select your participant role and verify your operator credentials.
          </p>

          <form onSubmit={submit} className="mt-6 space-y-4">
            <ErrorText>{error}</ErrorText>

            <Field label="Participant Actor Role" required>
              <select
                aria-label="Participant Actor Role"
                className={`${selectClass} w-full`}
                value={role}
                onChange={(e) => handleRoleChange(e.target.value)}
              >
                {Object.values(ACTOR_DIRECTORY).map((a) => (
                  <option key={a.role} value={a.role}>
                    {a.label} — {a.institution}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Operator ID" required>
              <div className="relative">
                <UserCheck className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  className={`${inputClass} pl-9`}
                  value={operatorId}
                  onChange={(e) => setOperatorId(e.target.value)}
                  placeholder="Enter operator ID"
                />
              </div>
            </Field>

            <Field label="Passcode" required>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="password"
                  className={`${inputClass} pl-9`}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter passcode"
                />
              </div>
            </Field>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              <div className="flex items-center justify-between">
                <span>Assigned EVM Wallet:</span>
                <span className="font-mono font-semibold text-slate-900">
                  {config?.actors?.[role] || '—'}
                </span>
              </div>
            </div>

            <Button type="submit" size="lg" className="w-full">
              <Lock className="h-4 w-4" /> Sign In as {ACTOR_DIRECTORY[role].label}
            </Button>
          </form>
        </div>
      </div>
    </div>
  )
}
