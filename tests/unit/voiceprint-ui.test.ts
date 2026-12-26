import { describe, expect, it } from 'vitest'
import { TEMPLATE_BYTES, shownAttribution, templateSizeError } from '../../src/lib/voiceprint-ui'

describe('voiceprint panel rules', () => {
  it('takes exactly 192-byte templates, checked on size before reading', () => {
    expect(TEMPLATE_BYTES).toBe(192)
    expect(templateSizeError(192)).toBe('')
    for (const n of [0, 3, 191, 193, 384, 50 * 1024 * 1024]) expect(templateSizeError(n)).toContain(`this one is ${n}`)
  })

  it('shows one attribution, never two', () => {
    const vp = { name: 'vi:x', inscription: {} as never, attribution: 'SELF_PUBLISHED' as const, height: 1, expired: false }
    const ins = { attribution: 'OWNER_SIGNED' as const } as never
    expect(shownAttribution({ voiceprint: vp, inscription: ins })).toBe('SELF_PUBLISHED')
    expect(shownAttribution({ inscription: ins })).toBe('OWNER_SIGNED')
    expect(shownAttribution({ inscription: { attribution: null } as never })).toBeNull()
    expect(shownAttribution({})).toBeNull()
  })
})
