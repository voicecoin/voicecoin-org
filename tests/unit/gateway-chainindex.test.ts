import { describe, it, expect } from 'vitest'
// @ts-expect-error plain ESM module without types
import { readPush, addressPart, createIndex, applyBlock, rollbackBlock, rewindToCommonAncestor, ParentMismatch, UNDO_DEPTH } from '../../server/chainindex.mjs'

const P2PKH = '76a914' + '11'.repeat(20) + '88ac'
const out = (n: number, hex: string, value = 1) => ({ n, value, scriptPubKey: { hex, type: 'nonstandard' } })

describe('script parsing never throws', () => {
  it('truncated PUSHDATA1/2/4 return null instead of RangeError', () => {
    expect(readPush(Buffer.from('4e00', 'hex'), 0)).toBeNull()
    expect(readPush(Buffer.from('4e000000', 'hex'), 0)).toBeNull()
    expect(readPush(Buffer.from('4d00', 'hex'), 0)).toBeNull()
    expect(readPush(Buffer.from('4c', 'hex'), 0)).toBeNull()
    expect(readPush(Buffer.from('4e02000000ff', 'hex'), 0)).toBeNull() // length past the end
    expect(readPush(Buffer.from('4e01000000ff', 'hex'), 0)?.data.toString('hex')).toBe('ff')
  })
  it('the 52 4e 00 script is kept as its raw hex', () => {
    expect(() => addressPart('524e00')).not.toThrow()
    expect(addressPart('524e00')).toBe('524e00')
  })
  it('still strips a valid name_update prefix', () => {
    const nameUpdate = '53' + '01aa' + '01bb' + '6d75' + P2PKH
    expect(addressPart(nameUpdate)).toBe(P2PKH)
  })
})

describe('applyBlock is atomic', () => {
  it('indexes a block containing the 52 4e 00 output and keeps going', () => {
    const idx = createIndex()
    const block0 = { time: 1, tx: [{ txid: 'a'.repeat(64), vin: [{ coinbase: '00' }], vout: [out(0, P2PKH, 50), out(1, '524e00', 0.1)] }] }
    applyBlock(idx, block0, 0, 'h0')
    expect(idx.height).toBe(0)
    expect(idx.utxos.get('a'.repeat(64) + ':1').addr).toBe('524e00')
    const block1 = { time: 2, previousblockhash: 'h0', tx: [{ txid: 'b'.repeat(64), vin: [{ coinbase: '00' }], vout: [out(0, P2PKH, 50)] }] }
    applyBlock(idx, block1, 1, 'h1')
    expect(idx.height).toBe(1)
    expect([...idx.byAddr.keys(P2PKH)]).toHaveLength(2)
  })
  it('a failure inside a block leaves the index exactly as before (no half-applied txs)', () => {
    const idx = createIndex()
    applyBlock(idx, { time: 1, tx: [{ txid: 'a'.repeat(64), vin: [{ coinbase: '00' }], vout: [out(0, P2PKH, 50)] }] }, 0, 'h0')
    const before = JSON.stringify({ u: [...idx.utxos.keys()], h: [...idx.history.get(P2PKH)!.keys()], height: idx.height })
    const bad = { time: 2, previousblockhash: 'h0', tx: [
      { txid: 'c'.repeat(64), vin: [{ txid: 'a'.repeat(64), vout: 0 }], vout: [out(0, P2PKH, 49)] }, // spends the coin
      { txid: 'd'.repeat(64), vin: [{ coinbase: '00' }], vout: [{ n: 0, value: 'not-a-number', scriptPubKey: { hex: P2PKH } }] }, // throws in phase 1
    ] }
    expect(() => applyBlock(idx, bad, 1, 'h1')).toThrow()
    expect(JSON.stringify({ u: [...idx.utxos.keys()], h: [...idx.history.get(P2PKH)!.keys()], height: idx.height })).toBe(before)
    expect(idx.utxos.has('a'.repeat(64) + ':0')).toBe(true)
  })
  it('handles a spend of an output created earlier in the same block, and refuses re-applying a height', () => {
    const idx = createIndex()
    const t1 = { txid: '1'.repeat(64), vin: [{ coinbase: '00' }], vout: [out(0, P2PKH, 50)] }
    const t2 = { txid: '2'.repeat(64), vin: [{ txid: '1'.repeat(64), vout: 0 }], vout: [out(0, '00'.repeat(1) + '14' + '22'.repeat(20), 49)] }
    applyBlock(idx, { time: 1, tx: [t1, t2] }, 0, 'h0')
    expect(idx.utxos.has('1'.repeat(64) + ':0')).toBe(false)
    expect(idx.byAddr.keys(P2PKH).size).toBe(0)
    expect(idx.history.get(P2PKH)!.has('2'.repeat(64))).toBe(true)
    expect(() => applyBlock(idx, { time: 1, tx: [t1] }, 0, 'h0')).toThrow(/expected height 1/)
  })
})

const A = 'a'.repeat(64), B = 'b'.repeat(64), C = 'c'.repeat(64), D = 'd'.repeat(64)
const P2 = '76a914' + '22'.repeat(20) + '88ac'
const cb = (txid: string, script = P2PKH, v = 50) => ({ txid, vin: [{ coinbase: '00' }], vout: [out(0, script, v)] })
const snapshot = (idx: any) => JSON.stringify({
  height: idx.height, hashes: idx.hashes, u: [...idx.utxos.keys()].sort(),
  a: [...idx.byAddr.keys(P2PKH)].sort(), b: [...idx.byAddr.keys(P2)].sort(),
  h1: [...(idx.history.get(P2PKH)?.entries() ?? [])], h2: [...(idx.history.get(P2)?.entries() ?? [])],
})

describe('reorg safety', () => {
  it('refuses a block whose parent is not our tip (ParentMismatch), index unchanged', () => {
    const idx = createIndex()
    applyBlock(idx, { time: 1, tx: [cb(A)] }, 0, 'h0')
    applyBlock(idx, { time: 2, previousblockhash: 'h0', tx: [cb(B)] }, 1, 'h1')
    const before = snapshot(idx)
    expect(() => applyBlock(idx, { time: 3, previousblockhash: "h1'", tx: [cb(C)] }, 2, "h2'")).toThrow(ParentMismatch)
    expect(snapshot(idx)).toBe(before)
  })

  it('rollbackBlock restores spent coins, removes created ones and their history', () => {
    const idx = createIndex()
    applyBlock(idx, { time: 1, tx: [cb(A)] }, 0, 'h0')
    const before = snapshot(idx)
    const spend = { txid: C, vin: [{ txid: A, vout: 0 }], vout: [out(0, P2, 49)] }
    applyBlock(idx, { time: 2, previousblockhash: 'h0', tx: [cb(B), spend] }, 1, 'h1')
    expect(idx.utxos.has(A + ':0')).toBe(false)
    expect(rollbackBlock(idx)).toBe(true)
    expect(snapshot(idx)).toBe(before)
    expect(idx.blocks.length).toBe(1)
  })

  it('reorg between tip check and fetch: stale block is undone and the new chain applies cleanly', async () => {
    // Node chain at first: h0 <- h1 (h1 spends the genesis coin to P2). We indexed both.
    const idx = createIndex()
    applyBlock(idx, { time: 1, tx: [cb(A)] }, 0, 'h0')
    applyBlock(idx, { time: 2, previousblockhash: 'h0', tx: [cb(B), { txid: C, vin: [{ txid: A, vout: 0 }], vout: [out(0, P2, 49)] }] }, 1, 'h1')
    const clean = createIndex() // what a fresh gateway would build from the new chain
    applyBlock(clean, { time: 1, tx: [cb(A)] }, 0, 'h0')
    // Poll: tip check says height 2. Then the node reorgs h1 -> h1' and we fetch h2' which builds on h1'.
    const node: Record<number, string> = { 0: 'h0', 1: "h1'", 2: "h2'" }
    const h2x = { time: 3, previousblockhash: "h1'", tx: [cb(D, P2)] }
    expect(() => applyBlock(idx, h2x, 2, "h2'")).toThrow(ParentMismatch) // not applied on the old parent
    expect(await rewindToCommonAncestor(idx, async (h: number) => node[h] ?? null)).toBe(1)
    expect(idx.height).toBe(0)
    expect(idx.utxos.has(A + ':0')).toBe(true) // genesis coin is unspent again
    expect(idx.utxos.has(C + ':0')).toBe(false) // orphan output gone
    expect(snapshot(idx)).toBe(snapshot(clean))
    // Next poll continues from the fork point.
    const h1x = { time: 2, previousblockhash: 'h0', tx: [cb(B)] }
    applyBlock(idx, h1x, 1, "h1'"); applyBlock(idx, h2x, 2, "h2'")
    applyBlock(clean, h1x, 1, "h1'"); applyBlock(clean, h2x, 2, "h2'")
    expect(snapshot(idx)).toBe(snapshot(clean))
  })

  it('resets when the reorg is deeper than the kept undo data', async () => {
    const idx = createIndex()
    applyBlock(idx, { time: 1, tx: [cb(A)] }, 0, 'g')
    for (let h = 1; h <= UNDO_DEPTH + 1; h++) applyBlock(idx, { time: h, previousblockhash: idx.hashes[h - 1], tx: [] }, h, 'x' + h)
    expect(await rewindToCommonAncestor(idx, async () => 'other')).toBe('reset')
    expect(idx.height).toBe(-1)
    expect(idx.utxos.size).toBe(0)
  })

  it('spending thousands of inputs in one block is O(n) work (Set, not O(n^2))', async () => {
    // Counts work instead of timing it, so machine load cannot fail it (the fixed 1000 ms budget
    // failed under load). While applyBlock runs, every array element an Array scan method or array
    // iterator touches is counted (includes/indexOf/find/some/filter/splice/for-of...). Linear
    // code does ~4x the work for 4x the inputs; an array-based double-spend check or a scan of
    // the spends list does ~16x. CHAININDEX_UNDER_TEST points the test at another build of
    // chainindex.mjs (used to check that it catches an O(n^2) variant).
    const mod = process.env.CHAININDEX_UNDER_TEST ? await import(/* @vite-ignore */ process.env.CHAININDEX_UNDER_TEST) : { createIndex, applyBlock }
    const AP = Array.prototype as unknown as Record<string, (...a: unknown[]) => unknown>
    const scans = ['includes', 'indexOf', 'lastIndexOf', 'find', 'findIndex', 'findLast', 'findLastIndex', 'some', 'every', 'filter', 'forEach', 'map', 'reduce', 'splice']
    const iterProto = Object.getPrototypeOf([][Symbol.iterator]()) as { next: (...a: unknown[]) => unknown }
    const work = (n: number): number => {
      const idx = mod.createIndex()
      mod.applyBlock(idx, { time: 1, tx: [{ txid: A, vin: [{ coinbase: '00' }], vout: Array.from({ length: n }, (_, i) => out(i, P2PKH, 0.001)) }] }, 0, 'h0')
      const blk = { time: 2, previousblockhash: 'h0', tx: [{ txid: B, vin: Array.from({ length: n }, (_, i) => ({ txid: A, vout: i })), vout: [out(0, P2, 19)] }] }
      let count = 0
      const saved = scans.map((m) => [m, AP[m]] as const)
      const next = iterProto.next
      for (const [m, f] of saved) AP[m] = function (this: unknown[], ...a: unknown[]) { count += this.length; return f.apply(this, a) }
      iterProto.next = function (this: unknown, ...a: unknown[]) { count++; return next.apply(this, a) }
      try { mod.applyBlock(idx, blk, 1, 'h1') } finally {
        for (const [m, f] of saved) AP[m] = f
        iterProto.next = next
      }
      expect(idx.byAddr.keys(P2PKH).size).toBe(0)
      expect(idx.utxos.size).toBe(1)
      return count
    }
    const small = work(2_000)
    const big = work(8_000)
    expect(big / small, `work: 2k inputs ${small}, 8k inputs ${big}`).toBeLessThan(6)
    expect(big, 'work per input').toBeLessThan(8_000 * 20)
  })
})

describe('rollback only on a real out-of-range height', () => {
  // @ts-expect-error plain ESM module without types
  const load = () => import('../../server/chainindex.mjs')
  const outOfRange = () => Object.assign(new Error('Block height out of range'), { rpcCode: -8 })
  const blip = () => Object.assign(new Error('node unreachable: ECONNRESET'), { name: 'NodeUnavailable' })

  it('heightLookup maps only the -8 "out of range" error to null', async () => {
    const { heightLookup } = await load()
    expect(await heightLookup(async () => { throw outOfRange() })(5)).toBeNull()
    await expect(heightLookup(async () => { throw blip() })(5)).rejects.toThrow(/ECONNRESET/)
    await expect(heightLookup(async () => { throw Object.assign(new Error('other'), { rpcCode: -8 }) })(5)).rejects.toThrow('other')
    expect(await heightLookup(async (h: number) => 'h' + h)(5)).toBe('h5')
  })

  it('an RPC blip during the rewind rolls nothing back; the next poll with a working node catches up', async () => {
    const { heightLookup } = await load()
    const idx = createIndex()
    applyBlock(idx, { time: 1, tx: [cb(A)] }, 0, 'h0')
    for (let h = 1; h <= 10; h++) applyBlock(idx, { time: h, previousblockhash: idx.hashes[h - 1], tx: [] }, h, 'h' + h)
    const before = snapshot(idx)
    // Was: .catch(() => null) -> every height looked "gone" -> 288-block rewind and full resync.
    await expect(rewindToCommonAncestor(idx, heightLookup(async () => { throw blip() }))).rejects.toThrow()
    expect(snapshot(idx)).toBe(before)
    expect(idx.height).toBe(10)
    // Node back, tip shorter by one (real out of range at 10): exactly one block undone.
    const node = (h: number) => { if (h >= 10) throw outOfRange(); return 'h' + h }
    expect(await rewindToCommonAncestor(idx, heightLookup(async (h: number) => node(h)))).toBe(1)
    expect(idx.height).toBe(9)
  })
})
