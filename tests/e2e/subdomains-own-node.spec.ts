// D3 option B in the browser (voicecoin-wallet issue #7). Needs a regtest node + gateway like
// register-own-node.spec.ts (VC_ENABLE_REGTEST=1, txindex=1, SITE_URL's origin allowed):
//   OWN_GATEWAY=http://127.0.0.1:28788 SITE_URL=http://localhost:5193 npx playwright test subdomains-own-node
// alice (wallet core, in this test process) registers <p>.voice and mail.<p>.voice, keeps mail
// renewed and lets <p>.voice expire. carol (the browser) opens <p>.voice: the buyer warning lists
// mail.<p>.voice. She registers <p>.voice: the holder warning lists it as hidden, and the
// mail.<p>.voice page shows it as hidden with no records.
import { expect, test, type Page } from '@playwright/test'
import { BackendError, type Backend, type ChainTip, type HistoryEntry, type NameRecord, type Utxo } from '../../src/core/backend'
import { Account, newMnemonic } from '../../src/core/keys'
import { NETWORKS } from '../../src/core/networks'
import { Wallet } from '../../src/core/wallet'
import { bytesToHex, hexToBytes, utf8ToBytes } from '../../src/core/bytes'

const GW = process.env.OWN_GATEWAY ?? 'http://127.0.0.1:28788'
const PASS = 'correct horse battery'
const net = NETWORKS.regtest
const go = (page: Page, path: string) => page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path)

test.skip(!process.env.OWN_GATEWAY, 'needs OWN_GATEWAY (regtest node + gateway)')

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${GW}/api${path}`, { method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const j = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
  if (!res.ok) throw new BackendError(j.error ?? `HTTP ${res.status}`, String(res.status))
  return j as T
}
type Wire = { name: string; value: string; txid: string; vout: number; height: number; script: string; expired: boolean }
const rec = (r: Wire): NameRecord => ({ name: r.name, value: hexToBytes(r.value), txid: r.txid, vout: r.vout, height: r.height, script: hexToBytes(r.script), expired: r.expired })
const backend: Backend = {
  kind: 'gateway',
  network: net,
  getTip: () => api<ChainTip>('/tip'),
  listUnspent: async (s) => (await api<{ txid: string; vout: number; value: string; script: string; height: number | null }[]>(`/script/${bytesToHex(s)}/utxos`)).map((u) => ({ ...u, value: BigInt(u.value), script: hexToBytes(u.script) }) as Utxo),
  getHistory: (s) => api<HistoryEntry[]>(`/script/${bytesToHex(s)}/history`),
  getTransaction: async (t) => hexToBytes((await api<{ hex: string }>(`/tx/${t}/raw`)).hex),
  estimateFeeRate: async (n) => BigInt((await api<{ rate: string }>(`/fee/${n}`)).rate),
  broadcast: async (raw) => (await api<{ txid: string }>('/broadcast', { hex: bytesToHex(raw) })).txid,
  nameShow: async (n) => { try { return rec(await api<Wire>(`/name/${encodeURIComponent(n)}`)) } catch (e) { if (e instanceof BackendError && e.code === '404') return null; throw e } },
  subdomainsOf: async (p) => (await api<Wire[]>(`/names/subs/${encodeURIComponent(p)}`)).map(rec),
}
async function mine(n: number): Promise<number> {
  const before = (await api<ChainTip>('/tip')).height
  await api('/regtest/mine', { blocks: n })
  for (let i = 0; i < 100; i++) { const t = await api<ChainTip>('/tip'); if (t.height >= before + n) return t.height; await new Promise((r) => setTimeout(r, 100)) }
  throw new Error('gateway did not catch up')
}
async function register(w: Wallet, name: string): Promise<number> {
  const rate = (await w.feeRates()).normal
  const { draft, pending } = await w.draftRegister(name, utf8ToBytes('{"addr":{}}'), rate)
  await w.commitRegister(draft, pending)
  await mine(net.minFirstUpdateDepth)
  await w.sync()
  const p = w.pending.find((x) => x.name === pending.name)!
  await w.commitReveal(p, w.draftReveal(p, rate))
  const h = await mine(1)
  await w.sync()
  return h
}

test('carol is warned about the old owner\'s subdomains, and they are hidden once she holds the parent', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const label = 'e2e' + Date.now().toString(36)

  // alice: parent + mail; mail renewed, parent left to expire.
  const alice = new Wallet(Account.fromMnemonic(newMnemonic(12), net), backend)
  await api('/regtest/faucet', { script: bytesToHex(alice.receiveKey().scripts.p2wpkh) })
  await mine(1)
  await alice.sync()
  const hParent = await register(alice, `${label}.voice`)
  await register(alice, `mail.${label}.voice`)
  const tip = (await api<ChainTip>('/tip')).height
  await mine(hParent + net.nameExpirationDepth - 2 - tip)
  await alice.sync()
  await alice.broadcast(alice.draftRenew(`dns:mail.${label}.voice`, (await alice.feeRates()).normal))
  await mine(3)

  // carol: the site on her own gateway, a fresh wallet with faucet coins.
  await page.goto('/node')
  await page.getByTestId('gateway-url').fill(GW)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByTestId('net-pill')).toContainText('Regtest')
  await go(page, '/wallet')
  await page.getByTestId('saved').check()
  await page.getByTestId('pass').fill(PASS)
  await page.getByTestId('pass2').fill(PASS)
  await page.getByTestId('create').click()
  await expect(page.getByTestId('balance')).toHaveText('0 VC')
  await page.getByTestId('faucet').click()
  await expect(page.getByTestId('balance')).toHaveText('10 VC')

  // Before registering: the buyer warning.
  await go(page, `/name/${label}.voice`)
  await expect(page.getByTestId('name-status')).toHaveText('Available')
  const buyer = page.getByTestId('subs-warning-buyer')
  await expect(buyer).toContainText(`1 subdomain of ${label}.voice belongs to someone else`)
  await expect(buyer.getByTestId('foreign-sub')).toContainText(`mail.${label}.voice`)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, '-buyer.png'), fullPage: true })

  // carol registers the parent.
  await page.getByTestId('reserve').click()
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('name-status')).toHaveText('Reserved')
  await mine(12)
  await page.getByTestId('reveal').click()
  await page.getByTestId('confirm').click()
  await expect(page.getByTestId('name-status')).toHaveText('Registering')
  await mine(1)
  await expect(page.getByTestId('name-status')).toHaveText('Registered')

  // After: re-checked as the holder; mail is hidden (stale).
  const holder = page.getByTestId('subs-warning-holder')
  await expect(holder.getByTestId('foreign-sub')).toHaveAttribute('data-status', 'stale')
  await expect(holder.getByTestId('foreign-sub')).toContainText('(hidden)')
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, '-holder.png'), fullPage: true })

  // The subdomain's own page: hidden, no records.
  await go(page, `/name/mail.${label}.voice`)
  await expect(page.getByTestId('name-hidden')).toHaveText('Hidden')
  await expect(page.getByTestId('hidden-panel')).toContainText(`Created before the current holder of ${label}.voice took it`)
  await expect(page.getByTestId('record-pay')).toHaveCount(0)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, '-sub.png'), fullPage: true })

  // Gateway resolver agrees.
  const r = await api<{ subdomain: { status: string } }>(`/name/${encodeURIComponent(`dns:mail.${label}.voice`)}`)
  expect(r.subdomain.status).toBe('stale')
  expect(errors).toEqual([])
})
