// Publish a voiceprint from the web wallet, the way a holder does it on voicecoin.org with
// their own node (set on /node). Same setup as register-own-node.spec.ts:
//   npm run build && npx vite preview --port 5191
//   OWN_GATEWAY=http://127.0.0.1:28787 SITE_URL=http://localhost:5191 npx playwright test voiceprint
// Register a name -> upload a template -> consent (4 ticks + own voice) -> reserve vi:<hash>
// -> 12 blocks -> publish -> show it on the name -> the browser attributes it to the holder.
import { expect, test, type Page } from '@playwright/test'

const GW = process.env.OWN_GATEWAY ?? 'http://127.0.0.1:28787'
const PASS = 'correct horse battery'
const go = (page: Page, path: string) => page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path)

// A valid ECAPA-192 int8 template (same shape as the wallet's test fixture), made unique per run.
function template(seed: number): Buffer {
  const t = Buffer.alloc(192)
  for (let i = 0; i < 192; i++) t.writeInt8(((i * 37 + seed * 11) % 254) - 126, i)
  t.writeInt8(127, 0)
  return t
}

test.skip(!process.env.OWN_GATEWAY, 'needs OWN_GATEWAY (regtest node + gateway)')

test('publish a voiceprint and show it on your name', async ({ page, browser }) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const mine = (n: number) => page.request.post(`${GW}/api/regtest/mine`, { data: { blocks: n } })
  const label = 'vp' + Date.now().toString(36)
  const domain = `${label}.voice`

  await page.goto('/node')
  await page.getByTestId('gateway-url').fill(GW)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByTestId('net-pill')).toContainText('Regtest')

  await go(page, '/wallet')
  await page.getByTestId('saved').check()
  await page.getByTestId('pass').fill(PASS)
  await page.getByTestId('pass2').fill(PASS)
  await page.getByTestId('create').click()
  await page.getByTestId('faucet').click()
  await expect(page.getByTestId('balance')).toHaveText('10 VC')

  // A name to publish under
  await go(page, `/name/${domain}`)
  await page.getByTestId('reserve').click()
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('name-status')).toHaveText('Reserved')
  await mine(12)
  await page.getByTestId('reveal').click()
  await page.getByTestId('confirm').click()
  await mine(1)
  await expect(page.getByTestId('name-status')).toHaveText('Registered')
  await expect(page.getByTestId('vp-record')).toHaveCount(0) // nothing linked yet

  // Step 1: template + consent + reserve
  const panel = page.getByTestId('vp-panel')
  await panel.getByTestId('vp-start').click()
  await panel.getByTestId('vp-file').setInputFiles({ name: 'voice.tpl', mimeType: 'application/octet-stream', buffer: Buffer.from([1, 2, 3]) })
  await expect(panel.getByRole('alert')).toBeVisible() // a bad file is refused
  await panel.getByTestId('vp-file').setInputFiles({ name: 'voice.tpl', mimeType: 'application/octet-stream', buffer: Buffer.concat([template(1), template(2)]) })
  await expect(panel.getByRole('alert')).toContainText('exactly 192 bytes') // fp16-sized 384 B too, by size
  await panel.getByTestId('vp-file').setInputFiles({ name: 'voice.tpl', mimeType: 'application/octet-stream', buffer: template(Date.now() % 997) })
  await expect(panel.getByTestId('vp-reserve')).toBeDisabled()
  for (let i = 0; i < 4; i++) await panel.getByTestId(`vp-ack-${i}`).check()
  await expect(panel.getByTestId('vp-reserve')).toBeDisabled() // still needs "whose voice"
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, '-consent.png'), fullPage: true })
  await panel.getByTestId('vp-self').check()
  // Cancel on the review clears the chosen file: Reserve needs a new one
  await panel.getByTestId('vp-reserve').click()
  await expect(panel.getByTestId('review')).toBeVisible()
  await panel.getByTestId('review').getByRole('button', { name: 'Cancel' }).click()
  await expect(panel.getByTestId('vp-file-ok')).toHaveCount(0)
  await expect(panel.getByTestId('vp-reserve')).toBeDisabled()
  await panel.getByTestId('vp-file').setInputFiles({ name: 'voice.tpl', mimeType: 'application/octet-stream', buffer: template(Date.now() % 997) })
  await expect(panel.getByTestId('vp-file-ok')).toBeVisible()
  await panel.getByTestId('vp-reserve').click()
  await page.getByTestId('confirm').click()
  await expect(panel.getByTestId('vp-pending')).toBeVisible()
  await mine(1)
  await expect(panel.getByTestId('vp-wait')).toContainText('more block')

  // Step 2: publish after 12 blocks
  await mine(12)
  await panel.getByTestId('vp-reveal').click()
  await page.getByTestId('confirm').click()
  await mine(1)

  // Step 3: point the name at it
  await panel.getByTestId('vp-link').click()
  await page.getByTestId('confirm').click()
  await mine(1)

  const rec = page.getByTestId('vp-record')
  await expect(rec).toBeVisible()
  await expect(rec.getByTestId('vp-attribution')).toHaveCount(1) // one attribution line, not two
  await expect(rec.getByTestId('vp-attribution')).toHaveAttribute('data-attribution', 'SELF_PUBLISHED')
  await expect(rec.getByTestId('vp-attribution')).toContainText(`Signed by the current holder of ${domain}, who declared it is their own voice.`)
  await expect(panel.getByTestId('vp-link')).toHaveCount(0)
  await expect(panel.getByTestId('vp-pending')).toHaveCount(0)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true })

  // On chain: the domain's VoiceID points to the vi: name, and that name holds the inscription.
  const dns = await (await page.request.get(`${GW}/api/name/${encodeURIComponent(`dns:${domain}`)}`)).json()
  const vi = /"vi":"([0-9a-f]{64})"/.exec(Buffer.from(dns.value, 'hex').toString('utf8'))?.[1]
  expect(vi).toBeTruthy()
  const ins = await page.request.get(`${GW}/api/name/${encodeURIComponent(`vi:${vi}`)}`)
  expect(ins.ok()).toBe(true)

  // A visitor with no wallet (fresh browser, only the node set on /node) sees the same check.
  const visitor = await (await browser.newContext()).newPage()
  const vErrors: string[] = []
  visitor.on('pageerror', (e) => vErrors.push(e.message))
  await visitor.goto('/node')
  await visitor.getByTestId('gateway-url').fill(GW)
  await visitor.getByRole('button', { name: 'Connect' }).click()
  await expect(visitor.getByTestId('net-pill')).toContainText('Regtest')
  await visitor.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, `/name/${domain}`)
  const vrec = visitor.getByTestId('vp-record')
  await expect(vrec.getByTestId('vp-attribution')).toHaveAttribute('data-attribution', 'SELF_PUBLISHED')
  await expect(vrec.getByTestId('vp-attribution')).toContainText(`Signed by the current holder of ${domain}, who declared it is their own voice.`)
  await expect(visitor.getByTestId('vp-start')).toHaveCount(0) // publishing stays with the holder
  if (process.env.SHOT_VISITOR) await visitor.screenshot({ path: process.env.SHOT_VISITOR, fullPage: true })
  expect(vErrors).toEqual([])

  expect(errors).toEqual([])
})
