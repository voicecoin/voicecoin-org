// The real setup now that there is no public API: a production build of the site, pointed at
// the user's own gateway through the /node setting. Needs a regtest node + gateway with
// VC_ENABLE_REGTEST=1 and the site's origin in VC_ALLOWED_ORIGINS, e.g.
//   npm run build && npx vite preview --port 5191
//   OWN_GATEWAY=http://127.0.0.1:28787 SITE_URL=http://localhost:5191 npx playwright test register-own-node
// Fund (faucet) -> name_new -> 12 blocks -> name_firstupdate -> resolve; the name shows in the
// wallet's Names panel and in search; the user pays only network fees (plus the 0.01 VC that
// stays locked in the name output), nothing like a 10 VC registration fee.
import { expect, test, type Page } from '@playwright/test'

const GW = process.env.OWN_GATEWAY ?? 'http://127.0.0.1:28787'
const PASS = 'correct horse battery'
const go = (page: Page, path: string) => page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path)
const vc = (s: string) => Number(s.replace(/[^0-9.]/g, ''))

test.skip(!process.env.OWN_GATEWAY, 'needs OWN_GATEWAY (regtest node + gateway)')

test('register a name through your own node, set on /node', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const mine = (n: number) => page.request.post(`${GW}/api/regtest/mine`, { data: { blocks: n } })
  const label = 'own' + Date.now().toString(36)

  // Point the site at the local gateway
  await page.goto('/node')
  await page.getByTestId('gateway-url').fill(GW)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByTestId('net-pill')).toContainText('Regtest')

  // Wallet on the node's network
  await go(page, '/wallet')
  await expect(page.getByTestId('network')).toHaveValue('regtest')
  await page.getByTestId('saved').check()
  await page.getByTestId('pass').fill(PASS)
  await page.getByTestId('pass2').fill(PASS)
  await page.getByTestId('create').click()
  await expect(page.getByTestId('balance')).toHaveText('0 VC')
  await page.getByTestId('faucet').click()
  await expect(page.getByTestId('balance')).toHaveText('10 VC')

  // name_new
  await go(page, `/name/${label}.voice`)
  await page.getByTestId('reserve').click()
  await expect(page.getByTestId('review')).toContainText('Network fee')
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('name-status')).toHaveText('Reserved')
  await mine(12)
  // name_firstupdate
  await page.getByTestId('reveal').click()
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('name-status')).toHaveText('Registering')
  await mine(1)
  await expect(page.getByTestId('name-status')).toHaveText('Registered')
  await expect(page.getByText('You', { exact: true }).first()).toBeVisible()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true })

  // Resolve through the node
  const rec = await (await page.request.get(`${GW}/api/name/${encodeURIComponent(`dns:${label}.voice`)}`)).json()
  expect(rec.name).toBe(`dns:${label}.voice`)
  expect(rec.expired).toBe(false)

  // Wallet: Names panel, and only network fees were paid
  await go(page, '/wallet')
  await expect(page.getByTestId('wallet-names')).toContainText(`${label}.voice`)
  await expect(page.getByTestId('gateway-active')).toHaveText(GW)
  await expect(page.getByTestId('gateway-remote')).toHaveCount(0) // loopback: no warning
  await expect(page.getByTestId('fee-warning')).toHaveCount(0)
  const spendable = vc(await page.getByTestId('balance').innerText())
  const locked = vc(await page.getByTestId('locked').innerText())
  const fees = 10 - spendable - locked
  console.log(`after registration: spendable ${spendable} VC, locked in name ${locked} VC, fees paid ${fees.toFixed(8)} VC`)
  expect(locked).toBe(0.01)
  expect(fees).toBeGreaterThan(0)
  expect(fees).toBeLessThan(0.01) // network fees only: no 10 VC (or any) registration fee

  // Search shows it as taken
  await go(page, `/search?q=${label}`)
  await expect(page.getByTestId('availability')).toHaveText('Taken')
  await expect(page.getByTestId('search-result')).toContainText('Registered at block')

  expect(errors).toEqual([])
})
