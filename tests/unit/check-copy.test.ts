import { describe, it, expect } from 'vitest'
// @ts-expect-error plain .mjs script, no types
import { findBanned } from '../../scripts/check-copy.mjs'

// "上所" (slang for an exchange listing) is banned, but not inside ordinary words.
describe('check-copy 上所 guard', () => {
  it('bans listing talk', () => {
    expect(findBanned('即将上所')).toContain('上所')
    expect(findBanned('下周上<b>所</b>')).toContain('上所')
    expect(findBanned('上交易所')).toContain('上交易所')
  })
  it.each(['以上所有参数都是草案', '马上所有节点', '如上所述', '如上所示'])('passes %s', (s) => {
    expect(findBanned(s)).not.toContain('上所')
  })
})
