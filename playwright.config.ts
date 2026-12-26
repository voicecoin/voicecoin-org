import { defineConfig } from '@playwright/test'

// `npm run e2e` runs each spec against the server it was written for:
//  - project "dev":   register.spec.ts on the dev server (DEV_URL), /api proxied to a local
//                     regtest gateway (VC_GATEWAY, default :8788). Needs the node + gateway (README).
//  - project "build": every other spec on a production build (SITE_URL, vite preview): no API
//                     endpoint, like voicecoin.org. register-own-node and voiceprint also need
//                     OWN_GATEWAY (a regtest gateway that allows SITE_URL's origin) and skip without it.
// Local URLs are started for you (or reused if already up); the preview server builds first.
// One project: `npx playwright test --project build`; one spec: `npx playwright test qr`.
const DEV_URL = process.env.DEV_URL ?? 'http://localhost:5180'
const SITE_URL = process.env.SITE_URL ?? 'http://localhost:5191'

const local = (url: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url.replace(/\/$/, ''))
const port = (url: string) => new URL(url).port || '80'

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  use: { viewport: { width: 1360, height: 900 } },
  workers: 1,
  projects: [
    { name: 'dev', testMatch: /\/register\.spec\.ts$/, use: { baseURL: DEV_URL } },
    { name: 'build', testIgnore: /\/register\.spec\.ts$/, use: { baseURL: SITE_URL } },
  ],
  webServer: [
    ...(local(DEV_URL) ? [{ command: `npx vite --port ${port(DEV_URL)} --strictPort`, url: DEV_URL, reuseExistingServer: true, timeout: 120_000 }] : []),
    ...(local(SITE_URL) ? [{ command: `npm run build && npx vite preview --port ${port(SITE_URL)} --strictPort`, url: SITE_URL, reuseExistingServer: true, timeout: 300_000 }] : []),
  ],
})
