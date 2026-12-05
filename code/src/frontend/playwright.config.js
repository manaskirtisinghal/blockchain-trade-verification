import { defineConfig } from '@playwright/test'

// UI end-to-end tests against a running stack (chain, indexer, GenAI, IPFS)
// served through the Vite dev server or the nginx frontend container.
// Uses an installed browser channel (msedge/chrome) — no browser download.
export default defineConfig({
  testDir: './e2e',
  timeout: 15 * 60 * 1000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.UI_URL || 'http://127.0.0.1:5173',
    channel: process.env.PW_CHANNEL || 'msedge',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  outputDir: process.env.PW_OUTPUT_DIR || 'test-results',
})
