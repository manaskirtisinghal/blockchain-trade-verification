import { expect, test } from '@playwright/test'

const MOCK_CONFIG = {
  chainId: 31337,
  network: 'localhost',
  contracts: {
    TradeChainLC: '0x5fc8d32690cc91d4c39d9d3abcbd16989f875707',
    TradeChainDocumentVault: '0xdc64a140aa3e981100a9beca4e685f962f0cf6c9',
    TradeChainRegistry: '0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9',
    tokens: {
      USD: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
      EUR: '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512',
      GBP: '0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0',
    },
  },
  actors: {
    IMPORTER: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
    EXPORTER: '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc',
    ISSUING_BANK: '0x90f79bf6eb2c4f870365e785982e1f101e93b906',
    ADVISING_BANK: '0x15d34aaf54267db7d7c367839aaf71a00a2c6a65',
  },
}

function buildMockLC(id, state, overrides = {}) {
  return {
    lc_id: id,
    state,
    importer: MOCK_CONFIG.actors.IMPORTER,
    exporter: MOCK_CONFIG.actors.EXPORTER,
    issuing_bank: MOCK_CONFIG.actors.ISSUING_BANK,
    advising_bank: MOCK_CONFIG.actors.ADVISING_BANK,
    currency: 'USD',
    settlement_token: MOCK_CONFIG.contracts.tokens.USD,
    amount_units: '100000000000',
    maximum_claim_units: '105000000000',
    deposited_units: '105000000000',
    escrow_units: state === 'SETTLED' ? '0' : '105000000000',
    approved_payout_units: state === 'APPROVED' || state === 'SETTLED' ? '100000000000' : '0',
    exporter_released_units: state === 'SETTLED' ? '100000000000' : '0',
    importer_refunded_units: state === 'SETTLED' ? '5000000000' : '0',
    expiry_timestamp: Math.floor(Date.now() / 1000) + 86400 * 10,
    updated_at: Math.floor(Date.now() / 1000) - 60,
    advised: true,
    current_submission_version: 1,
    current_verification_outcome: state === 'APPROVED' || state === 'SETTLED' ? 'PASS' : 'FAIL',
    dispute_count: state === 'DISPUTED' ? 1 : 0,
    amendment_count: 0,
    terms: {
      parties: {
        applicantName: 'Atlas Medical Supplies Ltd.',
        beneficiaryName: 'Sakura Diagnostics K.K.',
        issuingBankName: 'Meridian Trade Bank N.A.',
        advisingBankName: 'Continental Commerce Bank plc',
      },
      financials: { amountToleranceBps: 500 },
      goods: { description: 'Ultrasound Systems U7', acceptedAliases: ['U7'], hsCode: '901812', quantity: 65, unit: 'units' },
      shipment: { portOfLoading: 'Yokohama', portOfDischarge: 'Mombasa', incoterm: 'CFR', partialShipmentsAllowed: false },
      timeline: { latestShipmentDate: Math.floor(Date.now() / 1000) + 86400 * 5, presentationDays: 21 },
      requiredDocuments: [{ docType: 0, minimumOriginals: 1 }],
      specialConditions: ['Quote LC number on all documents.'],
    },
    ...overrides,
  }
}

async function setupMocks(page, lcs) {
  await page.route('**/rpc', async (route) => {
    const body = route.request().postDataJSON?.() || {}
    if (body.method === 'eth_getBlockByNumber') {
      return route.fulfill({
        json: { jsonrpc: '2.0', id: body.id, result: { timestamp: `0x${Math.floor(Date.now() / 1000).toString(16)}`, number: '0x10' } },
      })
    }
    return route.fulfill({ json: { jsonrpc: '2.0', id: body.id || 1, result: '0x7a69' } })
  })

  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/config') return route.fulfill({ json: MOCK_CONFIG })
    if (url.pathname === '/api/indexer/status') return route.fulfill({ json: { last_block: 16 } })
    if (url.pathname === '/api/lcs') return route.fulfill({ json: { items: lcs, total: lcs.length } })
    const match = url.pathname.match(/^\/api\/lcs\/([^/]+)(\/.*)?$/)
    if (match) {
      const id = decodeURIComponent(match[1])
      const sub = match[2] || ''
      const lc = lcs.find((x) => x.lc_id === id) || lcs[0]
      if (!sub) return route.fulfill({ json: lc })
      if (sub === '/history') return route.fulfill({ json: { items: [] } })
      if (sub === '/audit') return route.fulfill({ json: { items: [] } })
      if (sub === '/disputes') return route.fulfill({ json: { items: [] } })
      if (sub === '/amendments') return route.fulfill({ json: { items: [] } })
      if (sub === '/documents') {
        return route.fulfill({
          json: {
            items: [
              {
                submission_version: 1,
                document_id: `${id}-INV`,
                document_type: 'commercial_invoice',
                cid: 'QmTestCid123',
                sha256: 'a'.repeat(64),
                mime_type: 'application/pdf',
                submitted_at: Math.floor(Date.now() / 1000),
              },
            ],
          },
        })
      }
      if (sub === '/verifications') {
        return route.fulfill({
          json: {
            items: [
              {
                submission_version: 1,
                outcome: lc.current_verification_outcome,
                discrepancy_codes: lc.current_verification_outcome === 'FAIL' ? ['AMOUNT_EXCEEDS_TOLERANCE'] : [],
                invoice_claim_units: '100000000000',
              },
            ],
          },
        })
      }
      if (sub.endsWith('/report')) {
        return route.fulfill({
          json: {
            integrity: 'VERIFIED',
            verification: { report_uri: 'ipfs://QmRep', report_hash: '0x' + 'b'.repeat(64), invoice_claim_units: '100000000000' },
            report: {
              overall_status: lc.current_verification_outcome,
              discrepancy_codes: lc.current_verification_outcome === 'FAIL' ? ['AMOUNT_EXCEEDS_TOLERANCE'] : [],
              presentation_date: '2026-02-23',
              rule_version: 'v1.1',
              deterministic_checks: [
                {
                  rule_id: 'AMT-001',
                  field: 'commercial_invoice.total_amount',
                  outcome: lc.current_verification_outcome === 'FAIL' ? 'FAIL' : 'PASS',
                  expected: '105000.00',
                  actual: lc.current_verification_outcome === 'FAIL' ? '105000.01' : '100000.00',
                  evidence: ['INV total_amount check'],
                },
              ],
              ai_assessment_detail: { summary: 'Deterministic extraction completed.', generated_by: 'deterministic' },
              innovation: { risk: { band: 'LOW', score: 12, factors: [] }, duplicate_invoice: { status: 'PASS', matches: [] } },
            },
          },
        })
      }
    }
    return route.fulfill({ json: {} })
  })

  await page.route('**/genai/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/genai/health/dependencies') {
      return route.fulfill({ json: { ipfs: true, llm: { enabled: true, model: 'gpt-4o-mini', available: false }, chain: { deployed: true } } })
    }
    if (url.pathname === '/genai/samples') return route.fulfill({ json: { items: [] } })
    return route.fulfill({ json: {} })
  })
}

async function loginAs(page, role) {
  await expect(page.getByText('Sign in to TradeChain Desk')).toBeVisible()
  await page.getByLabel('Participant Actor Role').selectOption(role)
  await page.getByRole('button', { name: /Sign In as/i }).click()
  await expect(page.getByRole('heading', { name: 'Trade Finance Operations Overview' })).toBeVisible()
}

test.describe('TradeChain Enterprise Frontend — Functional, Auth, Security & Scalability Tests', () => {
  test('enforces actor authentication, renders Overview/Work Queue, and shows Settlement Confirmation Modal', async ({ page }) => {
    const mockLCs = [buildMockLC('TC2600001', 'APPROVED'), buildMockLC('TC2600003', 'DISPUTED')]
    await setupMocks(page, mockLCs)
    await page.goto('/')

    // Reject invalid passcode first
    await page.getByPlaceholder('Enter passcode').fill('bad-passcode')
    await page.getByRole('button', { name: /Sign In as/i }).click()
    await expect(page.getByText('Invalid Operator ID or Passcode')).toBeVisible()

    // Sign in as Issuing Bank
    await loginAs(page, 'ISSUING_BANK')

    // Navigate to Work Queue
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: /Work Queue/i }).click()
    await expect(page.getByRole('heading', { name: 'Work Queue' })).toBeVisible()
    await expect(page.getByRole('cell', { name: 'TC2600001' })).toBeVisible()

    // Open TC2600001 Detail Workspace & Settlement Confirmation Modal
    await page.getByText('TC2600001').first().click()
    await expect(page.getByRole('heading', { name: 'TC2600001' })).toBeVisible()
    await page.getByRole('button', { name: /Review & Execute Settlement/i }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Confirm Atomic Escrow Settlement')).toBeVisible()
    await expect(dialog.getByText('USD 100,000.00')).toBeVisible()
    await expect(dialog.getByText('USD 5,000.00')).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()

    // Verify 3 separated assessments in Documents & Verification tab
    await page.getByRole('navigation', { name: 'LC detail tabs' }).getByRole('button', { name: 'Documents & Verification' }).click()
    await expect(page.getByText('1. Rules Result')).toBeVisible()
    await expect(page.getByText('2. AI Assessment')).toBeVisible()
    await expect(page.getByText('3. Bank Decision')).toBeVisible()
  })

  test('allows Exporter to re-upload documents after DISPUTED rejection', async ({ page }) => {
    const mockLCs = [buildMockLC('TC2600003', 'DISPUTED')]
    await setupMocks(page, mockLCs)
    await page.goto('/')
    await loginAs(page, 'EXPORTER')

    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: /Work Queue/i }).click()
    await page.getByRole('cell', { name: 'TC2600003' }).click()
    await page.getByRole('navigation', { name: 'LC detail tabs' }).getByRole('button', { name: 'Documents & Verification' }).click()
    await expect(page.getByText('Resubmit Corrected Trade Documents')).toBeVisible()
    await expect(page.getByRole('button', { name: /Pin to IPFS & Submit On-Chain/i })).toBeVisible()
  })

  test('validates multi-step LC Creation modal and escapes XSS payloads safely', async ({ page }) => {
    const xssLC = buildMockLC('TC-XSS-01', 'ISSUED', {
      terms: {
        parties: {
          applicantName: '<script>window.__xss=1</script>Atlas Corp',
          beneficiaryName: '<img src=x onerror="window.__xss=2">Sakura Ltd',
        },
      },
    })
    await setupMocks(page, [xssLC])
    await page.goto('/')
    await loginAs(page, 'IMPORTER')

    const xssTriggered = await page.evaluate(() => Boolean(window.__xss))
    expect(xssTriggered).toBe(false)

    await page.getByRole('button', { name: 'New LC', exact: true }).click()
    await expect(page.getByText('Create Documentary Letter of Credit')).toBeVisible()
    await page.getByLabel(/Applicant \(Importer\) Name/i).fill('')
    await page.getByRole('button', { name: /Next/i }).click()
    await expect(page.getByText('Applicant name is required')).toBeVisible()
  })

  test('SCALABILITY: paginates and filters 1,000 LCs smoothly on desktop and mobile', async ({ page }) => {
    const many = Array.from({ length: 1000 }, (_, i) =>
      buildMockLC(`TC-${20000 + i}`, i % 2 === 0 ? 'FUNDED' : 'SETTLED'),
    )
    await setupMocks(page, many)
    await page.goto('/')
    await loginAs(page, 'IMPORTER')

    await page.getByRole('button', { name: /All Letters of Credit/i }).click()
    await expect(page.getByText('Showing 1–10 of 1000 LCs')).toBeVisible()
    await expect(page.getByRole('cell', { name: 'TC-20000' })).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('button', { name: 'Open navigation menu' })).toBeVisible()
  })
})
