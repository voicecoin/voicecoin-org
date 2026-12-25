import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import jsQR from 'jsqr'
import { encode } from 'uqr'
import { encodeP2PKH, encodeP2WPKH } from '../../src/core/address'
import { NETWORKS } from '../../src/core/networks'
import { encodeUri, parseUri } from '../../src/lib/uri'
import { QrCode, ReceiveQr, qrPath } from '../../src/components/Qr'

const main = NETWORKS.main
const reg = NETWORKS.regtest
const pkh = new Uint8Array(20).map((_, i) => i + 1)
const addr = encodeP2WPKH(pkh, main)
const legacy = encodeP2PKH(pkh, main)
const regAddr = encodeP2WPKH(pkh, reg)

describe('voicecoin: URI', () => {
  it('encodes address only and with amount/label/message', () => {
    expect(encodeUri({ address: addr })).toBe(`voicecoin:${addr}`)
    expect(encodeUri({ address: addr, amount: 150_000_000n, label: 'Hal & co', message: 'tip' }))
      .toBe(`voicecoin:${addr}?amount=1.5&label=Hal%20%26%20co&message=tip`)
    expect(encodeUri({ address: addr, amount: 1n })).toBe(`voicecoin:${addr}?amount=0.00000001`)
    expect(() => encodeUri({ address: addr, amount: 0n })).toThrow()
  })

  it('round-trips through parseUri', () => {
    const req = { address: addr, amount: 2_100_000_000_000_000_000n, label: 'a b', message: 'x=y&z' }
    expect(parseUri(encodeUri(req), main)).toEqual(req)
  })

  it('accepts a bare address, a legacy address, upper-case scheme and upper-case bech32', () => {
    expect(parseUri(addr, main)).toEqual({ address: addr })
    expect(parseUri(` ${legacy} `, main)).toEqual({ address: legacy })
    expect(parseUri(`VOICECOIN:${addr.toUpperCase()}?amount=3`, main)).toEqual({ address: addr, amount: 300_000_000n })
    expect(parseUri(`voicecoin:${addr}?label=Bob+Smith&foo=bar`, main)).toEqual({ address: addr, label: 'Bob Smith' })
  })

  it('rejects wrong network, other schemes, bad amounts and unknown req- params', () => {
    expect(() => parseUri(regAddr, main)).toThrow(/Mainnet address/)
    expect(parseUri(`voicecoin:${regAddr}`, reg).address).toBe(regAddr)
    expect(() => parseUri(`bitcoin:${addr}`, main)).toThrow(/Not a Voicecoin/)
    expect(() => parseUri(`voicecoin:${addr}?amount=1e3`, main)).toThrow()
    expect(() => parseUri(`voicecoin:${addr}?amount=-1`, main)).toThrow()
    expect(() => parseUri(`voicecoin:${addr}?amount=0`, main)).toThrow()
    expect(() => parseUri(`voicecoin:${addr}?amount=0.000000001`, main)).toThrow()
    expect(() => parseUri(`voicecoin:${addr}?amount=21000000001`, main)).toThrow()
    expect(() => parseUri(`voicecoin:${addr}?req-expires=1`, main)).toThrow(/expires/)
    expect(() => parseUri('', main)).toThrow()
    expect(() => parseUri('voicecoin:notanaddress', main)).toThrow()
  })
})

/** Rasterises the QR matrix and decodes it with jsQR, the same decoder Send uses as fallback. */
function decodeMatrix(text: string): string | null {
  const m = encode(text, { ecc: 'M', border: 4 }).data
  const s = 4, n = m.length * s
  const px = new Uint8ClampedArray(n * n * 4)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = m[Math.floor(y / s)][Math.floor(x / s)] ? 0 : 255
    px.set([v, v, v, 255], (y * n + x) * 4)
  }
  return jsQR(px, n, n)?.data ?? null
}

describe('QR rendering', () => {
  it('the QR matrix decodes back to the exact URI', () => {
    const uri = encodeUri({ address: addr, amount: 123_456_789n, label: 'Hal' })
    expect(decodeMatrix(uri)).toBe(uri)
    expect(parseUri(decodeMatrix(uri)!, main)).toEqual({ address: addr, amount: 123_456_789n, label: 'Hal' })
  })

  it('renders an SVG with a quiet zone and the URI', () => {
    const { size, d } = qrPath(`voicecoin:${addr}`)
    expect(size).toBeGreaterThanOrEqual(21 + 8)
    expect(d.startsWith('M4 4h1v1h-1z')).toBe(true) // top-left finder starts inside the 4-module border
    const html = renderToStaticMarkup(createElement(QrCode, { text: `voicecoin:${addr}`, label: 'qr' }))
    expect(html).toContain('<svg')
    expect(html).toContain(`data-qr-text="voicecoin:${addr}"`)
    expect(html).toContain(`viewBox="0 0 ${size} ${size}"`)
  })

  it('ReceiveQr shows the address, the URI and the QR code', () => {
    const html = renderToStaticMarkup(createElement(ReceiveQr, { address: addr }))
    expect(html).toContain('data-testid="receive-qr"')
    expect(html).toContain('data-testid="receive-address"')
    expect(html).toContain(`>voicecoin:${addr}</span>`)
    expect(html).toContain(`data-qr-text="voicecoin:${addr}"`)
  })
})
