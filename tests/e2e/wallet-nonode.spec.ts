// Web wallet with NO node (the normal case on voicecoin.org: there is no public API).
// Run against a production build: npm run build && npx vite preview --port 5191, then
// SITE_URL=http://localhost:5191 npx playwright test wallet-nonode
// Create -> address -> sign -> verify (also on /verify) -> lock -> unlock -> network switch.
import { expect, test } from '@playwright/test'

const PASS = 'correct horse battery'

test('wallet works without a node: create, address, sign, verify, unlock', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const apiCalls: string[] = []
  page.on('request', (r) => { if (r.url().includes('/api/')) apiCalls.push(r.url()) })

  await page.goto('/wallet')
  await expect(page.getByTestId('no-node')).toHaveCount(0) // the wallet page is not gated
  await expect(page.getByTestId('network')).toHaveValue('main')

  // Create
  await expect(page.getByTestId('words').locator('.word')).toHaveCount(24)
  await page.getByTestId('saved').check()
  await page.getByTestId('pass').fill(PASS)
  await page.getByTestId('pass2').fill(PASS)
  await page.getByTestId('create').click()

  // Address, balance needs a node
  const addr = (await page.getByTestId('receive-address').innerText()).trim()
  expect(addr).toMatch(/^vc1[02-9ac-hj-np-z]+$/)
  await expect(page.getByTestId('balance-needs-node')).toBeVisible()

  // Sign and verify in the wallet page. The signer shown is the receive key's P2PKH ('v...')
  // address, the only type voicecoind verifymessage accepts (regression: it used to be vc1...).
  const signer = (await page.getByTestId('sign-address').innerText()).trim()
  expect(signer).toMatch(/^v[1-9A-HJ-NP-Za-km-z]{25,34}$/)
  await page.getByTestId('sign-message').fill('I hold this address')
  await page.getByTestId('sign').click()
  const sig = (await page.getByTestId('signature').innerText()).trim()
  expect(sig).toMatch(/^[A-Za-z0-9+/]{86}[A-Za-z0-9+/=]{2}$/)
  await page.getByTestId('lock').scrollIntoViewIfNeeded()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true })

  // Verify on /verify (in-app navigation keeps the wallet unlocked)
  await page.getByRole('link', { name: 'Verify a signature' }).first().click()
  await page.getByTestId('verify-address').fill(signer)
  await page.getByTestId('verify-text').fill('I hold this address')
  await page.getByTestId('verify-signature').fill(sig)
  await page.getByTestId('verify').click()
  await expect(page.getByTestId('verify-result')).toHaveText(`Valid: signed by ${signer}.`)
  // Same key: the bech32 receive address still verifies here (old web signatures keep working).
  await page.getByTestId('verify-address').fill(addr)
  await page.getByTestId('verify').click()
  await expect(page.getByTestId('verify-result')).toHaveText(`Valid: signed by ${addr}.`)
  await page.getByTestId('verify-text').fill('I hold this address!')
  await page.getByTestId('verify').click()
  await expect(page.getByTestId('verify-result')).toContainText('Not valid')
  if (process.env.SHOT_VERIFY) await page.screenshot({ path: process.env.SHOT_VERIFY, fullPage: true })

  // Lock, unlock: same address
  await page.goto('/wallet')
  await page.getByTestId('unlock-pass').fill(PASS)
  await page.getByTestId('unlock').click()
  await expect(page.getByTestId('receive-address')).toHaveText(addr)

  // Another network has its own (empty) wallet slot and its own address format
  await page.getByTestId('lock').click()
  await page.getByTestId('network').selectOption('test')
  await expect(page.getByTestId('words').locator('.word')).toHaveCount(24)
  await page.getByTestId('network').selectOption('main')
  await expect(page.getByTestId('unlock-pass')).toBeVisible()

  expect(await page.locator('body').innerText()).not.toMatch(/Offline/)
  expect(errors).toEqual([])
  expect(apiCalls).toEqual([]) // nothing went to any gateway
})
