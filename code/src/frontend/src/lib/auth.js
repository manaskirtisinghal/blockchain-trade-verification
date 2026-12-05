// Actor authentication directory for TradeChain UI (local demo credentials).
// Note: Smart contract RBAC and backend checks remain the source of truth;
// UI authentication binds the operator session to an actor identity and logs sign-in/out.
import { logger } from './logger.js'

export const ACTOR_DIRECTORY = {
  IMPORTER: {
    role: 'IMPORTER',
    label: 'Importer (Applicant)',
    institution: 'Atlas Medical Supplies Ltd.',
    operatorId: 'imp-atlas-01',
    demoPasscode: 'atlas2026',
  },
  EXPORTER: {
    role: 'EXPORTER',
    label: 'Exporter (Beneficiary)',
    institution: 'Sakura Diagnostics K.K.',
    operatorId: 'exp-sakura-01',
    demoPasscode: 'sakura2026',
  },
  ISSUING_BANK: {
    role: 'ISSUING_BANK',
    label: 'Issuing Bank',
    institution: 'Meridian Trade Bank N.A.',
    operatorId: 'bank-meridian-01',
    demoPasscode: 'meridian2026',
  },
  ADVISING_BANK: {
    role: 'ADVISING_BANK',
    label: 'Advising Bank',
    institution: 'Continental Commerce Bank plc',
    operatorId: 'adv-continental-01',
    demoPasscode: 'continental2026',
  },
}

const SESSION_KEY = 'tradechain.auth.session'

export function loadAuthSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed?.role || !ACTOR_DIRECTORY[parsed.role]) return null
    return parsed
  } catch {
    return null
  }
}

export function authenticateActor(role, operatorId, passcode) {
  const actor = ACTOR_DIRECTORY[role]
  if (!actor) {
    logger.warn('AUTH', 'Sign-in rejected: unknown role', { role })
    throw new Error('Unknown actor role selected.')
  }
  const cleanOp = String(operatorId || '').trim()
  const cleanPass = String(passcode || '').trim()
  if (cleanOp !== actor.operatorId || cleanPass !== actor.demoPasscode) {
    logger.warn('AUTH', 'Sign-in rejected: invalid operator credentials', { role, operatorId: cleanOp })
    throw new Error('Invalid Operator ID or Passcode for the selected actor.')
  }
  const session = {
    role: actor.role,
    label: actor.label,
    institution: actor.institution,
    operatorId: actor.operatorId,
    authenticatedAt: new Date().toISOString(),
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  localStorage.setItem('tradechain.role', actor.role)
  logger.info('AUTH', `Actor authenticated: ${actor.role}`, {
    institution: actor.institution,
    operatorId: actor.operatorId,
  })
  return session
}

export function clearAuthSession() {
  const prev = loadAuthSession()
  localStorage.removeItem(SESSION_KEY)
  logger.info('AUTH', 'Actor signed out', { role: prev?.role || 'unknown' })
}
