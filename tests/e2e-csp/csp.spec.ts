// The built site under the production CSP (vercel.json, served by `vite preview`):
// every page loads with zero CSP violations, the wallet still creates, signs, verifies and
// unlocks, a loopback gateway is still reachable, and the policy really blocks what it should.
// Run: npm run e2e:csp
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const PASS = 'correct horse battery'
const vercel = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
const CSP: string = vercel.headers[0].headers.find((h: { key: string }) => h.key === 'Content-Security-Policy').value

type Violation = { directive: string; blocked: string }
async function watch(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: { directive: string; blocked: string }[] }
    w.__csp = []
    document.addEventListener('securitypolicyviolation', (e) => w.__csp.push({ directive: e.violatedDirective, blocked: e.blockedURI }))
  })
  const console: string[] = []
  page.on('console', (m) => { if (/Content.Security.Policy|Refused to/i.test(m.text())) console.push(m.text()) })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  return {
    violations: () => page.evaluate(() => (window as unknown as { __csp: Violation[] }).__csp),
    console, errors,
  }
}

const PAGES = ['/', '/name/alice', '/wallet', '/voiceid', '/verify', '/node', '/explorer', '/download', '/mining']

for (const path of PAGES) {
  test(`CSP: ${path} loads with 0 violations`, async ({ page }) => {
    const w = await watch(page)
    const res = await page.goto(path)
    expect(res?.headers()['content-security-policy']).toBe(CSP)
    expect(res?.headers()['x-content-type-options']).toBe('nosniff')
    expect(res?.headers()['x-frame-options']).toBe('DENY')
    await expect(page.locator('#root')).not.toBeEmpty()
    await page.waitForLoadState('networkidle')
    expect(await w.violations()).toEqual([])
    expect(w.console).toEqual([])
    expect(w.errors).toEqual([])
  })
}

test('CSP: wallet create, sign, verify, lock and unlock still work', async ({ page }) => {
  const w = await watch(page)
  await page.goto('/wallet')
  await expect(page.getByTestId('words').locator('.word')).toHaveCount(24)
  await page.getByTestId('saved').check()
  await page.getByTestId('pass').fill(PASS)
  await page.getByTestId('pass2').fill(PASS)
  await page.getByTestId('create').click()
  const addr = (await page.getByTestId('receive-address').innerText()).trim()
  expect(addr).toMatch(/^vc1[02-9ac-hj-np-z]+$/)
  await expect(page.getByTestId('qr').first()).toBeVisible() // SVG QR renders under style-src 'self'

  await page.getByTestId('sign-message').fill('CSP check')
  await page.getByTestId('sign').click()
  const sig = (await page.getByTestId('signature').innerText()).trim()
  expect(sig).toMatch(/^[A-Za-z0-9+/]{86}[A-Za-z0-9+/=]{2}$/)

  await page.getByRole('link', { name: 'Verify a signature' }).first().click()
  await page.getByTestId('verify-address').fill(addr)
  await page.getByTestId('verify-text').fill('CSP check')
  await page.getByTestId('verify-signature').fill(sig)
  await page.getByTestId('verify').click()
  await expect(page.getByTestId('verify-result')).toHaveText(`Valid: signed by ${addr}.`)

  await page.goto('/wallet') // full reload: the vault is locked, unlock from localStorage
  await page.getByTestId('unlock-pass').fill(PASS)
  await page.getByTestId('unlock').click()
  await expect(page.getByTestId('receive-address')).toHaveText(addr)
  expect(await w.violations()).toEqual([])
  expect(w.console).toEqual([])
  expect(w.errors).toEqual([])
})

test.describe('CSP: user-chosen gateway', () => {
  let server: Server
  let port = 0
  const hits: string[] = []
  test.beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(req.url ?? '')
      res.writeHead(503, { 'access-control-allow-origin': '*', 'content-type': 'application/json' })
      res.end('{"error":"stub"}')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    port = (server.address() as AddressInfo).port
  })
  test.afterAll(() => new Promise<void>((r) => server.close(() => r())))

  test('a loopback gateway (http://127.0.0.1:port) is reachable: no violation, the request arrives', async ({ page }) => {
    const w = await watch(page)
    await page.addInitScript((url) => localStorage.setItem('voicecoin-gateway/v1', url), `http://127.0.0.1:${port}`)
    await page.goto('/name/alice')
    await expect.poll(() => hits.length).toBeGreaterThan(0)
    await page.waitForLoadState('networkidle')
    expect(await w.violations()).toEqual([])
  })

  test('a plain-http LAN gateway is blocked by connect-src (the policy is enforced)', async ({ page }) => {
    const w = await watch(page)
    await page.addInitScript(() => localStorage.setItem('voicecoin-gateway/v1', 'http://10.255.255.1:8787'))
    await page.goto('/name/alice')
    await expect.poll(async () => (await w.violations()).map((v) => v.directive)).toContain('connect-src')
  })

  test('an injected inline script is refused (script-src has no unsafe-inline)', async ({ page }) => {
    const w = await watch(page)
    await page.goto('/')
    await page.evaluate(() => {
      const s = document.createElement('script')
      s.textContent = 'window.__inline = 1'
      document.head.append(s)
    })
    await expect.poll(async () => (await w.violations()).map((v) => v.directive)).toContain('script-src-elem')
    expect(await page.evaluate(() => (window as unknown as { __inline?: number }).__inline)).toBeUndefined()
  })
})

// Review overlay (PR #23): the static website under /site/ shares the origin with /wallet.
for (const path of ['/site/', '/site/docs.html', '/site/voiceid.html', '/site/voiceid.html?name=alice.voice']) {
  test(`CSP site: ${path} loads with 0 violations`, async ({ page }) => {
    const w = await watch(page)
    const res = await page.goto(path)
    expect(res?.status()).toBe(200)
    expect(res?.headers()['content-security-policy']).toBe(CSP)
    await expect(page.locator('header')).toBeVisible()
    if (path.includes('name=')) await expect(page.locator('#result code').first()).toContainText('alice.voice')
    await page.waitForLoadState('networkidle')
    expect(await w.violations()).toEqual([])
    expect(w.console).toEqual([])
    expect(w.errors).toEqual([])
  })
}
test('CSP site: XSS probe in ?name= is escaped', async ({ page }) => {
  const w = await watch(page)
  await page.goto('/site/voiceid.html?name=' + encodeURIComponent('<img src=x onerror=window.__x=1>'))
  await page.waitForLoadState('networkidle')
  expect(await page.locator('#result img').count()).toBe(0)
  expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined()
  expect(w.errors).toEqual([])
})
