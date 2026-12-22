import { defineConfig } from '@playwright/test'

// Needs a regtest node, the gateway (npm run gateway) and the dev server (npm run dev).
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  use: { baseURL: process.env.SITE_URL ?? 'http://localhost:5180', viewport: { width: 1360, height: 900 } },
  workers: 1,
})
