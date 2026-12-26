// D3 option B: the gateway (server/subdomains.mjs) and the wallet core (src/core/subdomains.ts,
// vendored from voicecoin-wallet) must give the same verdict. fixtures/subdomains.json is a copy
// of voicecoin-wallet tests/vectors/subdomains.json; refresh it together with sync-core.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as core from '../../src/core/subdomains'
// @ts-expect-error plain ESM module without types
import * as gw from '../../server/subdomains.mjs'

interface Vector {
  title: string
  txs: Record<string, core.ChainTx>
  sub: { name: string; txid: string; vout: number; expired: boolean }
  parent: { txid: string; vout: number; expired: boolean } | null
  expect: { status: string; registered: number | null; parentOwnerSince: number | null }
}
const vectors: Vector[] = JSON.parse(readFileSync(new URL('./fixtures/subdomains.json', import.meta.url), 'utf8'))

describe('subdomain resolver: gateway port == wallet core', () => {
  it('has vectors', () => expect(vectors.length).toBeGreaterThan(8))
  for (const v of vectors) {
    it(v.title, async () => {
      const get = async (t: string) => { const x = v.txs[t]; if (!x) throw new Error(`no tx ${t}`); return x }
      const a = await core.checkSubdomain(v.sub.name, v.sub, v.parent, get)
      const b = await gw.checkSubdomain(v.sub.name, v.sub, v.parent, get)
      expect(b).toEqual(a)
      expect(a).toMatchObject(v.expect)
    })
  }
  it('script parser and helpers agree', () => {
    for (const v of vectors) for (const t of Object.values(v.txs)) for (const s of t.vout) expect(gw.parseNameOutput(s)).toEqual(core.parseNameOutput(s))
    for (const s of ['', '52', '524e00', '5301aa', '76a914' + '11'.repeat(20) + '88ac']) expect(gw.parseNameOutput(s)).toEqual(core.parseNameOutput(s))
    for (const n of ['dns:mail.bob.voice', 'dns:bob.voice', 'dns:a.b.c.voice', 'vi:00']) expect(gw.parentOf(n)).toBe(core.parentOf(n))
    expect(gw.MAX_NAME_STEPS).toBe(core.MAX_NAME_STEPS)
  })
  it('name_scan regexp for a parent', () => {
    const re = new RegExp(gw.subdomainRegexp('dns:bob.voice'))
    expect(re.test('dns:mail.bob.voice')).toBe(true)
    expect(re.test('dns:mail.xbob.voice')).toBe(false)
    expect(re.test('dns:bob.voice')).toBe(false)
    expect(gw.subdomainRegexp('dns:mail.bob.voice')).toBeNull()
    expect(gw.subdomainRegexp('dns:a.*')).toBeNull()
  })
})
