import { describe, it, expect } from 'vitest'
// @ts-expect-error plain ESM module without types
import { parseOrigins, corsHeaders, createRateLimiter, clientIp, bodyLimit, regtestAllowed, BROADCAST_MAX_BYTES } from '../../server/guards.mjs'

describe('CORS allow-list', () => {
  const allowed = parseOrigins(' https://www.voicecoin.org, https://voicecoin.org/ ,')
  it('parses and normalises VC_ALLOWED_ORIGINS', () => {
    expect([...allowed]).toEqual(['https://www.voicecoin.org', 'https://voicecoin.org'])
  })
  it('echoes an allowed origin', () => {
    expect(corsHeaders('https://voicecoin.org', allowed)).toEqual({ 'access-control-allow-origin': 'https://voicecoin.org', vary: 'Origin' })
  })
  it('gives no CORS header to other origins, and none when the list is empty', () => {
    expect(corsHeaders('https://evil.example', allowed)).toEqual({})
    expect(corsHeaders(undefined, allowed)).toEqual({})
    expect(corsHeaders('https://voicecoin.org', parseOrigins(''))).toEqual({})
  })
})

describe('rate limit', () => {
  it('allows `limit` requests per window per IP, then 429 with retry-after', () => {
    let t = 0
    const rl = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => t })
    for (let i = 0; i < 3; i++) expect(rl.take('1.1.1.1').ok).toBe(true)
    const r = rl.take('1.1.1.1')
    expect(r.ok).toBe(false)
    expect(r.retryAfter).toBe(60)
    expect(rl.take('2.2.2.2').ok).toBe(true)
    t = 60_000
    expect(rl.take('1.1.1.1').ok).toBe(true)
  })
  it('trusts X-Forwarded-For only behind our proxy', () => {
    const req = { headers: { 'x-forwarded-for': '9.9.9.9, 10.0.0.1' }, socket: { remoteAddress: '127.0.0.1' } }
    expect(clientIp(req, false)).toBe('127.0.0.1')
    expect(clientIp(req, true)).toBe('9.9.9.9')
  })
})

describe('body limit', () => {
  it('is 400 kB for broadcast and small for other POSTs', () => {
    expect(BROADCAST_MAX_BYTES).toBe(400_000)
    expect(bodyLimit('/api/broadcast')).toBe(400_000)
    expect(bodyLimit('/api/regtest/faucet')).toBeLessThan(400_000)
  })
})

describe('regtest routes', () => {
  it('are off unless VC_ENABLE_REGTEST=1 and the node is on regtest', () => {
    expect(regtestAllowed({}, 'regtest')).toBe(false)
    expect(regtestAllowed({ VC_ENABLE_REGTEST: '1' }, 'main')).toBe(false)
    expect(regtestAllowed({ VC_ENABLE_REGTEST: 'true' }, 'regtest')).toBe(false)
    expect(regtestAllowed({ VC_ENABLE_REGTEST: '1' }, 'regtest')).toBe(true)
  })
})
