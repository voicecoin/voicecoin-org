import { defineConfig } from '@playwright/test'

// CSP check: the production build under `vite preview`, which serves the same security headers
// as vercel.json. Run with: npm run e2e:csp (builds first). No node or gateway needed.
const PORT = Number(process.env.CSP_PORT ?? 5192)
export default defineConfig({
  testDir: 'tests/e2e-csp',
  testMatch: 'csp.spec.ts',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1360, height: 900 } },
  workers: 1,
  webServer: { command: `npx vite preview --port ${PORT} --strictPort`, url: `http://localhost:${PORT}/`, reuseExistingServer: false, timeout: 60_000 },
})
