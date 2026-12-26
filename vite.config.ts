import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

// Dev: /api goes to a local gateway (server/gateway.mjs). Production builds ship with no API
// endpoint: there is no public Voicecoin API; users point the page at their own gateway (/node).
const gateway = process.env.VC_GATEWAY ?? 'http://127.0.0.1:8788'

// Production security headers (CSP etc.) live in vercel.json only; `vite preview` serves the same
// ones so the e2e tests run the built site under the real policy. Not on the dev server: Vite's
// dev client and React refresh need inline scripts.
type VercelHeaders = { headers?: { source: string; headers: { key: string; value: string }[] }[] }
const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as VercelHeaders
export const securityHeaders: Record<string, string> = Object.fromEntries(
  (vercel.headers?.find((h) => h.source === '/(.*)')?.headers ?? []).map((h) => [h.key, h.value]),
)

export default defineConfig({
  plugins: [react()],
  build: { target: 'es2022' },
  server: { host: '127.0.0.1', port: Number(process.env.PORT ?? 5180), proxy: { '/api': gateway } },
  preview: { port: 5181, proxy: { '/api': gateway }, headers: securityHeaders },
})
