import { defineConfig } from '@playwright/test'

// Run against a production preview (npm run build && npx vite preview --port 5191, SITE_URL=http://localhost:5191).
// Chain specs skip unless OWN_GATEWAY points at a regtest gateway (VC_ENABLE_REGTEST=1); see each spec.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  use: { baseURL: process.env.SITE_URL ?? 'http://localhost:5180', viewport: { width: 1360, height: 900 } },
  workers: 1,
})
