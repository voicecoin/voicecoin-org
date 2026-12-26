import { describe, it, expect } from 'vitest'
// @ts-expect-error plain ESM module without types
import { preflight, BROADCAST_MAX_BYTES } from '../../server/guards.mjs'
// @ts-expect-error plain ESM module without types
import { createScriptIndex, blocksLimit, latestBlocks, BLOCKS_MAX, SCRIPT_HEX_MAX } from '../../server/scriptindex.mjs'

describe('preflight: size before readiness', () => {
  it('rejects an oversized broadcast with 413 even when the index is not ready (node down)', () => {
    expect(preflight({ method: 'POST', pathname: '/api/broadcast', contentLength: String(900_000), ready: false }))
      .toEqual({ status: 413, error: 'body too large' })
  })
  it('rejects an oversized small-route POST with 413 before 503', () => {
    expect(preflight({ method: 'POST', pathname: '/api/regtest/faucet', contentLength: '20000', ready: false })?.status).toBe(413)
  })
  it('a normal-sized request still gets 503 while the index starts, and passes when ready', () => {
    expect(preflight({ method: 'POST', pathname: '/api/broadcast', contentLength: String(BROADCAST_MAX_BYTES), ready: false })?.status).toBe(503)
    expect(preflight({ method: 'GET', pathname: '/api/blocks', ready: false })?.status).toBe(503)
    expect(preflight({ method: 'GET', pathname: '/api/tip', ready: false })).toBeNull()
    expect(preflight({ method: 'POST', pathname: '/api/broadcast', contentLength: '1000', ready: true })).toBeNull()
  })
})

describe('/api/blocks is bounded and served from the index', () => {
  it('clamps ?limit= to 1..BLOCKS_MAX and defaults to 10', () => {
    expect(BLOCKS_MAX).toBeLessThanOrEqual(20)
    expect(blocksLimit(undefined)).toBe(10)
    expect(blocksLimit('15')).toBe(15)
    expect(blocksLimit('50')).toBe(BLOCKS_MAX)
    expect(blocksLimit('1e9')).toBe(BLOCKS_MAX)
    expect(blocksLimit('-3')).toBe(1)
    expect(blocksLimit('abc')).toBe(10)
  })
  it('returns the newest rows from stored metadata, no RPC needed', () => {
    const meta = Array.from({ length: 100 }, (_, h) => ({ hash: 'h' + h, time: 1000 + h, txs: 1 }))
    const rows = latestBlocks(meta, 99, blocksLimit('50'))
    expect(rows).toHaveLength(BLOCKS_MAX)
    expect(rows[0]).toEqual({ height: 99, hash: 'h99', time: 1099, txs: 1 })
    expect(rows.at(-1).height).toBe(99 - BLOCKS_MAX + 1)
    expect(latestBlocks([], -1, 10)).toEqual([])
  })
})

describe('per-script UTXO index', () => {
  it('returns only the outpoints of the queried script and tracks spends', () => {
    const ix = createScriptIndex()
    for (let i = 0; i < 10_000; i++) ix.add('other' + i, `tx${i}:0`)
    ix.add('aa', 'a1:0'); ix.add('aa', 'a2:1'); ix.add('bb', 'b1:0')
    expect([...ix.keys('aa')]).toEqual(['a1:0', 'a2:1'])
    ix.remove('aa', 'a1:0')
    expect([...ix.keys('aa')]).toEqual(['a2:1'])
    ix.remove('aa', 'a2:1')
    expect(ix.keys('aa').size).toBe(0)
    expect(ix.size).toBe(10_001) // empty sets are dropped
    expect(ix.keys('missing').size).toBe(0)
    ix.clear(); expect(ix.size).toBe(0)
  })
  it('bounds the script hex accepted by the routes', () => {
    expect(SCRIPT_HEX_MAX).toBe(10_000)
  })
})
