import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ACTOR_DIRECTORY, authenticateActor, clearAuthSession, loadAuthSession } from '../src/lib/auth.js'
import {
  calculateMaxClaimUnits,
  decimalToUnits,
  formatUnits,
  getWorkflowNextStep,
  isActionRequiredForRole,
  isExpiringSoon,
  safeHref,
} from '../src/lib/format.js'
import { logger } from '../src/lib/logger.js'

// Minimal localStorage shim for Node unit tests
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  }
}

describe('TradeChain Frontend — Unit, Auth, Security & Scalability Tests', () => {
  it('converts decimal amounts and computes exact cent half-up max claim caps', () => {
    assert.equal(decimalToUnits('100000.00'), 100_000_000_000n)
    assert.equal(decimalToUnits('1201027.75'), 1_201_027_750_000n)
    assert.equal(calculateMaxClaimUnits(100_000_000_000n, 500), 105_000_000_000n)
    assert.equal(calculateMaxClaimUnits(1_201_027_750_000n, 200), 1_225_048_310_000n)
    assert.equal(formatUnits(1_225_048_310_000n, 'GBP'), 'GBP 1,225,048.31')
    assert.throws(() => decimalToUnits('12.345'))
    assert.throws(() => decimalToUnits('-50'))
  })

  it('authenticates all 4 actors and rejects invalid credentials', () => {
    clearAuthSession()
    assert.equal(loadAuthSession(), null)

    assert.throws(() => authenticateActor('IMPORTER', 'imp-atlas-01', 'wrong-pass'))
    assert.throws(() => authenticateActor('UNKNOWN', 'x', 'y'))

    for (const actor of Object.values(ACTOR_DIRECTORY)) {
      const session = authenticateActor(actor.role, actor.operatorId, actor.demoPasscode)
      assert.equal(session.role, actor.role)
      assert.equal(loadAuthSession()?.operatorId, actor.operatorId)
    }

    clearAuthSession()
    assert.equal(loadAuthSession(), null)
  })

  it('resolves workflow next steps and role action permissions (including DISPUTED resubmission)', () => {
    const now = 1_800_000_000
    const draft = { lc_id: 'LC-1', state: 'DRAFT', expiry_timestamp: now + 86400 * 10 }
    assert.equal(getWorkflowNextStep(draft, now).responsibleRole, 'ISSUING_BANK')
    assert.equal(isActionRequiredForRole(draft, 'ISSUING_BANK', now), true)
    assert.equal(isActionRequiredForRole(draft, 'EXPORTER', now), false)

    const disputed = { lc_id: 'LC-2', state: 'DISPUTED', expiry_timestamp: now + 86400 * 10 }
    assert.equal(getWorkflowNextStep(disputed, now).responsibleRole, 'EXPORTER')
    assert.equal(isActionRequiredForRole(disputed, 'EXPORTER', now), true)

    const expiring = { lc_id: 'LC-3', state: 'FUNDED', expiry_timestamp: now + 86400 * 3 }
    assert.equal(isExpiringSoon(expiring, now, 14), true)
  })

  it('SECURITY: blocks dangerous URI schemes and redacts secrets in structured logs', () => {
    assert.equal(safeHref('javascript:alert(1)'), '#')
    assert.equal(safeHref('data:text/html,<script>alert(1)</script>'), '#')
    assert.equal(safeHref('vbscript:msgbox(1)'), '#')
    assert.equal(safeHref('/genai/documents/Qm123'), '/genai/documents/Qm123')
    assert.equal(safeHref('https://example.com/report.json'), 'https://example.com/report.json')

    logger.clear()
    const entry = logger.info('SECURITY_TEST', 'Testing credential redaction', {
      lcId: 'LC-999',
      privateKey: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
      mnemonic: 'test test test junk',
      apiToken: 'secret-token',
    })
    assert.equal(entry.meta.lcId, 'LC-999')
    assert.equal(entry.meta.privateKey, '[REDACTED]')
    assert.equal(entry.meta.mnemonic, '[REDACTED]')
    assert.equal(entry.meta.apiToken, '[REDACTED]')
  })

  it('SCALABILITY: filters 2,000 LCs and bounds logger ring buffer to 200 entries quickly', () => {
    const start = performance.now()
    const now = 1_800_000_000
    const largePortfolio = Array.from({ length: 2000 }, (_, i) => ({
      lc_id: `TC-${10000 + i}`,
      state: ['DRAFT', 'ISSUED', 'FUNDED', 'UNDER_REVIEW', 'APPROVED', 'DISPUTED', 'SETTLED'][i % 7],
      currency: ['USD', 'EUR', 'GBP'][i % 3],
      amount_units: String((100_000 + i) * 1_000_000),
      expiry_timestamp: now + (i % 30) * 86400,
      advised: i % 2 === 0,
      current_verification_outcome: i % 3 === 0 ? 'PASS' : 'NONE',
    }))

    const actionItems = largePortfolio.filter((lc) => isActionRequiredForRole(lc, 'ISSUING_BANK', now))
    assert.ok(actionItems.length > 0)

    logger.clear()
    for (let i = 0; i < 1000; i++) {
      logger.info('SCALE', `Event ${i}`, { idx: i })
    }
    assert.equal(logger.getEntries().length, 200)

    const elapsedMs = performance.now() - start
    assert.ok(elapsedMs < 500, `Expected <500ms, got ${elapsedMs}ms`)
  })
})
