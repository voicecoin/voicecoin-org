import { describe, expect, it } from 'vitest'
import { TEMPLATE_BYTES, latestOnly, readTemplate, shownAttributions, templateSizeError } from '../../src/lib/voiceprint-ui'

// A file whose arrayBuffer() resolves only when the test says so.
function slowFile(fill: number, size = TEMPLATE_BYTES) {
  let release!: () => void
  const ready = new Promise<void>((r) => { release = r })
  return { size, release, arrayBuffer: async () => { await ready; return new Uint8Array(size).fill(fill).buffer } }
}
const ok = () => {}

describe('voiceprint panel rules', () => {
  it('takes exactly 192-byte templates, checked on size before reading', () => {
    expect(TEMPLATE_BYTES).toBe(192)
    expect(templateSizeError(192)).toBe('')
    for (const n of [0, 3, 191, 193, 384, 50 * 1024 * 1024]) expect(templateSizeError(n)).toContain(`this one is ${n}`)
  })

  it('shows both attributions and flags when they disagree (R4-4)', () => {
    const vp = (a: 'SELF_PUBLISHED' | 'OWNER_SIGNED') => ({ name: 'vi:x', inscription: {} as never, attribution: a, height: 1, expired: false })
    const ins = (a: 'OWNER_SIGNED' | 'SELF_PUBLISHED' | null) => ({ attribution: a }) as never
    const both = shownAttributions({ voiceprint: vp('SELF_PUBLISHED'), inscription: ins('OWNER_SIGNED') })
    expect(both.lines).toEqual([{ source: 'voiceprint', attribution: 'SELF_PUBLISHED' }, { source: 'inscription', attribution: 'OWNER_SIGNED' }])
    expect(both.disagree).toBe(true)
    const same = shownAttributions({ voiceprint: vp('SELF_PUBLISHED'), inscription: ins('SELF_PUBLISHED') })
    expect(same.lines).toHaveLength(2)
    expect(same.disagree).toBe(false)
    expect(shownAttributions({ voiceprint: vp('OWNER_SIGNED') })).toEqual({ lines: [{ source: 'voiceprint', attribution: 'OWNER_SIGNED' }], disagree: false, unattributed: null, checked: true })
    expect(shownAttributions({ inscription: ins('OWNER_SIGNED') }).lines).toEqual([{ source: 'inscription', attribution: 'OWNER_SIGNED' }])
    expect(shownAttributions({ inscription: ins(null) })).toMatchObject({ lines: [], disagree: false, checked: false })
    expect(shownAttributions({})).toEqual({ lines: [], disagree: false, unattributed: null, checked: false })
  })

  it('drops a read that finishes after a newer pick (R4-3)', async () => {
    const gate = latestOnly()
    const old = slowFile(1), fresh = slowFile(2)
    const pOld = readTemplate(old, gate, ok)
    const pNew = readTemplate(fresh, gate, ok)
    fresh.release(); old.release() // the old file finishes last
    expect((await pNew)?.bytes?.[0]).toBe(2)
    expect(await pOld).toBeNull()
  })

  it('drops a read that finishes after Cancel (R4-3)', async () => {
    const gate = latestOnly()
    const f = slowFile(1)
    const p = readTemplate(f, gate, ok)
    gate.cancel()
    f.release()
    expect(await p).toBeNull()
  })

  it('a refused pick also makes an earlier slow read stale; a lone read still lands', async () => {
    const gate = latestOnly()
    const slow = slowFile(1)
    const p = readTemplate(slow, gate, ok)
    expect(await readTemplate({ size: 3, arrayBuffer: async () => new ArrayBuffer(3) }, gate, ok)).toEqual({ error: templateSizeError(3) })
    slow.release()
    expect(await p).toBeNull()
    const lone = slowFile(7)
    const q = readTemplate(lone, gate, () => { throw new Error('bad template') })
    lone.release()
    expect(await q).toEqual({ error: 'bad template' })
  })

  it('an incomplete v3 inscription is shown as unattributed, never as checked (R5-2)', () => {
    const incomplete = { attribution: null, resolved: { complete: false }, problem: 'part 2 of 3 is missing' } as never
    const r = shownAttributions({ inscription: incomplete })
    expect(r.lines).toEqual([])
    expect(r.unattributed).toBe('Unattributed: inscription incomplete (part 2 of 3 is missing).')
    expect(r.checked).toBe(false)
    const vp = { name: 'vi:x', inscription: {} as never, attribution: 'SELF_PUBLISHED' as const, height: 1, expired: false }
    const mixed = shownAttributions({ voiceprint: vp, inscription: { attribution: null, resolved: { complete: false } } as never })
    expect(mixed.lines).toHaveLength(1)
    expect(mixed.unattributed).toBe('Unattributed: inscription incomplete.')
    expect(mixed.checked).toBe(false)
    expect(shownAttributions({ voiceprint: vp }).checked).toBe(true)
    expect(shownAttributions({ inscription: { attribution: 'OWNER_SIGNED', resolved: { complete: true } } as never })).toMatchObject({ unattributed: null, checked: true })
    expect(shownAttributions({}).checked).toBe(false)
  })
})
