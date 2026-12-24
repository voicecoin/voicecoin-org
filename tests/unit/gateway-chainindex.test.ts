import { describe, it, expect } from 'vitest'
// @ts-expect-error plain ESM module without types
import { readPush, addressPart, createIndex, applyBlock } from '../../server/chainindex.mjs'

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
    const block1 = { time: 2, tx: [{ txid: 'b'.repeat(64), vin: [{ coinbase: '00' }], vout: [out(0, P2PKH, 50)] }] }
    applyBlock(idx, block1, 1, 'h1')
    expect(idx.height).toBe(1)
    expect([...idx.byAddr.keys(P2PKH)]).toHaveLength(2)
  })
  it('a failure inside a block leaves the index exactly as before (no half-applied txs)', () => {
    const idx = createIndex()
    applyBlock(idx, { time: 1, tx: [{ txid: 'a'.repeat(64), vin: [{ coinbase: '00' }], vout: [out(0, P2PKH, 50)] }] }, 0, 'h0')
    const before = JSON.stringify({ u: [...idx.utxos.keys()], h: [...idx.history.get(P2PKH)!.keys()], height: idx.height })
    const bad = { time: 2, tx: [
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
