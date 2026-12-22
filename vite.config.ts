import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dev: /api goes to the gateway (server/gateway.mjs). Production: build with
// VITE_VC_GATEWAY=https://api.voicecoin.org or serve /api from the same host.
const gateway = process.env.VC_GATEWAY ?? 'http://127.0.0.1:8788'

export default defineConfig({
  plugins: [react()],
  build: { target: 'es2022' },
  server: { host: '127.0.0.1', port: Number(process.env.PORT ?? 5180), proxy: { '/api': gateway } },
  preview: { port: 5181, proxy: { '/api': gateway } },
})
