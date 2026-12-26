// Phone layout (iPhone 13 viewport, 390x844): no hero speech bubble and no sideways scroll.
// Runs against any build: SITE_URL=http://localhost:5191 npx playwright test mobile
import { devices, expect, test } from '@playwright/test'

test.use({ ...devices['iPhone 13'], defaultBrowserType: undefined } as never)

for (const path of ['/', '/wallet', '/download', '/node', '/verify']) {
  test(`phone ${path}: no bubble, no horizontal overflow`, async ({ page }) => {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    if (path === '/') await expect(page.locator('.vc-bubble')).toBeHidden()
    // Compare with the device width, not innerWidth: on a phone (isMobile) the browser widens the
    // layout viewport to fit too-wide content, so innerWidth grows with scrollWidth.
    const vw = page.viewportSize()!.width
    const sw = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(sw, `scrollWidth ${sw} > viewport ${vw}`).toBeLessThanOrEqual(vw)
    if (path === '/' && process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: false })
  })
}

// Wallet home after creating a wallet: the long receive address / payment URI under the QR
// must wrap instead of widening the page (was 445px on a 390px phone).
test('phone /wallet home (wallet created): no horizontal overflow', async ({ page }) => {
  const GW = 'http://127.0.0.1:18799'
  await page.route(`${GW}/api/**`, (route) => {
    const p = new URL(route.request().url()).pathname.replace(/^\/api/, '')
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) })
    if (p === '/tip') return json({ chain: 'main', height: 100, hash: '00'.repeat(32) })
    if (p.startsWith('/script/')) return json([])
    if (p.startsWith('/fee/')) return json({ rate: '100' })
    if (p.startsWith('/name/')) return json({ error: 'not found' }, 404)
    return json({})
  })
  await page.addInitScript((gw) => localStorage.setItem('voicecoin-gateway/v1', gw), GW)
  await page.goto('/wallet')
  await page.getByTestId('saved').check()
  await page.getByTestId('pass').fill('correct horse battery')
  await page.getByTestId('pass2').fill('correct horse battery')
  await page.getByTestId('create').click()
  await expect(page.getByTestId('receive-address')).toBeVisible()
  await page.getByTestId('receive-amount').fill('1.25')
  await expect(page.getByTestId('receive-uri')).toBeVisible()
  await page.waitForLoadState('networkidle')
  // Compare with the device width, not innerWidth: on a phone (isMobile) the browser widens the
  // layout viewport to fit too-wide content, so innerWidth grows with scrollWidth.
  const vw = page.viewportSize()!.width
  const sw = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(sw, `scrollWidth ${sw} > viewport ${vw}`).toBeLessThanOrEqual(vw)
})
