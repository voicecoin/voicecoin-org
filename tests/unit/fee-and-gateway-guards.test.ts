import { describe, it, expect, beforeEach, vi } from 'vitest'
import { COIN } from '../../src/core/networks'
import { MAX_FEE_RATE, MIN_FEE_RATE_FLOOR, FEE_ABS_CONFIRM, checkFeeRate, checkDraftFee, FeeRateError } from '../../src/lib/feeguard'
import { GATEWAY_KEY, GatewayBackend, gatewayUrl, isLoopbackGateway } from '../../src/lib/gateway'
import { NETWORKS, MIN_FEE_RATE } from '../../src/core/networks'

describe('fee rate cap', () => {
  it('accepts MIN_FEE_RATE..MAX_FEE_RATE (Core default maxfeerate, 10 000 per vB) and refuses outside', () => {
    expect(MAX_FEE_RATE).toBe(10_000n)
    expect(checkFeeRate(100n)).toBe(100n)
    expect(checkFeeRate(MAX_FEE_RATE)).toBe(MAX_FEE_RATE)
    expect(() => checkFeeRate(MAX_FEE_RATE + 1n)).toThrow(FeeRateError)
    expect(() => checkFeeRate(0n)).toThrow(/at least 100/)
  })
  it('the floor is the node relay floor, 100 per vB (a tx paying less is never relayed)', () => {
    expect(MIN_FEE_RATE_FLOOR).toBe(MIN_FEE_RATE)
    expect(MIN_FEE_RATE_FLOOR).toBe(100n)
    expect(() => checkFeeRate(1n)).toThrow(FeeRateError)
    expect(() => checkFeeRate(99n)).toThrow(/at least 100/)
    expect(checkFeeRate(100n)).toBe(100n)
  })
  it('the gateway backend refuses a hostile quote before anything is built', async () => {
    const mem = new Map<string, string>([[GATEWAY_KEY, 'http://127.0.0.1:8787']])
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) })
    const quote = (rate: unknown) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ rate }), { status: 200 }))
    const b = new GatewayBackend(NETWORKS.regtest)
    quote('110'); expect(await b.estimateFeeRate(6)).toBe(110n)
    quote('99'); await expect(b.estimateFeeRate(6)).rejects.toThrow(/at least 100/)
    quote('100000000'); await expect(b.estimateFeeRate(6)).rejects.toThrow(/safety cap/)
    quote('1e9'); await expect(b.estimateFeeRate(6)).rejects.toThrow(/malformed/)
    quote(5e12); await expect(b.estimateFeeRate(6)).rejects.toThrow(/malformed/)
    vi.unstubAllGlobals()
  })
})

describe('absolute fee needs a second confirmation', () => {
  const vc = (x: number) => BigInt(Math.round(x * 1e8))
  it('normal sends and name operations pass', () => {
    expect(checkDraftFee({ fee: vc(0.000265), sent: vc(0.01) }).needsConfirm).toBe(false) // name_new on regtest
    expect(checkDraftFee({ fee: vc(0.0002), sent: vc(1.5) }).needsConfirm).toBe(false)
  })
  it('fee above 0.1 VC always asks', () => {
    expect(FEE_ABS_CONFIRM).toBe(COIN / 10n)
    expect(checkDraftFee({ fee: vc(0.11), sent: vc(1000) })).toMatchObject({ needsConfirm: true, reason: /above 0.1 VC/ })
  })
  it('fee above 5% of the amount (and above 0.001 VC) asks', () => {
    expect(checkDraftFee({ fee: vc(0.06), sent: vc(1) })).toMatchObject({ needsConfirm: true, reason: /6.00% of the amount/ })
    expect(checkDraftFee({ fee: vc(0.04), sent: vc(1) }).needsConfirm).toBe(false)
    expect(checkDraftFee({ fee: vc(0.0009), sent: vc(0.001) }).needsConfirm).toBe(false) // tiny absolute fee
  })
  it('a gateway at the rate cap cannot burn change silently: a 2-input send at 10 000/vB asks', () => {
    const vsize = 209n
    expect(checkDraftFee({ fee: vsize * MAX_FEE_RATE, sent: vc(0.02) }).needsConfirm).toBe(true)
  })
})

describe('stored gateway URL is re-validated on read', () => {
  let mem: Map<string, string>
  beforeEach(() => {
    mem = new Map()
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) })
  })
  it('ignores tampered values (scheme, credentials, junk) and normalises good ones', () => {
    for (const bad of ['javascript:alert(1)', 'http://user:pw@127.0.0.1:8787', 'file:///x', 'not a url', 'http://x/?q=1']) {
      mem.set(GATEWAY_KEY, bad)
      expect(gatewayUrl()).not.toBe(bad)
      expect(gatewayUrl() === null || gatewayUrl() === '').toBe(true) // falls back to dev '' or none
    }
    mem.set(GATEWAY_KEY, 'http://127.0.0.1:8787/')
    expect(gatewayUrl()).toBe('http://127.0.0.1:8787')
    vi.unstubAllGlobals()
  })
  it('classifies loopback gateways', () => {
    for (const u of ['http://127.0.0.1:8787', 'http://localhost:8787', 'http://[::1]:8787', 'http://127.1.2.3', '']) expect(isLoopbackGateway(u)).toBe(true)
    for (const u of ['http://192.168.1.5:8787', 'https://node.example', 'http://127.0.0.1.evil.example', null]) expect(isLoopbackGateway(u)).toBe(false)
  })
})
