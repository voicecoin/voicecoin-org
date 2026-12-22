// End to end on regtest: create a wallet, fund it, register a .voice name with the
// two-step commit/reveal, set its payment address, renew it, send VC, lock and unlock.
import { expect, test, type Page } from '@playwright/test'

const PASS = 'correct horse battery'
const mine = (page: Page, blocks: number) => page.request.post('/api/regtest/mine', { data: { blocks } })
// In-app navigation: a full reload locks the wallet (its key lives only in memory).
const go = (page: Page, path: string) => page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path)

test('register a .voice name end to end', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const label = 'e2e' + Date.now().toString(36)

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('VoiceCoin')
  // Home is only: wallet download, mining, names, explorer. No ICO or token sale.
  await expect(page.getByTestId('home-actions').locator('.card')).toHaveCount(4)
  await expect(page.getByText(/\bICO\b|token sale|buy tokens|presale/i)).toHaveCount(0)
  await page.getByRole('link', { name: /How to mine/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Mining')

  // Wallet
  await page.goto('/wallet')
  await expect(page.getByTestId('words').locator('.word')).toHaveCount(24)
  await page.getByTestId('saved').check()
  await page.getByTestId('pass').fill(PASS)
  await page.getByTestId('pass2').fill(PASS)
  await page.getByTestId('create').click()
  await expect(page.getByTestId('balance')).toHaveText('0 VC')
  await page.getByTestId('faucet').click()
  await expect(page.getByTestId('balance')).toHaveText('10 VC')

  // Search
  await go(page, `/search?q=${label}`)
  await expect(page.getByTestId('availability')).toHaveText('Available')
  await page.getByTestId('search-result').click()

  // Step 1: reserve
  await page.getByTestId('reserve').click()
  await expect(page.getByTestId('review')).toContainText('Network fee')
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('name-status')).toHaveText('Reserved')
  await mine(page, 1)
  await expect(page.getByTestId('reveal-wait')).toContainText('more block')

  // Lock and unlock in the middle: the salt must survive (encrypted vault).
  await go(page, '/wallet')
  await page.getByTestId('lock').click()
  await page.getByTestId('unlock-pass').fill(PASS)
  await page.getByTestId('unlock').click()
  await expect(page.getByTestId('balance')).toBeVisible()

  // Step 2: reveal after 12 blocks
  await mine(page, 12)
  await go(page, `/name/${label}.voice`)
  await page.getByTestId('reveal').click()
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('name-status')).toHaveText('Registering')
  await mine(page, 1)
  await expect(page.getByTestId('name-status')).toHaveText('Registered')
  await expect(page.getByText('You', { exact: true }).first()).toBeVisible()
  await expect(page.getByTestId('expiry')).toContainText('block')

  // Records: payment address, then renew
  const addr = (await page.getByTestId('record-pay').textContent())!.trim()
  expect(addr).toMatch(/^vcrt1/)
  await page.getByTestId('renew').click()
  await page.getByTestId('confirm').click()
  await mine(page, 1)
  await expect(page.getByTestId('renew')).toBeVisible()

  // The name is in "My names" and the explorer
  await go(page, '/names')
  await expect(page.getByTestId('my-names')).toContainText(`${label}.voice`)
  await go(page, '/explorer')
  await expect(page.getByTestId('recent-names')).toContainText(`${label}.voice`)

  // Send VC to the name's payment address (our own) and see it in activity
  await go(page, '/wallet')
  await page.getByTestId('send-to').fill(addr)
  await page.getByTestId('send-amount').fill('1.5')
  await page.getByTestId('send-review').click()
  await page.getByTestId('send-confirm').click()
  await expect(page.getByText('Sent:')).toBeVisible()
  await expect(page.getByTestId('history')).toBeVisible()

  expect(errors).toEqual([])
})
