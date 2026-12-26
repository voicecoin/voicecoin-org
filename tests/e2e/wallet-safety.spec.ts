// Wallet safety follow-ups, against a production build with the gateway mocked (no node):
//   npm run build && npx vite preview --port 5191
//   SITE_URL=http://localhost:5191 npx playwright test wallet-safety
//  - risk notes ("Test coins have no value", official sites) on the DEFAULT network
//  - the sign panel refuses "Voicecoin voiceprint ..." (would be a usable attestation)
//  - immature block rewards are shown apart and not counted as spendable balance
import { expect, test, type Page } from '@playwright/test'
import { bech32 } from '@scure/base'

const PASS = 'correct horse battery'
const GW = 'http://127.0.0.1:18799'
const NOTE = 'Test coins have no value. Official sites: www.voicecoin.org and www.voiceweb.org only.'

async function create(page: Page) {
  await page.getByTestId('saved').check()
  await page.getByTestId('pass').fill(PASS)
  await page.getByTestId('pass2').fill(PASS)
  await page.getByTestId('create').click()
  await expect(page.getByTestId('receive-address')).toBeVisible()
}

test('risk notes show on the default network: create, home, download', async ({ page }) => {
  await page.goto('/wallet')
  await expect(page.getByTestId('network')).toHaveValue('main') // the default network
  await expect(page.getByTestId('risk-note')).toContainText(NOTE)
  await create(page)
  await expect(page.getByTestId('network')).toHaveCount(0) // home has no selector; still the default
  await expect(page.getByTestId('risk-note-home')).toContainText(NOTE)
  await page.goto('/download')
  await expect(page.getByTestId('download-risk')).toContainText(NOTE)
})

test('sign panel refuses voiceprint attestation text, signs ordinary text', async ({ page }) => {
  await page.goto('/wallet')
  await create(page)
  for (const msg of ['Voicecoin voiceprint v2 alice.voice', ' \uFEFF\u200BVOICECOIN\u00A0voiceprint', '\uFF36\uFF4F\uFF49\uFF43\uFF45\uFF43\uFF4F\uFF49\uFF4E voiceprint']) {
    await page.getByTestId('sign-message').fill(msg)
    await expect(page.getByTestId('sign-reserved')).toBeVisible()
    await expect(page.getByTestId('sign')).toBeDisabled()
    await expect(page.getByTestId('signature')).toHaveCount(0)
  }
  for (const msg of ['Voicecoin', 'I hold this address']) {
    await page.getByTestId('sign-message').fill(msg)
    await expect(page.getByTestId('sign-reserved')).toHaveCount(0)
    await page.getByTestId('sign').click()
    await expect(page.getByTestId('signature')).toHaveText(/^[A-Za-z0-9+/]{86}[A-Za-z0-9+/=]{2}$/)
  }
})

test('immature block reward is shown apart, not in the spendable balance', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  let tip = 200
  let mine = '' // receive script (hex) once known
  await page.route(`${GW}/api/**`, (route) => {
    const p = new URL(route.request().url()).pathname.replace(/^\/api/, '')
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) })
    if (p === '/tip') return json({ chain: 'main', height: tip, hash: '00'.repeat(32) })
    if (p.startsWith('/fee/')) return json({ rate: '100' })
    if (mine && p === `/script/${mine}/history`) return json([{ txid: 'cb'.repeat(32), height: 195 }, { txid: 'aa'.repeat(32), height: 50 }])
    if (mine && p === `/script/${mine}/utxos`) return json([
      { txid: 'cb'.repeat(32), vout: 0, value: '5000000000', script: mine, height: 195, coinbase: true }, // 6 conf: immature
      { txid: 'aa'.repeat(32), vout: 0, value: '150000000', script: mine, height: 50, coinbase: true }, // 151 conf: mature
    ])
    if (p.startsWith('/script/')) return json([])
    if (p.startsWith('/tx/')) return json({ error: 'not found' }, 404)
    if (p.startsWith('/name/')) return json({ error: 'not found' }, 404)
    return json({})
  })
  await page.addInitScript((gw) => localStorage.setItem('voicecoin-gateway/v1', gw), GW)
  await page.goto('/wallet')
  await create(page)
  const addr = (await page.getByTestId('receive-address').innerText()).trim()
  const { words } = bech32.decode(addr as `${string}1${string}`)
  mine = '0014' + Buffer.from(bech32.fromWords(words.slice(1))).toString('hex')
  tip = 201 // next poll sees a new block and re-syncs
  await expect(page.getByTestId('balance')).toHaveText(/^1\.5 VC$/)
  await expect(page.getByTestId('immature')).toContainText('50 VC')
  await expect(page.getByTestId('immature')).toContainText('immature')
  await expect(page.getByTestId('immature')).toContainText('spendable here at 100 confirmations; Voicecoin Qt shows them at 101')
  expect(errors).toEqual([])
})
