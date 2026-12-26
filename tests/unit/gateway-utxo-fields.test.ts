import { describe, it, expect } from 'vitest'
// @ts-expect-error plain ESM module without types
import { createIndex, applyBlock, outputEntry, utxoJson, isCoinbaseTx } from '../../server/chainindex.mjs'

// Field contract for GET /api/script/<hex>/utxos that the wallet core consumes for coinbase
// maturity: `coinbase` (boolean, always) and `height` (number, absent while unconfirmed).
const P2WPKH = '0014' + '22'.repeat(20)
const out = (n: number, hex: string, value = 1) => ({ n, value, scriptPubKey: { hex, type: 'witness_v0_keyhash' } })
const CB = 'c'.repeat(64), SPEND = 'd'.repeat(64)

describe('gateway utxo fields: coinbase and height', () => {
  it('marks coinbase outputs and keeps their block height', () => {
    const idx = createIndex()
    applyBlock(idx, { time: 1, tx: [{ txid: CB, vin: [{ coinbase: '0101' }], vout: [out(0, P2WPKH, 50)] }] }, 0, 'h0')
    applyBlock(idx, {
      time: 2, previousblockhash: 'h0',
      tx: [
        { txid: 'e'.repeat(64), vin: [{ coinbase: '0102' }], vout: [out(0, '0014' + '33'.repeat(20), 50)] },
        { txid: SPEND, vin: [{ txid: 'f'.repeat(64), vout: 0 }], vout: [out(0, P2WPKH, 2), out(1, P2WPKH, 3)] },
      ],
    }, 1, 'h1')
    expect(utxoJson(`${CB}:0`, idx.utxos.get(`${CB}:0`))).toEqual({ txid: CB, vout: 0, value: '5000000000', script: P2WPKH, coinbase: true, height: 0 })
    expect(utxoJson(`${SPEND}:1`, idx.utxos.get(`${SPEND}:1`))).toEqual({ txid: SPEND, vout: 1, value: '300000000', script: P2WPKH, coinbase: false, height: 1 })
  })

  it('omits height for a mempool output (outputEntry with null height)', () => {
    const j = utxoJson(`${SPEND}:0`, outputEntry(out(0, P2WPKH, 1), null))
    expect(j.coinbase).toBe(false)
    expect('height' in j).toBe(false)
    expect(JSON.parse(JSON.stringify(j))).not.toHaveProperty('height')
  })

  it('isCoinbaseTx only for a first input with a coinbase field', () => {
    expect(isCoinbaseTx({ vin: [{ coinbase: '00' }] })).toBe(true)
    expect(isCoinbaseTx({ vin: [{ txid: CB, vout: 0 }] })).toBe(false)
    expect(isCoinbaseTx({ vin: [] })).toBe(false)
    expect(isCoinbaseTx(null)).toBe(false)
  })

  it('coinbase is a strict boolean', () => {
    expect(outputEntry(out(0, P2WPKH), 5, 'yes' as unknown as boolean).coinbase).toBe(false)
    expect(outputEntry(out(0, P2WPKH), 5, true).coinbase).toBe(true)
    expect(outputEntry({ n: 0, value: 0, scriptPubKey: { hex: '6a', type: 'nulldata' } }, 5, true)).toBeNull()
  })
})
