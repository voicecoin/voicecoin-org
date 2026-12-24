import { defineConfig } from 'vitest/config'

// Unit tests only; the browser end-to-end tests in tests/e2e run with Playwright (npm run e2e).
export default defineConfig({ test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' } })
