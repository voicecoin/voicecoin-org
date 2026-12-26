// End to end on regtest, along the key path a visitor takes from the home page:
// web wallet -> get VC -> find a name -> reserve -> 12 blocks -> register -> explorer.
// Also: unlock from a name page returns to it, renew, My names, send VC.
// There is no public API: like a real visitor, the test points the site at its own node on /node.
//   npm run build && npx vite preview --port 5191
//   OWN_GATEWAY=http://127.0.0.1:28787 SITE_URL=http://localhost:5191 npx playwright test register
// (gateway with VC_ENABLE_REGTEST=1 and the site's origin in VC_ALLOWED_ORIGINS)
import { expect, test, type Page } from '@playwright/test'

const GW = process.env.OWN_GATEWAY ?? 'http://127.0.0.1:28787'
const PASS = 'correct horse battery'
const mine = (page: Page, blocks: number) => page.request.post(`${GW}/api/regtest/mine`, { data: { blocks } })
// In-app navigation: a full reload locks the wallet (its key lives only in memory).
const go = (page: Page, path: string) => page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path)

test.skip(!process.env.OWN_GATEWAY, 'needs OWN_GATEWAY (regtest node + gateway)')

test('register a .voice name end to end', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const label = 'e2e' + Date.now().toString(36)

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Voicecoin')
  // Getting started: wallet, coins, name, explorer. No ICO or token sale anywhere.
  await expect(page.getByTestId('home-actions').locator('li')).toHaveCount(4)
  await expect(page.getByText(/\bICO\b|token sale|buy tokens|presale/i)).toHaveCount(0)
  // Brand: "Voicecoin", never "VoiceCoin" (capital C).
  expect(await page.locator('body').innerText()).not.toMatch(/VoiceCoin|VOICECOIN/)
  expect(await page.title()).not.toMatch(/VoiceCoin/)
  await page.getByRole('link', { name: 'How to mine' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Mining')
  await page.goBack()

  // Point the site at the local node, then back to the home page
  await page.goto('/node')
  await page.getByTestId('gateway-url').fill(GW)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByTestId('net-pill')).toContainText('Regtest')
  await go(page, '/')

  // 01 Get a wallet (from the home page)
  await page.getByRole('link', { name: 'Web wallet' }).first().click()
  await expect(page.getByTestId('network')).toHaveValue('regtest')
  await expect(page.getByTestId('words').locator('.word')).toHaveCount(24)
  await page.getByTestId('saved').check()
  await page.getByTestId('pass').fill(PASS)
  await page.getByTestId('pass2').fill(PASS)
  await page.getByTestId('create').click()
  await expect(page.getByTestId('balance')).toHaveText('0 VC')
  await expect(page.getByTestId('next-step')).toContainText('get some VC')
  // 02 Get some VC
  await page.getByTestId('faucet').click()
  await expect(page.getByTestId('balance')).toHaveText('10 VC')

  // 03 Register a name: the wallet points to the next step
  await page.getByTestId('next-register').click()
  await page.getByLabel('Name', { exact: true }).fill(label)
  await page.getByRole('button', { name: 'Search' }).last().click()
  await expect(page.getByTestId('availability')).toHaveText('Available')
  await page.getByTestId('search-result').click()

  // Step 1: reserve
  await page.getByTestId('reserve').click()
  await expect(page.getByTestId('review')).toContainText('Network fee')
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('name-status')).toHaveText('Reserved')
  await mine(page, 1)
  await expect(page.getByTestId('reveal-wait')).toContainText('more block')

  // Lock in the middle, then unlock from the name page: the salt must survive (encrypted
  // vault) and the unlock must come back to the name.
  await go(page, '/wallet')
  await page.getByTestId('lock').click()
  await mine(page, 12)
  await go(page, `/name/${label}.voice`)
  await page.getByTestId('need-wallet').click()
  await page.getByTestId('unlock-pass').fill(PASS)
  await page.getByTestId('unlock').click()
  await expect(page).toHaveURL(new RegExp(`/name/${label}\\.voice$`))

  // Step 2: reveal after 12 blocks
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
  // 04 See it on the chain
  await go(page, '/explorer')
  await expect(page.getByTestId('recent-names')).toContainText(`${label}.voice`)
  await page.getByTestId('recent-names').getByText(label).click()
  await expect(page.getByTestId('name-status')).toHaveText('Registered')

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
