// Drives one complete LC through all four dashboards, with real transactions,
// IPFS pinning and GenAI verification. Needs a stack where the case's LC does
// not exist yet and the chain clock is before its submission date
// (default TRN-029 / TC2600029, presented 2026-03-27).
import { expect, test } from '@playwright/test'

const CASE_ID = process.env.UI_CASE_ID || 'TRN-029'
const LC_ID = process.env.UI_LC_ID || 'TC2600029'
const SUBMISSION_DATE = process.env.UI_SUBMISSION_DATE || '2026-03-27'

const ROLES = {
  importer: 'Importer (applicant)',
  exporter: 'Exporter (beneficiary)',
  issuing: 'Issuing bank',
  advising: 'Advising bank',
}

async function asRole(page, role) {
  await page.getByRole('navigation', { name: 'Role' }).getByRole('button', { name: ROLES[role] }).click()
}

async function openLC(page) {
  const item = page.locator('aside li button', { hasText: LC_ID })
  await expect(item).toBeVisible()
  await item.click()
  await expect(page.locator('main h2', { hasText: LC_ID })).toBeVisible()
}

/** Click an action and wait for its success line in the activity log. */
async function act(page, buttonName, logText, timeout = 60_000) {
  await page.getByRole('button', { name: buttonName, exact: typeof buttonName === 'string' }).click()
  const entry = page.locator('li', { hasText: logText }).first()
  await expect(entry).toBeVisible({ timeout })
  await expect(entry).toContainText('✓')
}

async function expectState(page, state) {
  await expect(page.locator('main h2 + span', { hasText: state })).toBeVisible({ timeout: 30_000 })
}

test('LC lifecycle through the four role dashboards', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('TradeChain', { exact: true })).toBeVisible()

  // Importer applies for the LC from the sample's terms.
  await asRole(page, 'importer')
  await page.getByLabel('Synthetic sample case (terms only)').selectOption(CASE_ID)
  await expect(page.getByRole('button', { name: 'Create LC on-chain' })).toBeVisible()
  await act(page, 'Create LC on-chain', `create LC ${LC_ID}`)
  await openLC(page)
  await expectState(page, 'DRAFT')

  await asRole(page, 'issuing')
  await openLC(page)
  await act(page, 'Issue LC', `issue ${LC_ID}`)
  await expectState(page, 'ISSUED')

  await asRole(page, 'advising')
  await openLC(page)
  await act(page, 'Advise LC', `advise ${LC_ID}`)

  await asRole(page, 'importer')
  await openLC(page)
  await act(page, 'Approve token and fund', `fund ${LC_ID}`)
  await expectState(page, 'FUNDED')

  // Move the local chain clock to the sample's presentation date.
  await page.locator('header input[type=date]').fill(SUBMISSION_DATE)
  await act(page, 'Set date', 'advance chain clock')

  await asRole(page, 'exporter')
  await openLC(page)
  await act(page, 'Pin to IPFS and submit', `submit documents ${LC_ID}`)
  await expectState(page, 'DOCUMENTS_SUBMITTED')

  await asRole(page, 'advising')
  await openLC(page)
  await act(page, 'Attest presentation', `attest presentation ${LC_ID}`)

  await asRole(page, 'issuing')
  await openLC(page)
  await act(page, 'Begin review', `begin review ${LC_ID}`)
  await expectState(page, 'UNDER_REVIEW')
  await act(page, 'Run document verification', `verify ${LC_ID}`, 10 * 60_000)
  await expect(page.getByText('On-chain outcome')).toBeVisible({ timeout: 30_000 })
  await act(page, /Approve payout/, `approve ${LC_ID}`)
  await expectState(page, 'APPROVED')
  await act(page, 'Settle', `settle ${LC_ID}`)
  await expectState(page, 'SETTLED')

  // Hash-verified report with deterministic checks separated from the AI narrative.
  await page.getByRole('button', { name: 'Verification', exact: true }).click()
  await expect(page.getByText('SHA-256 matches the on-chain reportHash')).toBeVisible()
  await expect(page.getByText('Deterministic compliance checks (decide the outcome)')).toBeVisible()
  await expect(page.getByText(/AI assessment \(narrative only/)).toBeVisible()
  await expect(page.getByText('Explainable risk score (advisory)')).toBeVisible()

  await page.getByRole('button', { name: 'History', exact: true }).click()
  for (const action of ['create', 'issue', 'advise', 'fund', 'submit_documents', 'record_verification', 'approve', 'settle']) {
    await expect(page.locator('ol li span.font-mono', { hasText: new RegExp(`^${action}$`) })).toBeVisible()
  }
})
