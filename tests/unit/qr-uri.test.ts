import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import jsQR from 'jsqr'
import { encode } from 'uqr'
import { encodeP2PKH, encodeP2WPKH } from '../../src/core/address'
import { NETWORKS } from '../../src/core/networks'
import { UriError, encodeUri, parseUri, pctEncode } from '../../src/lib/uri'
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
    expect(parseUri(`voicecoin:${addr}?label=Bob+Smith&foo=bar`, main)).toEqual({ address: addr, label: 'Bob+Smith' }) // '+' is literal, as in Qt
  })

  it('rejects wrong network, other schemes, bad amounts and unknown req- params', () => {
    expect(() => parseUri(regAddr, main)).toThrow(/Mainnet address/)
    expect(parseUri(`voicecoin:${regAddr}`, reg).address).toBe(regAddr)
    expect(() => parseUri(`bitcoin:${addr}`, main)).toThrow(/Not a Voicecoin/)
    expect(() => parseUri(`voicecoin:${addr}?amount=1e3`, main)).toThrow()
    expect(() => parseUri(`voicecoin:${addr}?amount=-1`, main)).toThrow()
    expect(parseUri(`voicecoin:${addr}?amount=0`, main)).toEqual({ address: addr }) // Qt: 0 = no amount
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

// Interop with Voicecoin Qt. Fixtures follow src/qt/guiutil.cpp in the voicecoin tree:
// formatBitcoinURI = "voicecoin:" + address + ?amount=<BitcoinUnits::format, always 8 decimals>
// + label/message via QUrl::toPercentEncoding (only A-Z a-z 0-9 - . _ ~ unescaped, upper-case hex);
// parseBitcoinURI reads QUrlQuery items ('+' stays '+'), rejects unknown req-, trims a trailing '/',
// maps voicecoin:// to voicecoin:, and treats amount 0 or empty as no amount.
const qtAmount = (v: bigint) => `${v / 100_000_000n}.${(v % 100_000_000n).toString().padStart(8, '0')}`
function qtFormat(r: { address: string; amount?: bigint; label?: string; message?: string }): string {
  const q: string[] = []
  if (r.amount) q.push(`amount=${qtAmount(r.amount)}`)
  if (r.label) q.push(`label=${pctEncode(r.label)}`)
  if (r.message) q.push(`message=${pctEncode(r.message)}`)
  return `voicecoin:${r.address}${q.length ? '?' + q.join('&') : ''}`
}
/** Model of Qt's parseBitcoinURI + BitcoinUnits::parse, to check what Qt reads from our URIs. */
function qtParse(uri: string): { address: string; amount?: bigint; label?: string; message?: string } | null {
  let u = uri
  if (/^voicecoin:\/\//i.test(u)) u = 'voicecoin:' + u.slice(12)
  const m = /^voicecoin:([^?]*)(?:\?(.*))?$/.exec(u)
  if (!m) return null
  const out: { address: string; amount?: bigint; label?: string; message?: string } = { address: m[1].replace(/\/$/, '') }
  for (const it of (m[2] ?? '').split('&').filter(Boolean)) {
    const [k, v = ''] = it.split('=')
    const val = decodeURIComponent(v)
    if (k === 'label') out.label = val
    else if (k === 'message') out.message = val
    else if (k === 'amount') {
      if (!val) continue
      const a = /^(\d+)(?:\.(\d{1,8}))?$/.exec(val)
      if (!a) return null
      const n = BigInt(a[1]) * 100_000_000n + BigInt((a[2] ?? '').padEnd(8, '0'))
      if (n) out.amount = n
    } else if (k.startsWith('req-')) return null
  }
  return out
}

describe('Voicecoin Qt interop', () => {
  const tricky = 'Alice & Bob?=#+ (ok)! 100%'
  const qtTricky = 'Alice%20%26%20Bob%3F%3D%23%2B%20%28ok%29%21%20100%25' // QUrl::toPercentEncoding

  it('our percent-encoding matches QUrl::toPercentEncoding', () => {
    expect(pctEncode(tricky)).toBe(qtTricky)
    expect(pctEncode('café ✓')).toBe('caf%C3%A9%20%E2%9C%93')
    expect(pctEncode('a-b.c_d~e')).toBe('a-b.c_d~e')
  })

  it('Qt -> web: URIs exactly as formatBitcoinURI writes them', () => {
    const fixtures: [string, object][] = [
      [`voicecoin:${addr}?amount=1.25000000&label=${qtTricky}&message=Invoice%20%2342%20%E2%9C%93`, { address: addr, amount: 125_000_000n, label: tricky, message: 'Invoice #42 ✓' }],
      [`voicecoin:${addr}?amount=0.00000001`, { address: addr, amount: 1n }],
      [`voicecoin:${addr}?amount=21000000000.00000000`, { address: addr, amount: 2_100_000_000_000_000_000n }],
      [`voicecoin:${legacy}?label=a+b`, { address: legacy, label: 'a+b' }],
      [`voicecoin:${addr.toUpperCase()}?amount=3.00000000`, { address: addr, amount: 300_000_000n }],
      [`VOICECOIN:${addr.toUpperCase()}`, { address: addr }],
      [`voicecoin://${addr}/?amount=2.00000000`, { address: addr, amount: 200_000_000n }],
      [`voicecoin:${addr}?amount=&label=x`, { address: addr, label: 'x' }],
      [`voicecoin:${addr}?amount=0.00000000`, { address: addr }],
    ]
    for (const [uri, want] of fixtures) expect(parseUri(uri, main), uri).toEqual(want)
  })

  it('web -> Qt: what we write is what Qt reads, and matches Qt\'s own string except amount padding', () => {
    const reqs = [
      { address: addr, amount: 125_000_000n, label: tricky, message: 'Invoice #42 ✓' },
      { address: legacy, label: "it's (a) *test*!" },
      { address: addr, amount: 1n },
      { address: addr, message: 'a+b=c&d?e#f' },
      { address: addr },
    ]
    for (const r of reqs) {
      const ours = encodeUri(r)
      expect(qtParse(ours), ours).toEqual(r)
      expect(parseUri(qtFormat(r), main)).toEqual(r)
      expect(ours).toBe(qtFormat(r).replace(/amount=(\d+)\.(\d{8})/, (_, w, f) => { const t = f.replace(/0+$/, ''); return `amount=${w}${t ? '.' + t : ''}` }))
    }
  })

  it('a malformed % escape is a UriError, not a raw URIError', () => {
    for (const bad of [`voicecoin:${addr}?label=%E0%A4%A`, `voicecoin:${addr}?message=%ZZ`, `voicecoin:%${addr}`, `voicecoin:${addr}?amount=%`]) {
      let err: unknown
      try { parseUri(bad, main) } catch (e) { err = e }
      expect(err, bad).toBeInstanceOf(UriError)
    }
  })

  it('unknown req- parameters are rejected by both', () => {
    expect(qtParse(`voicecoin:${addr}?req-foo=1`)).toBeNull()
    expect(() => parseUri(`voicecoin:${addr}?req-foo=1`, main)).toThrow(UriError)
  })
})
