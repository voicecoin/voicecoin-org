import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dev: /api goes to a local gateway (server/gateway.mjs). Production builds ship with no API
// endpoint: there is no public Voicecoin API; users point the page at their own gateway (/node).
const gateway = process.env.VC_GATEWAY ?? 'http://127.0.0.1:8788'

export default defineConfig({
  plugins: [react()],
  build: { target: 'es2022' },
  server: { host: '127.0.0.1', port: Number(process.env.PORT ?? 5180), proxy: { '/api': gateway } },
  preview: { port: 5181, proxy: { '/api': gateway } },
})
