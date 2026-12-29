// QR codes in the web wallet: Receive shows a voicecoin: QR (amount optional); Send scans one
// from a picture and fills address + amount. The node gateway is mocked with page.route, so
// this runs against a production build with no node:
//   npm run build && npx vite preview --port 5191
//   SITE_URL=http://localhost:5191 npx playwright test qr
import { expect, test } from '@playwright/test'

const PASS = 'correct horse battery'
const GW = 'http://127.0.0.1:18799'

test('receive shows a QR; send scans it and fills address and amount', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route(`${GW}/api/**`, (route) => {
    const p = new URL(route.request().url()).pathname.replace(/^\/api/, '')
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) })
    if (p === '/tip') return json({ chain: 'main', height: 100, hash: '00'.repeat(32) })
    if (p.startsWith('/script/')) return json([])
    if (p.startsWith('/fee/')) return json({ rate: '100' })
    if (p.startsWith('/name/')) return route.fulfill({ status: 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error":"not found"}' })
    return json({})
  })
  await page.addInitScript((gw) => localStorage.setItem('voicecoin-gateway/v1', gw), GW)

  await page.goto('/wallet')
  await page.getByTestId('saved').check()
  await page.getByTestId('pass').fill(PASS)
  await page.getByTestId('pass2').fill(PASS)
  await page.getByTestId('create').click()

  // Receive: QR of the bare address, then with a requested amount
  const addr = (await page.getByTestId('receive-address').innerText()).trim()
  expect(addr).toMatch(/^vc1[02-9ac-hj-np-z]+$/)
  await expect(page.getByTestId('qr')).toHaveAttribute('data-qr-text', `voicecoin:${addr}`)
  await page.getByTestId('receive-amount').fill('1.25')
  await expect(page.getByTestId('receive-uri')).toHaveText(`voicecoin:${addr}?amount=1.25`)
  await expect(page.getByTestId('qr')).toHaveAttribute('data-qr-text', `voicecoin:${addr}?amount=1.25`)
  // Picture of the QR code as another phone would see it (scrolled clear of the sticky header)
  await page.evaluate(() => window.scrollTo(0, 0))
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: false })
  const png = await page.getByTestId('qr').screenshot()

  // Send: scan the picture -> address and amount filled, address validated
  await page.getByTestId('scan-open').click()
  await page.getByTestId('scan-file').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: png })
  await expect(page.getByTestId('send-to')).toHaveValue(addr)
  await expect(page.getByTestId('send-amount')).toHaveValue('1.25')
  await expect(page.getByTestId('send-to-error')).toHaveCount(0)
  await expect(page.getByTestId('send-review')).toBeEnabled()

  // A typed wrong address is flagged
  await page.getByTestId('send-to').fill('vc1notanaddress')
  await expect(page.getByTestId('send-to-error')).toBeVisible()
  await expect(page.getByTestId('send-review')).toBeDisabled()
  expect(errors).toEqual([])
})
