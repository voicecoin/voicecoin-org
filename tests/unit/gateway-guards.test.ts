import { describe, it, expect } from 'vitest'
// @ts-expect-error plain ESM module without types
import { parseOrigins, corsHeaders, createRateLimiter, clientIp, rateKey, bodyLimit, regtestAllowed, BROADCAST_MAX_BYTES, createTtlCache, NodeUnavailable, errorResponse } from '../../server/guards.mjs'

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
  it('takes the client from the right of X-Forwarded-For (hops), never the spoofable left end', () => {
    // Client sent "6.6.6.6" itself; our proxy appended the real peer 9.9.9.9.
    const req = { headers: { 'x-forwarded-for': '6.6.6.6, 9.9.9.9' }, socket: { remoteAddress: '127.0.0.1' } }
    expect(clientIp(req, 0)).toBe('127.0.0.1')
    expect(clientIp(req, 1)).toBe('9.9.9.9')
    expect(clientIp(req, 2)).toBe('6.6.6.6')
    expect(clientIp(req, 3)).toBe('127.0.0.1') // fewer entries than hops -> peer
  })
  it('ignores X-Forwarded-For unless the TCP peer is the local proxy', () => {
    const req = { headers: { 'x-forwarded-for': '9.9.9.9' }, socket: { remoteAddress: '203.0.113.7' } }
    expect(clientIp(req, 1)).toBe('203.0.113.7')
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

describe('rate-limit memory and keys', () => {
  it('keeps at most maxKeys live keys, evicting the oldest, and sweeps expired ones', () => {
    let t = 0
    const rl = createRateLimiter({ limit: 1, windowMs: 1000, maxKeys: 3, now: () => t })
    for (const k of ['a', 'b', 'c', 'd']) rl.take(k)
    expect(rl.size).toBe(3)
    expect(rl.take('a').ok).toBe(true) // 'a' was evicted, starts fresh
    expect(rl.take('d').ok).toBe(false)
    t = 5000; rl.sweep()
    expect(rl.size).toBe(0)
  })
  it('keys IPv6 by /64 and IPv4 as is', () => {
    expect(rateKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64')
    expect(rateKey('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64')
    expect(rateKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(rateKey('::ffff:1.2.3.4')).toBe('1.2.3.4')
    expect(rateKey('1.2.3.4')).toBe('1.2.3.4')
  })
})

describe('chain() freshness', () => {
  it('caches for the TTL but reloads when fresh is asked (regtest gate)', async () => {
    let t = 0, calls = 0, chain = 'regtest'
    const c = createTtlCache(30_000, () => t)
    const load = async () => { calls++; return chain }
    expect(await c.get(load)).toBe('regtest')
    chain = 'main' // node restarted on another chain behind the same URL
    expect(await c.get(load)).toBe('regtest') // cached for /api/tip
    expect(await c.get(load, { fresh: true })).toBe('main') // regtest gate sees it at once
    t = 30_000; chain = 'test'
    expect(await c.get(load)).toBe('test')
    expect(calls).toBe(3)
  })
})

describe('node errors never reach the client verbatim', () => {
  it('maps node trouble to 502 "node unavailable"', () => {
    const e = new NodeUnavailable('node: HTTP 401 <html>Unauthorized /var/lib/voicecoind</html>')
    expect(errorResponse(e)).toEqual({ status: 502, body: { error: 'node unavailable' } })
    expect(errorResponse(Object.assign(new TypeError('fetch failed'))).status).toBe(502)
  })
  it('passes the JSON-RPC reject reason (e.g. sendrawtransaction) and hides other errors', () => {
    const rpc = Object.assign(new Error('bad-txns-inputs-missingorspent'), { rpcCode: -25 })
    expect(errorResponse(rpc)).toEqual({ status: 400, body: { error: 'bad-txns-inputs-missingorspent', code: -25 } })
    expect(errorResponse(new Error('secret path /etc/x'))).toEqual({ status: 500, body: { error: 'internal error' } })
    expect(errorResponse(Object.assign(new Error('name not found'), { status: 404 }))).toEqual({ status: 404, body: { error: 'name not found' } })
  })
})
